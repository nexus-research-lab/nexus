// INPUT: 已认证桌面前端宿主连接（owner 维度）、宿主回执与 Agent 动作派生的原语指令。
// OUTPUT: 按 owner 路由、带总预算与取消的指令往返结果。
// POS: 工作台内置浏览器后端的连接与传输状态机；不解释页面内容，动作语义见 actions.go。
package workbenchbrowser

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	// ProtocolVersion 是桌面前端宿主与服务端之间的工作台浏览器协议版本。
	ProtocolVersion = "1"
	// defaultCommandTimeout 是单条原语指令的默认预算。
	defaultCommandTimeout = 30 * time.Second
	// maxCommandTimeout 与扩展后端的显式等待上限保持一致。
	maxCommandTimeout = 80 * time.Second
)

var (
	// ErrHostUnavailable 表示当前 owner 没有已连接的桌面 App 窗口。
	ErrHostUnavailable = errors.New("工作台内置浏览器不可用：需要在 Nexus 桌面 App 中保持主窗口打开")
	// ErrHostClosed 表示等待期间宿主连接已断开或被替换。
	ErrHostClosed = errors.New("工作台内置浏览器连接已断开，结果未知；请先核对页面")
)

// Scope 是一次 Agent 调用的不可变身份；宿主用 room_id + agent_id 定位该 Agent 在工作台中的浏览器标签。
type Scope struct {
	OwnerUserID string
	AgentID     string
	RoomID      string
}

func (s Scope) paneKey() string {
	return s.OwnerUserID + "\x00" + s.RoomID + "\x00" + s.AgentID
}

func (s Scope) valid() bool {
	return strings.TrimSpace(s.OwnerUserID) != "" && strings.TrimSpace(s.AgentID) != ""
}

type host struct {
	id    uint64
	owner string
	send  func(context.Context, any) error
}

type response struct {
	result map[string]any
	err    error
}

type pendingCall struct {
	hostID uint64
	reply  chan response
}

// Service 管理桌面前端宿主连接，并把 Agent 动作翻译成宿主原语。
type Service struct {
	logger   *slog.Logger
	mu       sync.Mutex
	hosts    map[string][]*host
	pending  map[string]pendingCall
	snapshot map[string][]string
	sequence atomic.Uint64
}

// NewService 创建工作台浏览器服务。
func NewService() *Service {
	return &Service{
		logger:   slog.Default(),
		hosts:    make(map[string][]*host),
		pending:  make(map[string]pendingCall),
		snapshot: make(map[string][]string),
	}
}

// SetLogger 在服务发布前设置诊断日志。
func (s *Service) SetLogger(logger *slog.Logger) {
	if logger != nil {
		s.logger = logger
	}
}

// Attach 登记一个已握手的桌面前端宿主；同一 owner 的最新连接成为活动宿主。
func (s *Service) Attach(owner string, send func(context.Context, any) error) (uint64, func()) {
	owner = strings.TrimSpace(owner)
	if s == nil || owner == "" || send == nil {
		return 0, func() {}
	}
	next := &host{id: s.sequence.Add(1), owner: owner, send: send}
	s.mu.Lock()
	s.hosts[owner] = append(s.hosts[owner], next)
	s.mu.Unlock()
	return next.id, func() { s.Detach(owner, next.id) }
}

// Detach 注销宿主并让发往它的在途指令立即失败；活动宿主回落到该 owner 的上一条连接。
func (s *Service) Detach(owner string, hostID uint64) {
	if s == nil || hostID == 0 {
		return
	}
	s.mu.Lock()
	hosts := s.hosts[owner]
	for index, item := range hosts {
		if item.id == hostID {
			hosts = append(hosts[:index:index], hosts[index+1:]...)
			break
		}
	}
	if len(hosts) == 0 {
		delete(s.hosts, owner)
	} else {
		s.hosts[owner] = hosts
	}
	var orphaned []chan response
	for requestID, call := range s.pending {
		if call.hostID == hostID {
			orphaned = append(orphaned, call.reply)
			delete(s.pending, requestID)
		}
	}
	s.mu.Unlock()
	for _, reply := range orphaned {
		reply <- response{err: ErrHostClosed}
	}
}

// Resolve 把宿主回执交给等待中的调用；只接受发出该指令的同一宿主连接。
func (s *Service) Resolve(hostID uint64, requestID string, result map[string]any, message string) bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	call, ok := s.pending[strings.TrimSpace(requestID)]
	if !ok || call.hostID != hostID {
		s.mu.Unlock()
		return false
	}
	delete(s.pending, requestID)
	s.mu.Unlock()
	if message = strings.TrimSpace(message); message != "" {
		call.reply <- response{err: errors.New(message)}
		return true
	}
	if result == nil {
		result = map[string]any{}
	}
	call.reply <- response{result: result}
	return true
}

// Available 报告该 owner 当前是否有可用的桌面宿主。
func (s *Service) Available(owner string) bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.hosts[strings.TrimSpace(owner)]) > 0
}

func (s *Service) activeHost(owner string) *host {
	s.mu.Lock()
	defer s.mu.Unlock()
	hosts := s.hosts[owner]
	if len(hosts) == 0 {
		return nil
	}
	return hosts[len(hosts)-1]
}

// call 发送一条原语指令并等待回执；超时或取消后结果未知，不自动重试。
func (s *Service) call(
	ctx context.Context,
	scope Scope,
	op string,
	params map[string]any,
	timeout time.Duration,
) (map[string]any, error) {
	target := s.activeHost(scope.OwnerUserID)
	if target == nil {
		return nil, ErrHostUnavailable
	}
	if timeout <= 0 {
		timeout = defaultCommandTimeout
	}
	callCtx, cancel := context.WithTimeout(ctx, min(timeout, maxCommandTimeout))
	defer cancel()

	requestID := fmt.Sprintf("wb-browser-%d", s.sequence.Add(1))
	reply := make(chan response, 1)
	s.mu.Lock()
	s.pending[requestID] = pendingCall{hostID: target.id, reply: reply}
	s.mu.Unlock()

	if params == nil {
		params = map[string]any{}
	}
	deadline, _ := callCtx.Deadline()
	message := map[string]any{
		"type":      "workbench_browser.command",
		"id":        requestID,
		"op":        op,
		"room_id":   scope.RoomID,
		"agent_id":  scope.AgentID,
		"params":    params,
		"budget_ms": time.Until(deadline).Milliseconds(),
	}
	if err := target.send(callCtx, message); err != nil {
		s.forget(requestID)
		return nil, fmt.Errorf("发送工作台浏览器指令失败，结果未知，请先核对页面: %w", err)
	}

	select {
	case answer := <-reply:
		return answer.result, answer.err
	case <-callCtx.Done():
		if !s.forget(requestID) {
			// 回执已经赢得竞争，以它为准。
			answer := <-reply
			return answer.result, answer.err
		}
		s.logger.Warn("Workbench browser command timeout", "request_id", requestID, "op", op)
		return nil, fmt.Errorf("工作台浏览器指令 %s 等待结束，结果未知；请先核对页面，勿自动重试: %w", op, callCtx.Err())
	}
}

// forget 移除等待项，返回它是否仍在等待（false 表示回执已投递）。
func (s *Service) forget(requestID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, waiting := s.pending[requestID]
	delete(s.pending, requestID)
	return waiting
}

// rememberSnapshot 保存该窗格最近一次快照行，返回上一版（无则 nil）。
func (s *Service) rememberSnapshot(scope Scope, lines []string) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := scope.paneKey()
	previous := s.snapshot[key]
	s.snapshot[key] = lines
	return previous
}

// forgetSnapshot 在导航或关闭后丢弃旧快照，下一次快照返回完整树。
func (s *Service) forgetSnapshot(scope Scope) {
	s.mu.Lock()
	delete(s.snapshot, scope.paneKey())
	s.mu.Unlock()
}
