// INPUT: 浏览器扩展握手与精确连接身份、runtime Session identity、动作参数及阶段/健康观测。
// OUTPUT: 有界 browser.command/cancel、连接与执行诊断、精确回执及按 Session 保存的多标签页状态。
// POS: Browser 业务真相源；HTTP/WebSocket 与 MCP 只做 transport 适配。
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
	ProtocolVersion = "6"
	// WebSocketSubprotocol 防止普通网页把内部端点当作通用 WebSocket 使用。
	WebSocketSubprotocol = "nexus.browser.v1"
	// BrowserExtensionID 来自 Nexus 扩展 manifest 的稳定公钥。
	BrowserExtensionID = "leljaammmcdgaalkopjbeppkmjghobjf"
	// BrowserExtensionOrigin 是 Browser 唯一接受的浏览器扩展来源。
	BrowserExtensionOrigin = "chrome-extension://" + BrowserExtensionID

	commandTimeout = 90 * time.Second
	cleanupTimeout = 15 * time.Second
)

// MaxBatchActions 限制单次 batch 的动作数量。
const MaxBatchActions = 20

const (
	// DefaultPageContentMaxChars 是 page_content 的默认正文预算。
	DefaultPageContentMaxChars = 12_000
	// MaxPageContentChars 是 page_content 可显式请求的最大正文预算。
	MaxPageContentChars = 200_000
	// MaxSnapshotTextBytes 是模型可见 AX 快照的最大 UTF-8 字节数。
	MaxSnapshotTextBytes = 12_000
)

var batchActions = []string{
	"navigate", "find_tab", "attach_active", "attach_tab", "mark_tab", "back", "forward", "reload",
	"wait_for", "wait_for_url", "click", "fill", "check", "uncheck", "select_option", "mouse_click",
	"double_click", "hover", "mouse_move", "drag", "scroll", "key_type", "send_keys", "press_key", "upload",
}

var (
	// ErrNotConnected 表示 Nexus 浏览器扩展尚未连接。
	ErrNotConnected = errors.New("Nexus Browser 扩展未连接；请安装并启用 desktop/browser-extension")
	// ErrConnectionClosed 表示等待期间扩展连接已经关闭或被替换。
	ErrConnectionClosed = errors.New("Nexus Browser 扩展连接已关闭")
	// ErrCDPDisabled 表示用户尚未开启完整 CDP 访问。
	ErrCDPDisabled = errors.New("完整 CDP 访问未启用；请先在 Browser 设置中开启")
)

// SupportedActions 返回 Browser service 接受的稳定 action 名称。
func SupportedActions() []string {
	return []string{
		"status", "batch", "navigate", "find_tab", "list_tabs", "attach_active", "attach_tab", "mark_tab",
		"back", "forward", "reload", "history", "evaluate", "page_content", "wait_for", "wait_for_url",
		"network", "console", "dialog", "snapshot", "click", "fill", "check", "uncheck",
		"select_option", "mouse_click", "double_click", "hover", "mouse_move", "drag", "scroll",
		"cdp", "clipboard", "key_type", "send_keys", "press_key", "screenshot", "save_as_pdf", "upload",
		"download", "downloads", "close_tab", "close_session", "close",
	}
}

// BatchActions 返回 batch 可串行执行且无需消费中间结果的动作。
func BatchActions() []string {
	return append([]string(nil), batchActions...)
}

type client struct {
	id                uint64
	extensionVersion  string
	browserName       string
	browserInstance   string
	browserGeneration string
	executionState    string
	lastSeen          time.Time
	send              func(context.Context, any) error
	close             func()
}

type commandResult struct {
	data     map[string]any
	clientID uint64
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
	activeTabRef string
	tabs         map[string]browserTab
}

type incompatibleExtension struct {
	version  string
	protocol string
}

// Service 管理唯一浏览器扩展连接和各 runtime Session 的多标签页状态。
type Service struct {
	logger          *slog.Logger
	mu              sync.Mutex
	client          *client
	incompatible    *incompatibleExtension
	pending         map[string]chan commandResponse
	sessions        map[string]browserSession
	browserIdentity string
	sequence        atomic.Uint64
	closed          bool
}

// NewService 创建 Browser 服务。
func NewService() *Service {
	return &Service{
		logger: slog.Default(), pending: make(map[string]chan commandResponse),
		sessions: make(map[string]browserSession),
	}
}

// SetLogger 在服务发布前设置持久化诊断日志。
func (s *Service) SetLogger(logger *slog.Logger) {
	if logger != nil {
		s.logger = logger
	}
}

// Attach 注册已完成握手的浏览器扩展；新连接会替换旧连接并终止旧请求。
func (s *Service) Attach(
	extensionVersion string,
	browserName string,
	browserInstance string,
	browserGeneration string,
	send func(context.Context, any) error,
	closeClient func(),
) (uint64, func()) {
	browserInstance = strings.TrimSpace(browserInstance)
	browserGeneration = strings.TrimSpace(browserGeneration)
	if s == nil || send == nil || browserInstance == "" || browserGeneration == "" {
		return 0, func() {}
	}
	id := s.sequence.Add(1)
	next := &client{
		id:                id,
		extensionVersion:  strings.TrimSpace(extensionVersion),
		browserName:       strings.TrimSpace(browserName),
		browserInstance:   browserInstance,
		browserGeneration: browserGeneration,
		send:              send,
		close:             closeClient,
	}
	nextIdentity := next.browserInstance + ":" + next.browserGeneration

	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		if closeClient != nil {
			closeClient()
		}
		return 0, func() {}
	}
	previous := s.client
	if s.browserIdentity != "" && s.browserIdentity != nextIdentity {
		clear(s.sessions)
	}
	s.browserIdentity = nextIdentity
	s.client = next
	s.incompatible = nil
	pending := s.takePendingLocked()
	s.mu.Unlock()

	deliverError(pending, ErrConnectionClosed)
	if previous != nil && previous.close != nil {
		previous.close()
	}
	return id, func() { s.Detach(id) }
}

// ObserveIncompatibleHandshake 记录可信扩展的协议不兼容状态，供设置页给出修复提示。
func (s *Service) ObserveIncompatibleHandshake(extensionVersion string, protocolVersion string) {
	protocolVersion = strings.TrimSpace(protocolVersion)
	if s == nil || protocolVersion == "" || protocolVersion == ProtocolVersion {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.client != nil {
		return
	}
	s.incompatible = &incompatibleExtension{
		version:  strings.TrimSpace(extensionVersion),
		protocol: protocolVersion,
	}
}

// Detach 仅在连接仍是当前连接时注销，避免旧连接关闭误伤新连接。
func (s *Service) Detach(clientID uint64) {
	if s == nil || clientID == 0 {
		return
	}
	s.mu.Lock()
	if s.client == nil || s.client.id != clientID {
		s.mu.Unlock()
		return
	}
	s.client = nil
	pending := s.takePendingLocked()
	s.mu.Unlock()
	deliverError(pending, ErrConnectionClosed)
}

// Resolve 把扩展回执交给对应的等待调用。
func (s *Service) Resolve(clientID uint64, requestID string, data map[string]any, message string) bool {
	if s == nil {
		return false
	}
	requestID = strings.TrimSpace(requestID)
	s.mu.Lock()
	if s.client == nil || s.client.id != clientID {
		s.mu.Unlock()
		return false
	}
	waiter := s.pending[requestID]
	delete(s.pending, requestID)
	s.mu.Unlock()
	if waiter == nil {
		return false
	}
	response := commandResponse{data: data}
	if message = strings.TrimSpace(message); message != "" {
		response.err = errors.New(message)
	}
	waiter <- response
	s.logger.Debug("Browser command", "request_id", requestID, "client_id", clientID, "stage", "result_received", "failed", response.err != nil)
	return true
}

// ObserveEvent 接收扩展主动上报的标签页生命周期事件。
func (s *Service) ObserveEvent(clientID uint64, event string, data map[string]any) bool {
	if s == nil {
		return false
	}
	event = strings.TrimSpace(event)
	sessionKey := textutil.AnyString(data["session"])
	if sessionKey == "" {
		return false
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.client == nil || s.client.id != clientID {
		return false
	}
	state, ok := s.sessions[sessionKey]
	if !ok {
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
	if action == "batch" {
		return s.executeBatch(ctx, sessionKey, roundID, sessionLabel, input, allowCDP)
	}
	params, immediate, err := s.prepareParams(sessionKey, sessionLabel, action, input)
	if err != nil || immediate != nil {
		return immediate, err
	}
	params["round_id"] = roundID
	timeout := commandTimeout
	if milliseconds, ok := integerValue(params["timeout_ms"]); ok && milliseconds > 0 {
		timeout = min(timeout, time.Duration(milliseconds)*time.Millisecond)
	}
	result, err := s.sendCommand(ctx, action, params, timeout)
	if err != nil {
		return nil, err
	}
	s.updateSession(result.clientID, sessionKey, roundID, action, params, result.data)
	return result.data, nil
}

func (s *Service) executeBatch(
	ctx context.Context,
	sessionKey string,
	roundID string,
	sessionLabel string,
	input map[string]any,
	allowCDP bool,
) (map[string]any, error) {
	actions, names, err := parseBatchActions(input["actions"])
	if err != nil {
		return nil, err
	}
	snapshotAfter := true
	if _, exists := input["snapshot_after"]; exists {
		snapshotAfter, err = optionalBool(input, "snapshot_after")
		if err != nil {
			return nil, err
		}
	}
	full, err := optionalBool(input, "full")
	if err != nil {
		return nil, err
	}

	batchCtx, cancel := context.WithTimeout(ctx, commandTimeout)
	defer cancel()
	for index, step := range actions {
		if _, err := s.Execute(batchCtx, sessionKey, roundID, sessionLabel, names[index], step, allowCDP); err != nil {
			return nil, fmt.Errorf(
				"Browser batch 第 %d/%d 个动作 %s 失败；前 %d 个动作已完成: %w",
				index+1,
				len(actions),
				names[index],
				index,
				err,
			)
		}
	}
	result := map[string]any{
		"completed": len(actions),
		"actions":   names,
	}
	if !snapshotAfter {
		return result, nil
	}
	snapshot, err := s.Execute(batchCtx, sessionKey, roundID, sessionLabel, "snapshot", map[string]any{
		"full": full,
	}, allowCDP)
	if err != nil {
		result["snapshot_error"] = err.Error()
		return result, nil
	}
	result["final_snapshot"] = snapshot
	return result, nil
}

func parseBatchActions(value any) ([]map[string]any, []string, error) {
	var actions []map[string]any
	switch items := value.(type) {
	case []any:
		actions = make([]map[string]any, 0, len(items))
		for _, item := range items {
			action, ok := item.(map[string]any)
			if !ok {
				return nil, nil, errors.New("batch 的 actions 必须是对象数组")
			}
			actions = append(actions, action)
		}
	case []map[string]any:
		actions = items
	default:
		return nil, nil, errors.New("batch 需要 actions 对象数组")
	}
	if len(actions) == 0 || len(actions) > MaxBatchActions {
		return nil, nil, fmt.Errorf("batch 的 actions 数量必须在 1 到 %d 之间", MaxBatchActions)
	}
	names := make([]string, len(actions))
	for index, action := range actions {
		name := strings.ToLower(textutil.AnyString(action["action"]))
		if !isBatchAction(name) {
			return nil, nil, fmt.Errorf("batch 第 %d 个 action 不支持: %s", index+1, name)
		}
		names[index] = name
	}
	return actions, names, nil
}

func isBatchAction(action string) bool {
	for _, candidate := range batchActions {
		if action == candidate {
			return true
		}
	}
	return false
}

func (s *Service) sendCommand(
	ctx context.Context,
	action string,
	params map[string]any,
	timeout time.Duration,
) (commandResult, error) {
	callCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	requestID := fmt.Sprintf("browser-%d", s.sequence.Add(1))
	waiter := make(chan commandResponse, 1)

	s.mu.Lock()
	if s.closed || s.client == nil {
		s.mu.Unlock()
		return commandResult{}, ErrNotConnected
	}
	sender := s.client.send
	clientID := s.client.id
	s.pending[requestID] = waiter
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
		return commandResult{data: response.data, clientID: clientID}, nil
	case <-callCtx.Done():
		// A response that already claimed the waiter wins the deadline race.
		s.mu.Lock()
		_, waiting := s.pending[requestID]
		delete(s.pending, requestID)
		s.mu.Unlock()
		if !waiting {
			response := <-waiter
			return commandResult{data: response.data, clientID: clientID}, response.err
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
	if s.client == nil || s.client.id != clientID || s.pending[requestID] == nil {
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
	s.client.lastSeen = time.Now()
	if stage == "unknown" {
		s.client.executionState = "recovery_required"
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
	if s.client == nil || s.client.id != clientID {
		return false
	}
	state := textutil.AnyString(data["execution_state"])
	switch state {
	case "ready", "busy", "recovery_required":
	default:
		return false
	}
	s.client.executionState = state
	s.client.lastSeen = time.Now()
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
	receipt, err := s.sendCommand(ctx, "finalize_round", map[string]any{
		"session":  sessionKey,
		"round_id": roundID,
		"tab_refs": refs,
	}, cleanupTimeout)
	if err != nil {
		return err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.client == nil || s.client.id != receipt.clientID {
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

// Status 返回不包含浏览数据的连接状态。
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
	if s.client != nil && !s.closed {
		result["connected"] = true
		result["connection_state"] = "connected"
		result["extension_version"] = s.client.extensionVersion
		result["browser_name"] = s.client.browserName
		result["execution_state"] = s.client.executionState
		if s.client.executionState == "" {
			result["execution_state"] = "unverified"
		}
		if !s.client.lastSeen.IsZero() {
			result["last_seen_at"] = s.client.lastSeen.UTC().Format(time.RFC3339Nano)
			if time.Since(s.client.lastSeen) > 45*time.Second {
				result["execution_state"] = "unresponsive"
			}
		}
	} else if s.incompatible != nil && !s.closed {
		result["connection_state"] = "incompatible"
		result["observed_extension_version"] = s.incompatible.version
		result["observed_protocol_version"] = s.incompatible.protocol
	}
	return result
}

// Close 关闭扩展连接并终止所有等待调用。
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
	current := s.client
	s.client = nil
	pending := s.takePendingLocked()
	s.mu.Unlock()
	deliverError(pending, ErrConnectionClosed)
	if current != nil && current.close != nil {
		current.close()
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
	case "close_tab", "close":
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
		if err := optionalBoundedInteger(params, "timeout_ms", 100, 80000); err != nil {
			return nil, nil, err
		}
	case "page_content":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		format := strings.ToLower(textutil.AnyString(params["page_format"]))
		if format == "" {
			format = "text"
		}
		if format != "text" && format != "html" {
			return nil, nil, errors.New("page_content 的 page_format 必须是 text 或 html")
		}
		params["page_format"] = format
		if selector := selectorValue(params); selector != "" {
			params["selector"] = selector
		}
		if _, exists := params["max_chars"]; !exists {
			params["max_chars"] = int64(DefaultPageContentMaxChars)
		}
		if err := optionalBoundedInteger(params, "max_chars", 1, MaxPageContentChars); err != nil {
			return nil, nil, err
		}
	case "wait_for":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if err := normalizeSelector(params, action); err != nil {
			return nil, nil, err
		}
		waitState := strings.ToLower(textutil.AnyString(params["state"]))
		if waitState == "" {
			waitState = "visible"
		}
		if waitState != "attached" && waitState != "detached" && waitState != "visible" && waitState != "hidden" {
			return nil, nil, errors.New("wait_for 的 state 无效")
		}
		params["state"] = waitState
		if err := optionalString(params, "text"); err != nil {
			return nil, nil, err
		}
		if err := optionalBoundedInteger(params, "timeout_ms", 100, 80000); err != nil {
			return nil, nil, err
		}
	case "wait_for_url":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if textutil.AnyString(params["url"]) == "" {
			return nil, nil, errors.New("wait_for_url 需要非空 url")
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
	case "snapshot":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if _, err := optionalBool(params, "full"); err != nil {
			return nil, nil, err
		}
	case "click", "check", "uncheck":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if err := normalizeSelector(params, action); err != nil {
			return nil, nil, err
		}
	case "fill":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if err := normalizeSelector(params, action); err != nil {
			return nil, nil, err
		}
		if _, ok := params["value"].(string); !ok {
			return nil, nil, errors.New("fill 的 value 必须是字符串")
		}
	case "select_option":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if err := normalizeSelector(params, action); err != nil {
			return nil, nil, err
		}
		if value, exists := params["values"]; exists {
			if !validStringList(value) {
				return nil, nil, errors.New("select_option 的 values 必须是非空字符串数组")
			}
		} else if _, ok := params["value"].(string); !ok {
			return nil, nil, errors.New("select_option 需要 value 或 values")
		}
	case "mouse_click", "double_click":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if err := normalizePointer(params, action, "x", "y"); err != nil {
			return nil, nil, err
		}
		button := strings.ToLower(textutil.AnyString(params["button"]))
		if button != "" && button != "left" && button != "middle" && button != "right" && button != "back" && button != "forward" {
			return nil, nil, fmt.Errorf("%s 的 button 无效", action)
		}
		if button != "" {
			params["button"] = button
		}
		if err := optionalBoundedInteger(params, "click_count", 1, 3); err != nil {
			return nil, nil, err
		}
	case "hover", "mouse_move":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if err := normalizePointer(params, action, "x", "y"); err != nil {
			return nil, nil, err
		}
	case "drag":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		selector := selectorValue(params)
		targetSelector := textutil.AnyString(params["target_selector"])
		if selector != "" || targetSelector != "" {
			if selector == "" || targetSelector == "" {
				return nil, nil, errors.New("drag 需要同时提供 selector 和 target_selector")
			}
			params["selector"] = selector
			params["target_selector"] = targetSelector
		} else {
			if err := requirePoint(params, "drag", "from_x", "from_y"); err != nil {
				return nil, nil, err
			}
			if err := requirePoint(params, "drag", "to_x", "to_y"); err != nil {
				return nil, nil, err
			}
		}
		if err := optionalBoundedInteger(params, "steps", 1, 100); err != nil {
			return nil, nil, err
		}
	case "scroll":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if selector := selectorValue(params); selector != "" {
			params["selector"] = selector
		}
		if _, err := optionalPoint(params, "x", "y"); err != nil {
			return nil, nil, err
		}
		deltaProvided := false
		for _, key := range []string{"delta_x", "delta_y"} {
			provided, err := optionalFiniteNumber(params, key)
			if err != nil {
				return nil, nil, err
			}
			deltaProvided = deltaProvided || provided
		}
		if selectorValue(params) == "" && !deltaProvided {
			return nil, nil, errors.New("scroll 需要 selector 或 delta_x/delta_y")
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
	case "key_type":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if _, ok := params["text"].(string); !ok {
			return nil, nil, errors.New("key_type 的 text 必须是字符串")
		}
	case "send_keys", "press_key":
		if err := requireActiveTab(&params, state, hasSession, action); err != nil {
			return nil, nil, err
		}
		if action == "press_key" && textutil.AnyString(params["keys"]) == "" {
			params["keys"] = params["key"]
		}
		if textutil.AnyString(params["keys"]) == "" {
			return nil, nil, fmt.Errorf("%s 需要非空 keys", action)
		}
		if repeat, exists := params["repeat"]; exists {
			value, ok := integerValue(repeat)
			if !ok || value < 1 || value > 100 {
				return nil, nil, errors.New("send_keys 的 repeat 必须在 1 到 100 之间")
			}
			params["repeat"] = value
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
		if selector := selectorValue(params); selector != "" {
			params["selector"] = selector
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
		if err := normalizeSelector(params, action); err != nil {
			return nil, nil, err
		}
		if !validStringList(params["files"]) {
			return nil, nil, errors.New("upload 的 files 必须是非空路径数组")
		}
	default:
		return nil, nil, fmt.Errorf("不支持的 Browser action: %s", action)
	}
	return params, nil, nil
}

func (s *Service) updateSession(
	clientID uint64,
	sessionKey string,
	roundID string,
	action string,
	params map[string]any,
	result map[string]any,
) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.client == nil || s.client.id != clientID {
		return
	}
	state, ok := s.sessions[sessionKey]
	if !ok {
		state = browserSession{tabs: make(map[string]browserTab)}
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
	case "close_tab", "close":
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

func normalizeSelector(params map[string]any, action string) error {
	selector := selectorValue(params)
	if selector == "" {
		return fmt.Errorf("%s 需要 CSS selector 或 snapshot ref", action)
	}
	params["selector"] = selector
	return nil
}

func selectorValue(params map[string]any) string {
	if selector := textutil.AnyString(params["selector"]); selector != "" {
		return selector
	}
	return textutil.AnyString(params["ref"])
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

func normalizePointer(params map[string]any, action string, xKey string, yKey string) error {
	selector := selectorValue(params)
	pointProvided, err := optionalPoint(params, xKey, yKey)
	if err != nil {
		return err
	}
	if selector == "" && !pointProvided {
		return fmt.Errorf("%s 需要 selector/ref 或 %s/%s", action, xKey, yKey)
	}
	if selector != "" {
		params["selector"] = selector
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

func (s *Service) takePendingLocked() []chan commandResponse {
	result := make([]chan commandResponse, 0, len(s.pending))
	for requestID, waiter := range s.pending {
		result = append(result, waiter)
		delete(s.pending, requestID)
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
	return fmt.Errorf("%s 前请先 navigate、find_tab、attach_active 或 attach_tab", action)
}
