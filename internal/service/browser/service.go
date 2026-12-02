// INPUT: 浏览器扩展握手与精确连接身份（每个 Chrome 配置一条）、runtime Session identity、动作参数及阶段/健康观测。
// OUTPUT: 有界 browser.command/cancel、连接与执行诊断、精确回执及按 Session 保存并绑定到单个配置的多标签页状态。
// POS: Browser 业务真相源；HTTP/WebSocket 与 MCP 只做 transport 适配。
//
//	多个 Chrome 配置可同时连接：会话有标签时固定走标签所在配置，没有标签时走显式选择的配置，
//	否则走用户最近聚焦的配置；绑定的配置断开时报错，不静默换到另一个配置。
package browser

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
)

const (
	// ProtocolVersion 是 Nexus 宿主与浏览器扩展的线协议版本。
	ProtocolVersion = "7"
	// WebSocketSubprotocol 防止普通网页把内部端点当作通用 WebSocket 使用。
	WebSocketSubprotocol = "nexus.browser.v1"
	// BrowserExtensionID 来自 Nexus 扩展 manifest 的稳定公钥。
	BrowserExtensionID = "leljaammmcdgaalkopjbeppkmjghobjf"
	// BrowserExtensionOrigin 是 Browser 唯一接受的浏览器扩展来源。
	BrowserExtensionOrigin = "chrome-extension://" + BrowserExtensionID

	commandTimeout = 90 * time.Second
	cleanupTimeout = 15 * time.Second
)

var (
	// ErrNotConnected 表示 Nexus 浏览器扩展尚未连接。
	ErrNotConnected = errors.New("Nexus Browser 扩展未连接；请安装并启用 desktop/browser-extension")
	// ErrConnectionClosed 表示等待期间扩展连接已经关闭或被替换。
	ErrConnectionClosed = errors.New("Nexus Browser 扩展连接已关闭")
	// ErrCDPDisabled 表示用户尚未开启完整 CDP 访问。
	ErrCDPDisabled = errors.New("完整 CDP 访问未启用；请先在 Browser 设置中开启")
)

// Handshake 是扩展 browser.ready 携带的连接身份；Instance 每个 Chrome 配置一个，Generation 每次扩展进程启动一个。
type Handshake struct {
	ExtensionVersion string
	BrowserName      string
	Instance         string
	Generation       string
	Label            string
}

type client struct {
	Handshake
	id             uint64
	executionState string
	lastSeen       time.Time
	connectedAt    time.Time
	focusedAt      time.Time
	send           func(context.Context, any) error
	close          func()
}

type commandResult struct {
	data     map[string]any
	clientID uint64
	instance string
}

type pendingCommand struct {
	waiter   chan commandResponse
	instance string
}

type commandResponse struct {
	data map[string]any
	err  error
}

type browserTab struct {
	id      int64
	ref     string
	owned   bool
	roundID string
	mark    string
}

type browserSession struct {
	instance     string // 标签所在的 Chrome 配置；会话的所有标签都在同一个配置里
	activeTabRef string
	tabs         map[string]browserTab
}

type incompatibleExtension struct {
	version  string
	protocol string
}

// Service 管理各 Chrome 配置的扩展连接和各 runtime Session 的多标签页状态。
type Service struct {
	logger       *slog.Logger
	mu           sync.Mutex
	clients      map[string]*client // 按 Instance
	generations  map[string]string  // 每个配置最近一次的扩展代次，断线期间也保留
	incompatible *incompatibleExtension
	pending      map[string]pendingCommand
	sessions     map[string]browserSession
	// bound 是 Session 绑定的配置：use_profile 显式选择，或第一次打开/接管标签时所在的配置。
	// 它独立于标签状态：标签被关光或扩展重启后仍保留，会话不会按「最近聚焦」漂到另一个登录态。
	bound    map[string]string
	sequence atomic.Uint64
	closed   bool
}

// NewService 创建 Browser 服务。
func NewService() *Service {
	return &Service{
		logger: slog.Default(), clients: make(map[string]*client), generations: make(map[string]string),
		pending: make(map[string]pendingCommand), sessions: make(map[string]browserSession), bound: make(map[string]string),
	}
}

// SetLogger 在服务发布前设置持久化诊断日志。
func (s *Service) SetLogger(logger *slog.Logger) {
	if logger != nil {
		s.logger = logger
	}
}

// Attach 注册已完成握手的扩展连接；同一配置的新连接替换旧连接，不同配置并存。
func (s *Service) Attach(handshake Handshake, send func(context.Context, any) error, closeClient func()) (uint64, func()) {
	handshake = handshake.normalized()
	if s == nil || send == nil || handshake.Instance == "" || handshake.Generation == "" {
		return 0, func() {}
	}
	id := s.sequence.Add(1)
	next := &client{Handshake: handshake, id: id, connectedAt: time.Now(), send: send, close: closeClient}

	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		if closeClient != nil {
			closeClient()
		}
		return 0, func() {}
	}
	previous := s.clients[handshake.Instance]
	// 扩展进程重启后旧标签引用全部失效，只清掉这个配置上的标签状态；会话绑定的配置在 bound 里保留。
	if generation := s.generations[handshake.Instance]; generation != "" && generation != handshake.Generation {
		for key, state := range s.sessions {
			if state.instance == handshake.Instance {
				delete(s.sessions, key)
			}
		}
	}
	if previous != nil {
		next.focusedAt = previous.focusedAt
	}
	s.generations[handshake.Instance] = handshake.Generation
	s.clients[handshake.Instance] = next
	s.incompatible = nil
	pending := s.takePendingLocked(handshake.Instance)
	s.mu.Unlock()

	deliverError(pending, ErrConnectionClosed)
	if previous != nil && previous.close != nil {
		previous.close()
	}
	return id, func() { s.Detach(id) }
}

func (h Handshake) normalized() Handshake {
	h.ExtensionVersion = strings.TrimSpace(h.ExtensionVersion)
	h.BrowserName = strings.TrimSpace(h.BrowserName)
	h.Instance = strings.TrimSpace(h.Instance)
	h.Generation = strings.TrimSpace(h.Generation)
	h.Label = strings.TrimSpace(h.Label)
	if runes := []rune(h.Label); len(runes) > 40 {
		h.Label = string(runes[:40])
	}
	return h
}

// ObserveIncompatibleHandshake 记录可信扩展的协议不兼容状态，供设置页给出修复提示。
func (s *Service) ObserveIncompatibleHandshake(extensionVersion string, protocolVersion string) {
	protocolVersion = strings.TrimSpace(protocolVersion)
	if s == nil || protocolVersion == "" || protocolVersion == ProtocolVersion {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || len(s.clients) > 0 {
		return
	}
	s.incompatible = &incompatibleExtension{
		version:  strings.TrimSpace(extensionVersion),
		protocol: protocolVersion,
	}
}

// Detach 仅在连接仍是该配置的当前连接时注销，避免旧连接关闭误伤新连接。
func (s *Service) Detach(clientID uint64) {
	if s == nil || clientID == 0 {
		return
	}
	s.mu.Lock()
	current := s.clientByIDLocked(clientID)
	if current == nil {
		s.mu.Unlock()
		return
	}
	delete(s.clients, current.Instance)
	pending := s.takePendingLocked(current.Instance)
	s.mu.Unlock()
	deliverError(pending, ErrConnectionClosed)
}

func (s *Service) clientByIDLocked(clientID uint64) *client {
	for _, candidate := range s.clients {
		if candidate.id == clientID {
			return candidate
		}
	}
	return nil
}

// Resolve 把扩展回执交给对应的等待调用。
func (s *Service) Resolve(clientID uint64, requestID string, data map[string]any, message string) bool {
	if s == nil {
		return false
	}
	requestID = strings.TrimSpace(requestID)
	s.mu.Lock()
	current := s.clientByIDLocked(clientID)
	command, ok := s.pending[requestID]
	if current == nil || !ok || command.instance != current.Instance {
		s.mu.Unlock()
		return false
	}
	delete(s.pending, requestID)
	s.mu.Unlock()
	response := commandResponse{data: data}
	if message = strings.TrimSpace(message); message != "" {
		response.err = errors.New(message)
	}
	command.waiter <- response
	s.logger.Debug("Browser command", "request_id", requestID, "client_id", clientID, "stage", "result_received", "failed", response.err != nil)
	return true
}

// ObserveEvent 接收扩展主动上报的窗口聚焦与标签页生命周期事件。
func (s *Service) ObserveEvent(clientID uint64, event string, data map[string]any) bool {
	if s == nil {
		return false
	}
	event = strings.TrimSpace(event)
	s.mu.Lock()
	defer s.mu.Unlock()
	current := s.clientByIDLocked(clientID)
	if current == nil {
		return false
	}
	if event == "focus" {
		current.focusedAt = time.Now()
		return true
	}
	sessionKey := textutil.AnyString(data["session"])
	state, ok := s.sessions[sessionKey]
	if sessionKey == "" || !ok || state.instance != current.Instance {
		return false
	}

	switch event {
	case "tab_created":
		sourceTab, exists := state.tabs[textutil.AnyString(data["source_tab_ref"])]
		tab, valid := eventTab(data["tab"])
		if !exists || !valid {
			return false
		}
		tab.owned = true
		tab.roundID = sourceTab.roundID
		rememberTab(&state, tab)
		state.activeTabRef = tab.ref
	case "tab_updated", "tab_activated":
		tab, valid := eventTab(data["tab"])
		current, exists := state.tabs[tab.ref]
		if !valid || !exists {
			return false
		}
		current.id = tab.id
		state.tabs[tab.ref] = current
		if event == "tab_activated" {
			state.activeTabRef = tab.ref
		}
	case "tab_removed":
		tabRef := textutil.AnyString(data["tab_ref"])
		if _, exists := state.tabs[tabRef]; !exists {
			return false
		}
		delete(state.tabs, tabRef)
		remaining := orderedTabs(state.tabs)
		if len(remaining) == 0 {
			delete(s.sessions, sessionKey)
			return true
		}
		if state.activeTabRef == tabRef {
			state.activeTabRef = remaining[len(remaining)-1].ref
		}
	default:
		return false
	}
	s.sessions[sessionKey] = state
	return true
}

// Execute 校验模型输入，把动作发送给扩展，并维护当前 Session 的标签页状态。
func (s *Service) Execute(
	ctx context.Context,
	sessionKey string,
	roundID string,
	sessionLabel string,
	action string,
	input map[string]any,
	allowCDP bool,
) (map[string]any, error) {
	if s == nil {
		return nil, ErrNotConnected
	}
	action = strings.ToLower(strings.TrimSpace(action))
	if action == "status" {
		return s.Status(), nil
	}
	if action == "cdp" && !allowCDP {
		return nil, ErrCDPDisabled
	}
	sessionKey = strings.TrimSpace(sessionKey)
	roundID = strings.TrimSpace(roundID)
	if sessionKey == "" || roundID == "" {
		return nil, errors.New("Browser 缺少 runtime Session/round identity")
	}
	switch action {
	case "profiles":
		return s.Profiles(sessionKey), nil
	case "use_profile":
		return s.useProfile(sessionKey, textutil.AnyString(input["profile"]))
	}
	params, immediate, err := s.prepareParams(sessionKey, sessionLabel, action, input)
	if err != nil || immediate != nil {
		return immediate, err
	}
	instance, err := s.route(sessionKey)
	if err != nil {
		return nil, err
	}
	params["round_id"] = roundID
	timeout := commandTimeout
	if milliseconds, ok := integerValue(params["timeout_ms"]); ok && milliseconds > 0 {
		timeout = min(timeout, time.Duration(milliseconds)*time.Millisecond)
	}
	result, err := s.sendCommand(ctx, instance, action, params, timeout)
	if err != nil {
		return nil, err
	}
	s.updateSession(result, sessionKey, roundID, action, params)
	return result.data, nil
}

func (s *Service) sendCommand(
	ctx context.Context,
	instance string,
	action string,
	params map[string]any,
	timeout time.Duration,
) (commandResult, error) {
	callCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	requestID := fmt.Sprintf("browser-%d", s.sequence.Add(1))
	waiter := make(chan commandResponse, 1)

	s.mu.Lock()
	target := s.clients[instance]
	if s.closed || target == nil {
		s.mu.Unlock()
		return commandResult{}, ErrNotConnected
	}
	sender := target.send
	clientID := target.id
	s.pending[requestID] = pendingCommand{waiter: waiter, instance: instance}
	s.mu.Unlock()

	message := map[string]any{
		"type":      "browser.command",
		"id":        requestID,
		"action":    action,
		"params":    params,
		"budget_ms": time.Until(deadlineOf(callCtx)).Milliseconds(),
	}
	s.logger.Debug("Browser command", "request_id", requestID, "client_id", clientID, "action", action, "stage", "send_start")
	if err := sender(callCtx, message); err != nil {
		s.removePending(requestID)
		cancelCtx, cancelSend := context.WithTimeout(context.Background(), time.Second)
		_ = sender(cancelCtx, map[string]any{"type": "browser.cancel", "id": requestID})
		cancelSend()
		return commandResult{}, fmt.Errorf("发送 Browser 命令失败，结果未知，请先核对页面: %w", err)
	}

	s.logger.Debug("Browser command", "request_id", requestID, "client_id", clientID, "action", action, "stage", "send_end")
	select {
	case response := <-waiter:
		if response.err != nil {
			return commandResult{}, response.err
		}
		return commandResult{data: response.data, clientID: clientID, instance: instance}, nil
	case <-callCtx.Done():
		// A response that already claimed the waiter wins the deadline race.
		s.mu.Lock()
		_, waiting := s.pending[requestID]
		delete(s.pending, requestID)
		s.mu.Unlock()
		if !waiting {
			response := <-waiter
			return commandResult{data: response.data, clientID: clientID, instance: instance}, response.err
		}
		s.logger.Warn("Browser command", "request_id", requestID, "client_id", clientID, "action", action, "stage", "timeout")
		cancelCtx, cancelSend := context.WithTimeout(context.Background(), time.Second)
		defer cancelSend()
		_ = sender(cancelCtx, map[string]any{"type": "browser.cancel", "id": requestID})
		return commandResult{}, fmt.Errorf("Browser 动作 %s 等待结束，结果未知；请先核对页面，勿自动重试: %w", action, callCtx.Err())
	}
}

func deadlineOf(ctx context.Context) time.Time { deadline, _ := ctx.Deadline(); return deadline }

// ObserveProgress records bounded command stages without page content or arguments.
func (s *Service) ObserveProgress(clientID uint64, requestID string, data map[string]any) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	current := s.clientByIDLocked(clientID)
	if current == nil || s.pending[requestID].instance != current.Instance {
		return false
	}
	stage := textutil.AnyString(data["stage"])
	switch stage {
	case "queued", "running", "api_start", "api_end", "api_error", "completed", "cancelled", "unknown":
	default:
		return false
	}
	method := textutil.AnyString(data["method"])
	if len(method) > 96 || strings.IndexFunc(method, func(r rune) bool { return !(r >= 'A' && r <= 'Z' || r >= 'a' && r <= 'z' || r == '.') }) >= 0 {
		return false
	}
	elapsed, ok := integerValue(data["elapsed_ms"])
	if !ok || elapsed < 0 || elapsed > 120000 {
		return false
	}
	current.lastSeen = time.Now()
	if stage == "unknown" {
		current.executionState = "recovery_required"
		s.logger.Warn("Browser command", "request_id", requestID, "client_id", clientID, "stage", stage, "method", method, "elapsed_ms", elapsed)
		return true
	}
	s.logger.Debug("Browser command", "request_id", requestID, "client_id", clientID, "stage", stage, "method", method, "elapsed_ms", elapsed)
	return true
}

// ObserveHealth distinguishes a live extension executor from a retained socket.
func (s *Service) ObserveHealth(clientID uint64, data map[string]any) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	current := s.clientByIDLocked(clientID)
	if current == nil {
		return false
	}
	state := textutil.AnyString(data["execution_state"])
	switch state {
	case "ready", "busy", "recovery_required":
	default:
		return false
	}
	current.executionState = state
	current.lastSeen = time.Now()
	return true
}

// FinalizeRound 关闭本轮 Agent 新建的临时页，并释放用户页或显式交付页。
func (s *Service) FinalizeRound(ctx context.Context, sessionKey string, roundID string) error {
	if s == nil {
		return nil
	}
	sessionKey = strings.TrimSpace(sessionKey)
	roundID = strings.TrimSpace(roundID)
	if sessionKey == "" || roundID == "" {
		return nil
	}

	s.mu.Lock()
	state, ok := s.sessions[sessionKey]
	refs := make([]string, 0, len(state.tabs))
	if ok {
		for _, tab := range state.tabs {
			if tab.roundID == roundID {
				refs = append(refs, tab.ref)
			}
		}
	}
	s.mu.Unlock()
	if len(refs) == 0 {
		return nil
	}
	sort.Strings(refs)
	receipt, err := s.sendCommand(ctx, state.instance, "finalize_round", map[string]any{
		"session":  sessionKey,
		"round_id": roundID,
		"tab_refs": refs,
	}, cleanupTimeout)
	if err != nil {
		return err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if current := s.clients[receipt.instance]; current == nil || current.id != receipt.clientID {
		return ErrConnectionClosed
	}
	state, ok = s.sessions[sessionKey]
	if !ok {
		return nil
	}
	for ref, tab := range state.tabs {
		if tab.roundID != roundID {
			continue
		}
		if tab.mark == "handoff" {
			tab.roundID = ""
			tab.mark = ""
			state.tabs[ref] = tab
			continue
		}
		delete(state.tabs, ref)
	}
	remaining := orderedTabs(state.tabs)
	if len(remaining) == 0 {
		delete(s.sessions, sessionKey)
		return nil
	}
	if _, exists := state.tabs[state.activeTabRef]; !exists {
		state.activeTabRef = remaining[len(remaining)-1].ref
	}
	s.sessions[sessionKey] = state
	return nil
}

// Status 返回不包含浏览数据的连接状态；顶层字段描述默认配置，profiles 列出全部已连接配置。
func (s *Service) Status() map[string]any {
	result := map[string]any{
		"connected":        false,
		"connection_state": "disconnected",
		"protocol_version": ProtocolVersion,
	}
	if s == nil {
		return result
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return result
	}
	ordered := s.orderedClientsLocked()
	if len(ordered) == 0 {
		if s.incompatible != nil {
			result["connection_state"] = "incompatible"
			result["observed_extension_version"] = s.incompatible.version
			result["observed_protocol_version"] = s.incompatible.protocol
		}
		return result
	}
	profiles := make([]map[string]any, len(ordered))
	for index, candidate := range ordered {
		profiles[index] = s.profileLocked(candidate, ordered)
		profiles[index]["default"] = index == 0
	}
	result["connected"] = true
	result["connection_state"] = "connected"
	result["extension_version"] = profiles[0]["extension_version"]
	result["browser_name"] = profiles[0]["browser_name"]
	result["execution_state"] = profiles[0]["execution_state"]
	if seen, ok := profiles[0]["last_seen_at"]; ok {
		result["last_seen_at"] = seen
	}
	result["profiles"] = profiles
	return result
}

// Profiles 列出已连接的 Chrome 配置，并标出该 Session 当前会使用哪一个。
func (s *Service) Profiles(sessionKey string) map[string]any {
	current, routeErr := s.route(sessionKey)
	s.mu.Lock()
	defer s.mu.Unlock()
	ordered := s.orderedClientsLocked()
	profiles := make([]map[string]any, len(ordered))
	for index, candidate := range ordered {
		profiles[index] = s.profileLocked(candidate, ordered)
		profiles[index]["default"] = index == 0
		profiles[index]["current"] = routeErr == nil && candidate.Instance == current
	}
	result := map[string]any{"profiles": profiles}
	if routeErr != nil {
		result["error"] = routeErr.Error()
	}
	return result
}

// useProfile 让 Session 之后的调用改走指定配置；会话在另一个仍连接的配置里还有标签时拒绝切换。
func (s *Service) useProfile(sessionKey string, selector string) (map[string]any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ordered := s.orderedClientsLocked()
	target, ambiguous := matchProfile(ordered, selector)
	if len(ambiguous) > 1 {
		names := make([]string, len(ambiguous))
		for index, candidate := range ambiguous {
			names[index] = displayLabel(candidate, ordered)
		}
		return nil, fmt.Errorf("多个已连接 Chrome 配置都匹配 %q；请改用完整名称：%s", selector, strings.Join(names, "、"))
	}
	if target == nil {
		names := make([]string, len(ordered))
		for index, candidate := range ordered {
			names[index] = displayLabel(candidate, ordered)
		}
		return nil, fmt.Errorf("没有名为 %q 的已连接 Chrome 配置；可用：%s", selector, strings.Join(names, "、"))
	}
	if state, ok := s.sessions[sessionKey]; ok && state.instance != target.Instance {
		if other := s.clients[state.instance]; other != nil && len(state.tabs) > 0 {
			return nil, fmt.Errorf("会话在「%s」里还有标签；先 chrome('close_session') 再切换配置", displayLabel(other, ordered))
		}
		delete(s.sessions, sessionKey)
	}
	s.bound[sessionKey] = target.Instance
	return map[string]any{"profile": displayLabel(target, ordered), "id": target.Instance}, nil
}

// route 决定 Session 这次调用走哪个配置：标签所在配置 > 显式选择 > 最近聚焦；绑定的配置断开时报错。
func (s *Service) route(sessionKey string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return "", ErrNotConnected
	}
	if state, ok := s.sessions[sessionKey]; ok && state.instance != "" {
		if s.clients[state.instance] == nil {
			return "", errors.New("这个会话的标签所在的 Chrome 配置已断开；等它重新连接，或用 chrome('use_profile', 名称) 改用其他配置")
		}
		return state.instance, nil
	}
	if bound := s.bound[sessionKey]; bound != "" {
		if s.clients[bound] == nil {
			return "", errors.New("这个会话绑定的 Chrome 配置已断开；等它重新连接，或用 chrome('use_profile', 名称) 改用其他配置")
		}
		return bound, nil
	}
	ordered := s.orderedClientsLocked()
	if len(ordered) == 0 {
		return "", ErrNotConnected
	}
	return ordered[0].Instance, nil
}

// orderedClientsLocked 按默认优先排序：最近聚焦的配置在前，没有聚焦记录时按最近连接。
func (s *Service) orderedClientsLocked() []*client {
	ordered := make([]*client, 0, len(s.clients))
	for _, candidate := range s.clients {
		ordered = append(ordered, candidate)
	}
	sort.Slice(ordered, func(i, j int) bool {
		if !ordered[i].focusedAt.Equal(ordered[j].focusedAt) {
			return ordered[i].focusedAt.After(ordered[j].focusedAt)
		}
		return ordered[i].connectedAt.After(ordered[j].connectedAt)
	})
	return ordered
}

func (s *Service) profileLocked(candidate *client, all []*client) map[string]any {
	state := candidate.executionState
	if state == "" {
		state = "unverified"
	}
	profile := map[string]any{
		"id":                candidate.Instance,
		"label":             displayLabel(candidate, all),
		"browser_name":      candidate.BrowserName,
		"extension_version": candidate.ExtensionVersion,
		"execution_state":   state,
	}
	if !candidate.lastSeen.IsZero() {
		profile["last_seen_at"] = candidate.lastSeen.UTC().Format(time.RFC3339Nano)
		if time.Since(candidate.lastSeen) > 45*time.Second {
			profile["execution_state"] = "unresponsive"
		}
	}
	return profile
}

// displayLabel 优先用用户在扩展里起的名字；未命名或重名时补上配置 ID 前缀以便区分。
func displayLabel(candidate *client, all []*client) string {
	label := candidate.Label
	if label == "" {
		label = candidate.BrowserName
	}
	if label == "" {
		label = "Chrome"
	}
	duplicates := 0
	for _, other := range all {
		otherLabel := other.Label
		if otherLabel == "" {
			otherLabel = other.BrowserName
		}
		if otherLabel == "" {
			otherLabel = "Chrome"
		}
		if otherLabel == label {
			duplicates++
		}
	}
	if duplicates > 1 {
		label += " · " + shortID(candidate.Instance)
	}
	return label
}

func matchProfile(all []*client, selector string) (*client, []*client) {
	selector = strings.TrimSpace(selector)
	if selector == "" {
		return nil, nil
	}
	// 精确匹配实例 ID 或去重后的显示名时没有歧义。
	for _, candidate := range all {
		if candidate.Instance == selector || strings.EqualFold(displayLabel(candidate, all), selector) {
			return candidate, nil
		}
	}
	var matches []*client
	for _, candidate := range all {
		if strings.EqualFold(candidate.Label, selector) || (len(selector) >= 4 && strings.HasPrefix(candidate.Instance, selector)) {
			matches = append(matches, candidate)
		}
	}
	if len(matches) == 1 {
		return matches[0], nil
	}
	return nil, matches
}

func shortID(instance string) string {
	if len(instance) > 4 {
		return instance[:4]
	}
	return instance
}

// Close 关闭全部扩展连接并终止所有等待调用。
func (s *Service) Close() {
	if s == nil {
		return
	}
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.closed = true
	clients := s.clients
	s.clients = make(map[string]*client)
	pending := s.takePendingLocked("")
	s.mu.Unlock()
	deliverError(pending, ErrConnectionClosed)
	for _, current := range clients {
		if current.close != nil {
			current.close()
		}
	}
}

func (s *Service) prepareParams(
	sessionKey string,
	sessionLabel string,
	action string,
	input map[string]any,
) (map[string]any, map[string]any, error) {
	params := cloneMap(input)
	requestedTabRef := textutil.AnyString(params["tab_ref"])
	for _, key := range []string{
		"action", "owned", "session", "group_title", "round_id", "tab_id", "tab_ids", "tab_ref", "tab_refs",
	} {
		delete(params, key)
	}
	params["session"] = sessionKey
	params["group_title"] = sessionTitle(sessionLabel)

	s.mu.Lock()
	state, hasSession := s.sessions[sessionKey]
	s.mu.Unlock()
	tabs := orderedTabs(state.tabs)
	tabRefs := make([]string, 0, len(tabs))
	for _, tab := range tabs {
		tabRefs = append(tabRefs, tab.ref)
	}

	switch action {
	case "list_tabs":
		delete(params, "tab_id")
		scope := strings.ToLower(textutil.AnyString(params["scope"]))
		if scope == "" {
			scope = "session"
		}
		if scope != "session" && scope != "all" {
			return nil, nil, errors.New("list_tabs 的 scope 必须是 session 或 all")
		}
		params["scope"] = scope
		if scope == "all" {
			delete(params, "tab_refs")
		} else {
			params["tab_refs"] = tabRefs
		}
	case "attach_active":
		delete(params, "tab_id")
	case "attach_tab":
		if requestedTabRef == "" {
			return nil, nil, errors.New("attach_tab 需要 list_tabs 返回的 tab_ref")
		}
		params["tab_ref"] = requestedTabRef
	case "mark_tab":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		mark := strings.ToLower(textutil.AnyString(params["mark"]))
		if mark != "none" && mark != "deliverable" && mark != "handoff" {
			return nil, nil, errors.New("mark_tab 的 mark 必须是 none、deliverable 或 handoff")
		}
		params["mark"] = mark
	case "navigate":
		if textutil.AnyString(params["url"]) == "" {
			return nil, nil, errors.New("navigate 需要非空 url")
		}
		newTab, err := optionalBool(params, "new_tab")
		if err != nil {
			return nil, nil, err
		}
		delete(params, "tab_id")
		if hasSession && state.activeTabRef != "" && !newTab {
			setActiveTab(params, state)
		}
	case "find_tab":
		if textutil.AnyString(params["url"]) == "" {
			return nil, nil, errors.New("find_tab 需要非空 url")
		}
		if _, err := optionalBool(params, "active"); err != nil {
			return nil, nil, err
		}
		delete(params, "tab_id")
		params["tab_refs"] = tabRefs
	case "history":
		if err := optionalString(params, "query"); err != nil {
			return nil, nil, err
		}
		for _, key := range []string{"start_time", "end_time"} {
			if err := optionalNonNegativeNumber(params, key); err != nil {
				return nil, nil, err
			}
		}
		if start, startOK := numberValue(params["start_time"]); startOK {
			if end, endOK := numberValue(params["end_time"]); endOK && start > end {
				return nil, nil, errors.New("history 的 start_time 不能晚于 end_time")
			}
		}
		if err := optionalBoundedInteger(params, "max_results", 1, 1000); err != nil {
			return nil, nil, err
		}
	case "download":
		if textutil.AnyString(params["url"]) == "" {
			return nil, nil, errors.New("download 需要非空 url")
		}
		if err := optionalString(params, "file_name"); err != nil {
			return nil, nil, err
		}
		if _, err := optionalBool(params, "save_as"); err != nil {
			return nil, nil, err
		}
	case "downloads":
		command := strings.ToLower(textutil.AnyString(params["cmd"]))
		if command != "list" && command != "wait" && command != "show" {
			return nil, nil, errors.New("downloads 的 cmd 必须是 list、wait 或 show")
		}
		params["cmd"] = command
		if command == "list" {
			if err := optionalString(params, "query"); err != nil {
				return nil, nil, err
			}
			state := strings.ToLower(textutil.AnyString(params["download_state"]))
			if state != "" && state != "in_progress" && state != "complete" && state != "interrupted" {
				return nil, nil, errors.New("downloads 的 download_state 无效")
			}
			if state != "" {
				params["download_state"] = state
			}
			if err := optionalBoundedInteger(params, "max_results", 1, 1000); err != nil {
				return nil, nil, err
			}
		} else {
			if err := requiredPositiveInteger(params, "download_id"); err != nil {
				return nil, nil, err
			}
			if command == "wait" {
				if err := optionalBoundedInteger(params, "timeout_ms", 100, 80000); err != nil {
					return nil, nil, err
				}
			}
		}
	case "close_session":
		if len(tabRefs) == 0 {
			return nil, map[string]any{"closed": 0, "tab_refs": []string{}}, nil
		}
		params = map[string]any{"session": sessionKey, "tab_refs": tabRefs}
	case "close_tab":
		if !hasSession || state.activeTabRef == "" {
			return nil, map[string]any{"closed": false, "reason": "session has no tab"}, nil
		}
		params = map[string]any{"session": sessionKey}
		setActiveTab(params, state)
	case "back", "forward", "reload":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
	case "evaluate":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if textutil.AnyString(params["code"]) == "" {
			return nil, nil, errors.New("evaluate 需要非空 code")
		}
		if world := textutil.AnyString(params["world"]); world != "" && world != "page" && world != "isolated" {
			return nil, nil, errors.New("evaluate 的 world 必须是 page 或 isolated")
		}
		if err := optionalBoundedInteger(params, "timeout_ms", 100, 80000); err != nil {
			return nil, nil, err
		}
	case "network":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		command := strings.ToLower(textutil.AnyString(params["cmd"]))
		if command != "start" && command != "stop" && command != "list" && command != "detail" {
			return nil, nil, errors.New("network 的 cmd 必须是 start、stop、list 或 detail")
		}
		params["cmd"] = command
		if command == "detail" && textutil.AnyString(params["request_id"]) == "" {
			return nil, nil, errors.New("network detail 需要 request_id")
		}
		if value, exists := params["filter"]; exists {
			if _, ok := value.(string); !ok {
				return nil, nil, errors.New("network 的 filter 必须是字符串")
			}
		}
	case "console":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		command := strings.ToLower(textutil.AnyString(params["cmd"]))
		if command != "start" && command != "stop" && command != "list" {
			return nil, nil, errors.New("console 的 cmd 必须是 start、stop 或 list")
		}
		params["cmd"] = command
		if err := optionalString(params, "filter"); err != nil {
			return nil, nil, err
		}
		if err := optionalBoundedInteger(params, "max_results", 1, 1000); err != nil {
			return nil, nil, err
		}
	case "dialog":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		command := strings.ToLower(textutil.AnyString(params["cmd"]))
		if command != "get" && command != "accept" && command != "dismiss" {
			return nil, nil, errors.New("dialog 的 cmd 必须是 get、accept 或 dismiss")
		}
		params["cmd"] = command
		if err := optionalString(params, "prompt_text"); err != nil {
			return nil, nil, err
		}
	case "cdp":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if textutil.AnyString(params["method"]) == "" {
			return nil, nil, errors.New("cdp 需要非空 method")
		}
		if value, exists := params["params"]; exists {
			if _, ok := value.(map[string]any); !ok {
				return nil, nil, errors.New("cdp 的 params 必须是对象")
			}
		}
	case "clipboard":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		command := strings.ToLower(textutil.AnyString(params["cmd"]))
		if command != "read" && command != "write" {
			return nil, nil, errors.New("clipboard 的 cmd 必须是 read 或 write")
		}
		params["cmd"] = command
		if command == "write" {
			if _, ok := params["text"].(string); !ok {
				return nil, nil, errors.New("clipboard write 的 text 必须是字符串")
			}
		}
	case "click", "hover":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if err := requirePoint(params, action, "x", "y"); err != nil {
			return nil, nil, err
		}
	case "drag":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		for _, key := range []string{"from", "to"} {
			point, _ := params[key].(map[string]any)
			if err := requirePoint(point, "drag 的 "+key, "x", "y"); err != nil {
				return nil, nil, errors.New("drag 需要 {from: {x, y}, to: {x, y}}，坐标可用 point(id) 取得")
			}
		}
		if err := optionalBoundedInteger(params, "steps", 1, 100); err != nil {
			return nil, nil, err
		}
	case "insert_text":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if _, ok := params["text"].(string); !ok {
			return nil, nil, errors.New("insert_text 的 text 必须是字符串")
		}
	case "key":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if spec, ok := params["key"].(map[string]any); !ok || textutil.AnyString(spec["key"]) == "" {
			return nil, nil, errors.New("key 需要已解析的按键描述")
		}
	case "screenshot":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		format := strings.ToLower(textutil.AnyString(params["format"]))
		if format != "" && format != "png" && format != "jpeg" {
			return nil, nil, errors.New("screenshot 的 format 必须是 png 或 jpeg")
		}
		if format != "" {
			params["format"] = format
		}
		if quality, exists := params["quality"]; exists {
			value, ok := integerValue(quality)
			if !ok || value < 0 || value > 100 {
				return nil, nil, errors.New("screenshot 的 quality 必须在 0 到 100 之间")
			}
			params["quality"] = value
		}
		if err := optionalString(params, "selector"); err != nil {
			return nil, nil, err
		}
		if _, err := optionalBool(params, "full_page"); err != nil {
			return nil, nil, err
		}
	case "save_as_pdf":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if format := strings.ToLower(textutil.AnyString(params["paper_format"])); format != "" {
			if format != "letter" && format != "legal" && format != "a4" && format != "a3" && format != "tabloid" {
				return nil, nil, errors.New("save_as_pdf 不支持该 paper_format")
			}
			params["paper_format"] = format
		}
		if scale, exists := params["scale"]; exists {
			value, ok := numberValue(scale)
			if !ok || value < 0.1 || value > 2 {
				return nil, nil, errors.New("save_as_pdf 的 scale 必须在 0.1 到 2 之间")
			}
		}
		for _, key := range []string{"landscape", "print_background"} {
			if _, err := optionalBool(params, key); err != nil {
				return nil, nil, err
			}
		}
	case "upload":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if textutil.AnyString(params["selector"]) == "" {
			return nil, nil, errors.New("upload 需要指向 input[type=file] 的 CSS selector")
		}
		if !validStringList(params["files"]) {
			return nil, nil, errors.New("upload 的 files 必须是非空路径数组")
		}
	default:
		return nil, nil, fmt.Errorf("不支持的 Browser action: %s", action)
	}
	return params, nil, nil
}

func (s *Service) updateSession(receipt commandResult, sessionKey string, roundID string, action string, params map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if current := s.clients[receipt.instance]; current == nil || current.id != receipt.clientID {
		return
	}
	result := receipt.data
	state, ok := s.sessions[sessionKey]
	if !ok || state.instance != receipt.instance {
		state = browserSession{instance: receipt.instance, tabs: make(map[string]browserTab)}
	}
	switch action {
	case "attach_active", "attach_tab", "navigate", "find_tab":
		tabID, valid := integerValue(result["tab_id"])
		tabRef := textutil.AnyString(result["tab_ref"])
		if !valid || tabID <= 0 || tabRef == "" {
			return
		}
		rememberTab(&state, browserTab{
			id:      tabID,
			ref:     tabRef,
			owned:   boolValue(result["owned"]),
			roundID: roundID,
		})
		state.activeTabRef = tabRef
		s.sessions[sessionKey] = state
		s.bound[sessionKey] = receipt.instance // 第一次真正拿到标签时确定配置
	case "list_tabs":
		items, _ := result["tabs"].([]any)
		if textutil.AnyString(result["scope"]) != "session" || items == nil {
			return
		}
		next := make(map[string]browserTab, len(items))
		for _, item := range items {
			value, _ := item.(map[string]any)
			tabID, valid := integerValue(value["tab_id"])
			tabRef := textutil.AnyString(value["tab_ref"])
			if valid && tabID > 0 && tabRef != "" {
				next[tabRef] = browserTab{
					id:      tabID,
					ref:     tabRef,
					owned:   boolValue(value["owned"]),
					roundID: textutil.AnyString(value["round_id"]),
					mark:    textutil.AnyString(value["mark"]),
				}
			}
		}
		state.tabs = next
		if _, exists := next[state.activeTabRef]; !exists {
			ordered := orderedTabs(next)
			state.activeTabRef = ""
			if len(ordered) > 0 {
				state.activeTabRef = ordered[len(ordered)-1].ref
			}
		}
		if state.activeTabRef == "" {
			delete(s.sessions, sessionKey)
			return
		}
		s.sessions[sessionKey] = state
	case "close_tab":
		tabRef := textutil.AnyString(params["tab_ref"])
		delete(state.tabs, tabRef)
		remaining := orderedTabs(state.tabs)
		if len(remaining) == 0 {
			delete(s.sessions, sessionKey)
			return
		}
		state.activeTabRef = remaining[len(remaining)-1].ref
		s.sessions[sessionKey] = state
	case "close_session":
		delete(s.sessions, sessionKey)
	case "mark_tab":
		tabRef := textutil.AnyString(params["tab_ref"])
		tab, exists := state.tabs[tabRef]
		if !exists {
			return
		}
		tab.roundID = roundID
		tab.mark = textutil.AnyString(params["mark"])
		if tab.mark == "none" {
			tab.mark = ""
		}
		state.tabs[tabRef] = tab
		s.sessions[sessionKey] = state
	default:
		tabRef := textutil.AnyString(params["tab_ref"])
		tab, exists := state.tabs[tabRef]
		if !exists {
			return
		}
		tab.roundID = roundID
		state.tabs[tabRef] = tab
		s.sessions[sessionKey] = state
	}
}

func requireActiveTab(params *map[string]any, state browserSession, hasSession bool, action string) error {
	if !hasSession || state.activeTabRef == "" {
		return missingTabError(action)
	}
	setActiveTab(*params, state)
	return nil
}

func setActiveTab(params map[string]any, state browserSession) {
	tab, ok := state.tabs[state.activeTabRef]
	if !ok {
		return
	}
	params["tab_id"] = tab.id
	params["tab_ref"] = tab.ref
}

func rememberTab(state *browserSession, next browserTab) {
	if state == nil || next.id <= 0 || next.ref == "" {
		return
	}
	if state.tabs == nil {
		state.tabs = make(map[string]browserTab)
	}
	for existingRef, tab := range state.tabs {
		if tab.id == next.id && existingRef != next.ref {
			delete(state.tabs, existingRef)
		}
	}
	state.tabs[next.ref] = next
}

func boolValue(value any) bool {
	result, _ := value.(bool)
	return result
}

func eventTab(value any) (browserTab, bool) {
	tabValue, _ := value.(map[string]any)
	tabID, valid := integerValue(tabValue["tab_id"])
	tabRef := textutil.AnyString(tabValue["tab_ref"])
	return browserTab{id: tabID, ref: tabRef}, valid && tabID > 0 && tabRef != ""
}

func optionalBool(params map[string]any, key string) (bool, error) {
	value, exists := params[key]
	if !exists {
		return false, nil
	}
	result, ok := value.(bool)
	if !ok {
		return false, fmt.Errorf("%s 必须是布尔值", key)
	}
	return result, nil
}

func optionalString(params map[string]any, key string) error {
	value, exists := params[key]
	if !exists {
		return nil
	}
	if _, ok := value.(string); !ok {
		return fmt.Errorf("%s 必须是字符串", key)
	}
	return nil
}

func optionalNonNegativeNumber(params map[string]any, key string) error {
	provided, err := optionalFiniteNumber(params, key)
	if err != nil || !provided {
		return err
	}
	value, _ := numberValue(params[key])
	if value < 0 {
		return fmt.Errorf("%s 不能小于 0", key)
	}
	return nil
}

func optionalFiniteNumber(params map[string]any, key string) (bool, error) {
	value, exists := params[key]
	if !exists {
		return false, nil
	}
	number, ok := numberValue(value)
	if !ok || math.IsNaN(number) || math.IsInf(number, 0) {
		return false, fmt.Errorf("%s 必须是有限数字", key)
	}
	params[key] = number
	return true, nil
}

func optionalBoundedInteger(params map[string]any, key string, minimum int64, maximum int64) error {
	value, exists := params[key]
	if !exists {
		return nil
	}
	integer, ok := integerValue(value)
	if !ok || integer < minimum || integer > maximum {
		return fmt.Errorf("%s 必须在 %d 到 %d 之间", key, minimum, maximum)
	}
	params[key] = integer
	return nil
}

func requiredPositiveInteger(params map[string]any, key string) error {
	value, ok := integerValue(params[key])
	if !ok || value <= 0 {
		return fmt.Errorf("%s 需要正整数", key)
	}
	params[key] = value
	return nil
}

func optionalPoint(params map[string]any, xKey string, yKey string) (bool, error) {
	_, hasX := params[xKey]
	_, hasY := params[yKey]
	if hasX != hasY {
		return false, fmt.Errorf("%s 和 %s 必须同时提供", xKey, yKey)
	}
	if !hasX {
		return false, nil
	}
	if _, err := optionalFiniteNumber(params, xKey); err != nil {
		return false, err
	}
	if _, err := optionalFiniteNumber(params, yKey); err != nil {
		return false, err
	}
	return true, nil
}

func requirePoint(params map[string]any, action string, xKey string, yKey string) error {
	provided, err := optionalPoint(params, xKey, yKey)
	if err != nil {
		return err
	}
	if !provided {
		return fmt.Errorf("%s 需要 %s 和 %s", action, xKey, yKey)
	}
	return nil
}

func validStringList(value any) bool {
	switch list := value.(type) {
	case []string:
		if len(list) == 0 {
			return false
		}
		for _, item := range list {
			if strings.TrimSpace(item) == "" {
				return false
			}
		}
		return true
	case []any:
		if len(list) == 0 {
			return false
		}
		for _, item := range list {
			if textutil.AnyString(item) == "" {
				return false
			}
		}
		return true
	default:
		return false
	}
}

func orderedTabs(tabs map[string]browserTab) []browserTab {
	result := make([]browserTab, 0, len(tabs))
	for _, tab := range tabs {
		result = append(result, tab)
	}
	sort.Slice(result, func(i, j int) bool { return result[i].id < result[j].id })
	return result
}

func sessionTitle(label string) string {
	label = strings.TrimSpace(label)
	if label == "" {
		return "Nexus"
	}
	if len([]rune(label)) <= 80 {
		return label
	}
	return string([]rune(label)[:80])
}

func (s *Service) removePending(requestID string) {
	s.mu.Lock()
	delete(s.pending, requestID)
	s.mu.Unlock()
}

// takePendingLocked 取出某个配置（空串表示全部）上仍在等待的命令。
func (s *Service) takePendingLocked(instance string) []chan commandResponse {
	result := make([]chan commandResponse, 0, len(s.pending))
	for requestID, command := range s.pending {
		if instance == "" || command.instance == instance {
			result = append(result, command.waiter)
			delete(s.pending, requestID)
		}
	}
	return result
}

func deliverError(waiters []chan commandResponse, err error) {
	for _, waiter := range waiters {
		waiter <- commandResponse{err: err}
	}
}

func cloneMap(input map[string]any) map[string]any {
	result := make(map[string]any, len(input))
	for key, value := range input {
		result[key] = value
	}
	return result
}

func integerValue(value any) (int64, bool) {
	switch typed := value.(type) {
	case int:
		return int64(typed), true
	case int64:
		return typed, true
	case float64:
		converted := int64(typed)
		return converted, float64(converted) == typed
	case json.Number:
		if converted, err := typed.Int64(); err == nil {
			return converted, true
		}
		parsed, err := typed.Float64()
		converted := int64(parsed)
		return converted, err == nil && float64(converted) == parsed
	default:
		return 0, false
	}
}

func numberValue(value any) (float64, bool) {
	switch typed := value.(type) {
	case int:
		return float64(typed), true
	case int64:
		return float64(typed), true
	case float64:
		return typed, true
	case json.Number:
		parsed, err := typed.Float64()
		return parsed, err == nil
	default:
		return 0, false
	}
}

func missingTabError(action string) error {
	return fmt.Errorf("%s 前当前会话还没有标签页：先 goto(url)，或用 chrome('attach_active') / chrome('find_tab', {url}) 接管已有标签", action)
}
