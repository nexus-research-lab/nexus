// INPUT: 已鉴权 Agent/owner 上下文、workspace 根目录、隔离与桌面沙箱策略，以及终端创建/缩放/读写请求。
// OUTPUT: owner 隔离、仅在无沙箱合同时放行、受并发上限约束的 PTY 会话管理器与原子回放订阅。
// POS: 交互式终端唯一生命周期所有者；退出会话限时保留供客户端读取退出码，AppServices.Close 时全量回收。
package terminal

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/runtime/workspaceisolation"
	agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"
)

const (
	maxTerminalsPerOwner = 6
	defaultCols          = 100
	defaultRows          = 28
	minCols              = 20
	maxCols              = 500
	minRows              = 5
	maxRows              = 200
	// subscriberMaxPendingBytes 限制单个慢消费者的待发送字节上限（512 KiB）：
	// macOS 非阻塞 PTY 每次 Read 可能仅返回 10–32 B，按字节上限合并发送既能吸收 seq 1 5000 等突发输出，
	// 又能在客户端真正卡死时有界摘除并触发 1013 重连回放。
	subscriberMaxPendingBytes = 512 * 1024
	subscriberMaxFrameBytes   = 32 * 1024
	readChunkBytes            = 16 * 1024
	// exitDrainWindow 是 shell 退出后等待剩余输出读尽的上限，超时即关闭 PTY 解除读阻塞。
	exitDrainWindow = 250 * time.Millisecond
	// exitedRetention 是已退出会话保留供客户端读取退出码与最后输出的时长。
	exitedRetention = 5 * time.Minute
	// detachedIdleTimeout 是无任何客户端挂载的运行中终端被回收前的空闲上限。
	detachedIdleTimeout = 12 * time.Hour
	idleSweepInterval   = 10 * time.Minute
)

var (
	// ErrTerminalNotFound 表示终端不存在或不属于当前 owner。
	ErrTerminalNotFound = errors.New("terminal session not found")
	// ErrTerminalLimitReached 表示当前 owner 的活跃终端数量已达上限。
	ErrTerminalLimitReached = errors.New("active terminal limit reached")
	// ErrSandboxUnavailable 表示当前隔离策略下不允许启动未受沙箱约束的交互式终端。
	ErrSandboxUnavailable = errors.New("interactive terminal unavailable under enforced isolation mode")
	// ErrInvalidCwd 表示请求的相对工作目录非法或越出 workspace。
	ErrInvalidCwd = errors.New("invalid terminal working directory")
	// ErrProjectWorkDirUnavailable 表示请求在项目工作目录启动终端，但项目目录已失效或项目解析未注入。
	ErrProjectWorkDirUnavailable = errors.New("project work dir unavailable for terminal")
)

type terminalSubscriber struct {
	mu       sync.Mutex
	pending  []byte
	closed   bool
	drop     bool
	notify   chan struct{}
	stop     chan struct{}
	stopOnce sync.Once
	out      chan []byte
}

func newTerminalSubscriber() *terminalSubscriber {
	sub := &terminalSubscriber{
		notify: make(chan struct{}, 1),
		stop:   make(chan struct{}),
		out:    make(chan []byte, 1),
	}
	go sub.deliverLoop()
	return sub
}

func (s *terminalSubscriber) enqueue(chunk []byte) bool {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return false
	}
	if len(s.pending)+len(chunk) > subscriberMaxPendingBytes {
		s.closed = true
		s.drop = true
		s.pending = nil
		s.mu.Unlock()
		s.stopOnce.Do(func() { close(s.stop) })
		s.signal()
		return false
	}
	s.pending = append(s.pending, chunk...)
	s.mu.Unlock()
	s.signal()
	return true
}

func (s *terminalSubscriber) close(dropPending bool) {
	s.mu.Lock()
	s.closed = true
	if dropPending {
		s.drop = true
		s.pending = nil
	}
	s.mu.Unlock()
	if dropPending {
		s.stopOnce.Do(func() { close(s.stop) })
	}
	s.signal()
}

func (s *terminalSubscriber) signal() {
	select {
	case s.notify <- struct{}{}:
	default:
	}
}

func (s *terminalSubscriber) deliverLoop() {
	defer close(s.out)
	for {
		s.mu.Lock()
		if s.drop {
			s.mu.Unlock()
			return
		}
		if len(s.pending) == 0 {
			if s.closed {
				s.mu.Unlock()
				return
			}
			s.mu.Unlock()
			select {
			case <-s.notify:
			case <-s.stop:
				return
			}
			continue
		}
		frameLen := min(len(s.pending), subscriberMaxFrameBytes)
		frame := make([]byte, frameLen)
		copy(frame, s.pending[:frameLen])
		if frameLen == len(s.pending) {
			s.pending = s.pending[:0]
		} else {
			remaining := copy(s.pending, s.pending[frameLen:])
			s.pending = s.pending[:remaining]
		}
		s.mu.Unlock()

		select {
		case s.out <- frame:
		case <-s.stop:
			return
		}
	}
}

// DesktopSandboxReader 返回 owner 是否开启了桌面沙箱偏好；开启时终端必须拒绝启动。
type DesktopSandboxReader func(ctx context.Context, ownerUserID string) (bool, error)

type managedTerminal struct {
	id          string
	agentID     string
	ownerUserID string
	cwd         string
	createdAt   time.Time
	pty         ptyProcess
	history     *ringBuffer

	mu           sync.Mutex
	cols         int
	rows         int
	status       string
	exitCode     *int
	closed       bool
	done         chan struct{}
	subscribers  map[string]*terminalSubscriber
	detachedAt   time.Time
	lastOutputAt time.Time
}

// Attachment 表示客户端挂载到单个终端会话的实时输出流与初始回放快照。
// Output 关闭而 Done 未关闭时表示该订阅因消费过慢被摘除，客户端应重连并以快照重建屏幕。
type Attachment struct {
	Info        SessionInfo
	Snapshot    []byte
	Output      <-chan []byte
	Done        <-chan struct{}
	Unsubscribe func()
}

// ProjectResolver 读取当前 owner 的项目视图，供项目工作台在项目工作目录启动终端。
type ProjectResolver interface {
	Get(ctx context.Context, projectID string) (protocol.ProjectView, error)
}

// Service 管理所有交互式 PTY 终端会话的生命周期。
type Service struct {
	cfg            config.Config
	agents         *agentsvc.Service
	desktopSandbox DesktopSandboxReader
	projects       ProjectResolver

	mu        sync.Mutex
	sessions  map[string]*managedTerminal
	reserved  map[string]int
	closed    bool
	stopSweep chan struct{}
}

// SetProjects 注入项目解析器，允许桌面终端以项目工作目录为根启动。
func (s *Service) SetProjects(projects ProjectResolver) {
	s.projects = projects
}

// NewService 创建交互式终端服务；desktopSandbox 为 nil 时视为未开启桌面沙箱。
func NewService(cfg config.Config, agents *agentsvc.Service, desktopSandbox DesktopSandboxReader) *Service {
	s := &Service{
		cfg:            cfg,
		agents:         agents,
		desktopSandbox: desktopSandbox,
		sessions:       make(map[string]*managedTerminal),
		reserved:       make(map[string]int),
		stopSweep:      make(chan struct{}),
	}
	go s.sweepDetached()
	return s
}

// DesktopHostAllowed 判断当前配置是否满足桌面端本机交互式终端的全部前置条件：
// desktop 模式、loopback 监听地址与宿主注入的 DesktopSessionToken 三者缺一不可。
func DesktopHostAllowed(cfg config.Config) bool {
	return strings.EqualFold(strings.TrimSpace(cfg.AppMode), "desktop") &&
		strings.TrimSpace(cfg.DesktopSessionToken) != "" &&
		IsLoopbackHost(cfg.Host)
}

// IsLoopbackHost 判断监听地址是否为本机回环地址。
func IsLoopbackHost(host string) bool {
	trimmed := strings.Trim(strings.TrimSpace(host), "[]")
	if strings.EqualFold(trimmed, "localhost") {
		return true
	}
	ip := net.ParseIP(trimmed)
	return ip != nil && ip.IsLoopback()
}

// Create 在已校验的 Agent workspace 内启动一个新的 PTY 终端会话。
func (s *Service) Create(ctx context.Context, params CreateParams) (*SessionInfo, error) {
	ownerUserID := resolveOwnerUserID(ctx)
	if err := s.ensureUnsandboxed(ctx, ownerUserID); err != nil {
		return nil, err
	}
	agentValue, err := s.agents.GetAgent(ctx, strings.TrimSpace(params.AgentID))
	if err != nil {
		return nil, err
	}
	baseWorkspacePath := agentValue.WorkspacePath
	if projectID := strings.TrimSpace(params.ProjectID); projectID != "" {
		if s.projects == nil {
			return nil, ErrProjectWorkDirUnavailable
		}
		projectView, projectErr := s.projects.Get(ctx, projectID)
		if projectErr != nil {
			return nil, projectErr
		}
		if projectView.WorkDirState == protocol.ProjectWorkDirMissing || strings.TrimSpace(projectView.WorkDir) == "" {
			return nil, ErrProjectWorkDirUnavailable
		}
		baseWorkspacePath = projectView.WorkDir
	}
	targetCwd, relCwd, err := resolveTerminalCwd(baseWorkspacePath, params.Cwd)
	if err != nil {
		return nil, err
	}

	cols := clampDimension(params.Cols, defaultCols, minCols, maxCols)
	rows := clampDimension(params.Rows, defaultRows, minRows, maxRows)

	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil, errors.New("terminal service is closed")
	}
	runningForOwner := s.reserved[ownerUserID]
	for _, existing := range s.sessions {
		if existing.ownerUserID == ownerUserID && existing.isRunning() {
			runningForOwner++
		}
	}
	if runningForOwner >= maxTerminalsPerOwner {
		s.mu.Unlock()
		return nil, ErrTerminalLimitReached
	}
	// 启动 PTY 在锁外进行，先占位避免并发创建越过上限。
	s.reserved[ownerUserID]++
	s.mu.Unlock()
	releaseReservation := func() {
		if s.reserved[ownerUserID] <= 1 {
			delete(s.reserved, ownerUserID)
			return
		}
		s.reserved[ownerUserID]--
	}

	proc, err := startPTY(targetCwd, uint16(cols), uint16(rows))
	if err != nil {
		s.mu.Lock()
		releaseReservation()
		s.mu.Unlock()
		return nil, err
	}

	now := time.Now().UTC()
	sessionID := newTerminalID()
	session := &managedTerminal{
		id:           sessionID,
		agentID:      agentValue.AgentID,
		ownerUserID:  ownerUserID,
		cwd:          relCwd,
		createdAt:    now,
		pty:          proc,
		history:      newRingBuffer(defaultRingBufferCapacity),
		cols:         cols,
		rows:         rows,
		status:       StatusRunning,
		done:         make(chan struct{}),
		subscribers:  make(map[string]*terminalSubscriber),
		detachedAt:   now,
		lastOutputAt: now,
	}

	s.mu.Lock()
	releaseReservation()
	if s.closed {
		s.mu.Unlock()
		_ = proc.Close()
		_, _ = proc.Wait()
		return nil, errors.New("terminal service is closed")
	}
	s.sessions[sessionID] = session
	s.mu.Unlock()

	session.start(func() { s.scheduleExitedRemoval(session) })
	info := session.info()
	return &info, nil
}

// List 返回当前 owner 在指定 Agent 下的终端会话列表。
func (s *Service) List(ctx context.Context, agentID string) ([]SessionInfo, error) {
	agentValue, err := s.agents.GetAgent(ctx, strings.TrimSpace(agentID))
	if err != nil {
		return nil, err
	}
	ownerUserID := resolveOwnerUserID(ctx)

	s.mu.Lock()
	items := make([]SessionInfo, 0)
	for _, session := range s.sessions {
		if session.ownerUserID == ownerUserID && session.agentID == agentValue.AgentID {
			items = append(items, session.info())
		}
	}
	s.mu.Unlock()

	slices.SortFunc(items, func(a SessionInfo, b SessionInfo) int {
		if a.CreatedAt.Before(b.CreatedAt) {
			return -1
		}
		if a.CreatedAt.After(b.CreatedAt) {
			return 1
		}
		return strings.Compare(a.TerminalID, b.TerminalID)
	})
	return items, nil
}

// ReadOutput 只读读取当前 owner 与 Agent 作用域下的工作台终端输出（经 ANSI 清洗与大小截断）。
// 不允许跨 owner、跨 Agent，且在开启任何沙箱合同时 fail closed。
func (s *Service) ReadOutput(ctx context.Context, params ReadOutputParams) (*OutputSnapshot, error) {
	ownerUserID := resolveOwnerUserID(ctx)
	if err := s.ensureUnsandboxed(ctx, ownerUserID); err != nil {
		return nil, err
	}
	agentValue, err := s.agents.GetAgent(ctx, params.AgentID)
	if err != nil {
		return nil, err
	}

	s.mu.Lock()
	owned := make([]*managedTerminal, 0)
	for _, session := range s.sessions {
		if session.ownerUserID == ownerUserID && session.agentID == agentValue.AgentID {
			owned = append(owned, session)
		}
	}
	s.mu.Unlock()

	type candidate struct {
		session *managedTerminal
		info    SessionInfo
	}
	candidates := make([]candidate, 0, len(owned))
	for _, session := range owned {
		candidates = append(candidates, candidate{
			session: session,
			info:    session.info(),
		})
	}
	slices.SortFunc(candidates, func(a candidate, b candidate) int {
		if a.info.CreatedAt.Before(b.info.CreatedAt) {
			return -1
		}
		if a.info.CreatedAt.After(b.info.CreatedAt) {
			return 1
		}
		return strings.Compare(a.info.TerminalID, b.info.TerminalID)
	})

	summaries := make([]SessionInfo, len(candidates))
	for i, c := range candidates {
		summaries[i] = c.info
	}
	if params.ListOnly {
		return &OutputSnapshot{Terminals: summaries}, nil
	}

	var chosen *candidate
	if params.TerminalID != "" {
		for i := range candidates {
			if candidates[i].info.TerminalID == params.TerminalID {
				chosen = &candidates[i]
				break
			}
		}
		if chosen == nil {
			return nil, ErrTerminalNotFound
		}
	} else {
		// 未指定 terminal_id 时优先选运行中、其次最近有输出的终端，方便直接查看当前 dev server 或刚报错的命令。
		for i := range candidates {
			if chosen == nil || isMoreActiveTerminal(candidates[i].info, chosen.info) {
				chosen = &candidates[i]
			}
		}
	}
	if chosen == nil {
		return &OutputSnapshot{Terminals: summaries}, nil
	}

	chosen.session.mu.Lock()
	raw := chosen.session.history.Snapshot()
	selectedInfo := chosen.session.infoLocked()
	chosen.session.mu.Unlock()

	output, lineCount, truncated := sanitizeTerminalOutput(raw, params.TailLines, params.MaxBytes)
	return &OutputSnapshot{
		Terminals: summaries,
		Selected:  &selectedInfo,
		Output:    output,
		LineCount: lineCount,
		Truncated: truncated,
	}, nil
}

func isMoreActiveTerminal(a SessionInfo, b SessionInfo) bool {
	aRunning := a.Status == StatusRunning
	bRunning := b.Status == StatusRunning
	if aRunning != bRunning {
		return aRunning
	}
	if !a.LastOutputAt.Equal(b.LastOutputAt) {
		return a.LastOutputAt.After(b.LastOutputAt)
	}
	if !a.CreatedAt.Equal(b.CreatedAt) {
		return a.CreatedAt.After(b.CreatedAt)
	}
	return a.TerminalID > b.TerminalID
}

// Attach 订阅终端实时输出并原子获取环形缓冲回放快照。
func (s *Service) Attach(ctx context.Context, terminalID string) (*Attachment, error) {
	session, err := s.lookupOwned(ctx, terminalID)
	if err != nil {
		return nil, err
	}
	subID := newTerminalID()
	sub := newTerminalSubscriber()

	// 快照与订阅登记在同一把锁内完成；pumpOutput 写缓冲与广播也持同一把锁，
	// 因此任一输出块要么已在快照中、要么只经实时流送达，不会重复或遗漏。
	session.mu.Lock()
	snapshot := session.history.Snapshot()
	info := session.infoLocked()
	if !session.closed {
		session.subscribers[subID] = sub
	} else {
		sub.close(true)
	}
	session.mu.Unlock()

	return &Attachment{
		Info:     info,
		Snapshot: snapshot,
		Output:   sub.out,
		Done:     session.done,
		Unsubscribe: func() {
			session.mu.Lock()
			if existing, ok := session.subscribers[subID]; ok {
				delete(session.subscribers, subID)
				existing.close(true)
			} else {
				// 即使已被 finish() 摘除，仍确保停止尚未排空的投递循环，避免 goroutine 泄漏。
				sub.close(true)
			}
			if len(session.subscribers) == 0 {
				session.detachedAt = time.Now()
			}
			session.mu.Unlock()
		},
	}, nil
}

// Write 向运行中的终端写入原始 stdin 字节。
func (s *Service) Write(ctx context.Context, terminalID string, data []byte) error {
	if len(data) == 0 {
		return nil
	}
	session, err := s.lookupOwned(ctx, terminalID)
	if err != nil {
		return err
	}
	if !session.isRunning() {
		return errors.New("terminal session has exited")
	}
	_, err = session.pty.Write(data)
	return err
}

// Resize 调整终端窗口行列数。
func (s *Service) Resize(ctx context.Context, terminalID string, cols int, rows int) error {
	session, err := s.lookupOwned(ctx, terminalID)
	if err != nil {
		return err
	}
	clampedCols := clampDimension(cols, defaultCols, minCols, maxCols)
	clampedRows := clampDimension(rows, defaultRows, minRows, maxRows)
	if !session.isRunning() {
		return nil
	}
	if err = session.pty.Resize(uint16(clampedCols), uint16(clampedRows)); err != nil {
		return err
	}
	session.mu.Lock()
	session.cols = clampedCols
	session.rows = clampedRows
	session.mu.Unlock()
	return nil
}

// GetInfo 返回终端最新状态（含退出码）。
func (s *Service) GetInfo(ctx context.Context, terminalID string) (*SessionInfo, error) {
	session, err := s.lookupOwned(ctx, terminalID)
	if err != nil {
		return nil, err
	}
	info := session.info()
	return &info, nil
}

// CloseSession 主动结束并移除指定终端会话。
func (s *Service) CloseSession(ctx context.Context, terminalID string) error {
	session, err := s.lookupOwned(ctx, terminalID)
	if err != nil {
		return err
	}
	s.mu.Lock()
	delete(s.sessions, session.id)
	s.mu.Unlock()
	return session.terminate()
}

// Close 在宿主退出时回收所有存活 PTY 终端进程。
func (s *Service) Close(_ context.Context) error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	close(s.stopSweep)
	active := make([]*managedTerminal, 0, len(s.sessions))
	for _, session := range s.sessions {
		active = append(active, session)
	}
	clear(s.sessions)
	s.mu.Unlock()

	var closeErrs []error
	for _, session := range active {
		if err := session.terminate(); err != nil {
			closeErrs = append(closeErrs, err)
		}
	}
	return errors.Join(closeErrs...)
}

func (s *Service) lookupOwned(ctx context.Context, terminalID string) (*managedTerminal, error) {
	normalizedID := strings.TrimSpace(terminalID)
	if normalizedID == "" {
		return nil, ErrTerminalNotFound
	}
	ownerUserID := resolveOwnerUserID(ctx)
	s.mu.Lock()
	session := s.sessions[normalizedID]
	s.mu.Unlock()
	if session == nil || session.ownerUserID != ownerUserID {
		return nil, ErrTerminalNotFound
	}
	return session, nil
}

// start 启动输出泵与退出监视；onExited 在会话收口后调用一次。
func (m *managedTerminal) start(onExited func()) {
	pumpDone := make(chan struct{})
	go func() {
		defer close(pumpDone)
		m.pumpOutput()
	}()
	go func() {
		exitCode, _ := m.pty.Wait()
		// shell 退出后后台子进程或 ConPTY 可能仍持有输出端，读循环不会自行结束；
		// 给残余输出一个短窗口读尽，再关闭 PTY 解除阻塞并回收整个进程组。
		select {
		case <-pumpDone:
		case <-time.After(exitDrainWindow):
		}
		_ = m.pty.Close()
		<-pumpDone
		m.finish(exitCode)
		if onExited != nil {
			onExited()
		}
	}()
}

func (m *managedTerminal) pumpOutput() {
	buf := make([]byte, readChunkBytes)
	for {
		n, readErr := m.pty.Read(buf)
		if n > 0 {
			chunk := make([]byte, n)
			copy(chunk, buf[:n])
			m.appendOutput(chunk)
		}
		if readErr != nil {
			return
		}
	}
}

func (m *managedTerminal) finish(exitCode int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return
	}
	m.closed = true
	m.status = StatusExited
	code := exitCode
	m.exitCode = &code
	for id, sub := range m.subscribers {
		sub.close(false)
		delete(m.subscribers, id)
	}
	close(m.done)
}

// appendOutput 在同一把锁内写入回放缓冲并广播，保证与 Attach 的快照/订阅原子互斥。
func (m *managedTerminal) appendOutput(chunk []byte) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.history.Write(chunk)
	m.lastOutputAt = time.Now().UTC()
	for id, sub := range m.subscribers {
		if !sub.enqueue(chunk) {
			// 慢消费者超过 512 KiB 待发上限时摘除并关闭其通道，客户端重连后以环形缓冲快照重建屏幕。
			delete(m.subscribers, id)
			if len(m.subscribers) == 0 {
				m.detachedAt = time.Now()
			}
		}
	}
}

func (m *managedTerminal) terminate() error {
	err := m.pty.Close()
	<-m.done
	return err
}

func (m *managedTerminal) isRunning() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return !m.closed && m.status == StatusRunning
}

func (m *managedTerminal) info() SessionInfo {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.infoLocked()
}

func (m *managedTerminal) infoLocked() SessionInfo {
	var codeCopy *int
	if m.exitCode != nil {
		v := *m.exitCode
		codeCopy = &v
	}
	return SessionInfo{
		TerminalID:   m.id,
		AgentID:      m.agentID,
		Cwd:          m.cwd,
		Shell:        m.pty.Shell(),
		Cols:         m.cols,
		Rows:         m.rows,
		Status:       m.status,
		ExitCode:     codeCopy,
		CreatedAt:    m.createdAt,
		LastOutputAt: m.lastOutputAt,
	}
}

// ensureUnsandboxed 只在宿主没有任何沙箱合同时放行交互式终端：
// 终端是不经 runtime launcher、Landlock 或桌面 Seatbelt/MXC 的宿主 shell，
// 任何隔离模式（audit/enforce）或 owner 开启桌面沙箱时都必须拒绝，避免绕过 Agent 的执行边界。
func (s *Service) ensureUnsandboxed(ctx context.Context, ownerUserID string) error {
	mode, err := workspaceisolation.NormalizeMode(s.cfg.RuntimeIsolationMode)
	if err != nil || mode != workspaceisolation.ModeOff {
		return ErrSandboxUnavailable
	}
	if !s.cfg.DesktopSandboxEnabled || s.desktopSandbox == nil {
		return nil
	}
	enabled, err := s.desktopSandbox(ctx, ownerUserID)
	if err != nil || enabled {
		return ErrSandboxUnavailable
	}
	return nil
}

// scheduleExitedRemoval 在保留期后移除已退出会话，释放其回放缓冲。
func (s *Service) scheduleExitedRemoval(session *managedTerminal) {
	time.AfterFunc(exitedRetention, func() {
		s.mu.Lock()
		if s.sessions[session.id] == session {
			delete(s.sessions, session.id)
		}
		s.mu.Unlock()
	})
}

// sweepDetached 回收长时间无人挂载的运行中终端，兜底客户端丢失标签记录后遗留的进程。
func (s *Service) sweepDetached() {
	ticker := time.NewTicker(idleSweepInterval)
	defer ticker.Stop()
	for {
		select {
		case <-s.stopSweep:
			return
		case now := <-ticker.C:
			s.reapDetached(now)
		}
	}
}

func (s *Service) reapDetached(now time.Time) {
	var stale []*managedTerminal
	s.mu.Lock()
	for id, session := range s.sessions {
		session.mu.Lock()
		idle := !session.closed && len(session.subscribers) == 0 && now.Sub(session.detachedAt) >= detachedIdleTimeout
		session.mu.Unlock()
		if idle {
			delete(s.sessions, id)
			stale = append(stale, session)
		}
	}
	s.mu.Unlock()
	for _, session := range stale {
		_ = session.terminate()
	}
}

func resolveOwnerUserID(ctx context.Context) string {
	if ownerUserID := authctx.OwnerUserID(ctx); ownerUserID != "" {
		return ownerUserID
	}
	return authctx.SystemUserID
}

func resolveTerminalCwd(workspacePath string, rawCwd string) (string, string, error) {
	if err := os.MkdirAll(workspacePath, 0o755); err != nil {
		return "", "", err
	}
	root, err := confinedfs.Open(workspacePath)
	if err != nil {
		return "", "", err
	}
	defer root.Close()

	normalized := strings.ReplaceAll(strings.TrimSpace(rawCwd), "\\", "/")
	normalized = strings.Trim(normalized, "/")
	if normalized == "" || normalized == "." {
		return filepath.Clean(workspacePath), ".", nil
	}

	subRoot, err := root.OpenRootNoSymlink(normalized)
	if err != nil {
		return "", "", ErrInvalidCwd
	}
	defer subRoot.Close()

	absTarget := filepath.Clean(filepath.Join(workspacePath, filepath.FromSlash(normalized)))
	return absTarget, normalized, nil
}

func clampDimension(value int, fallback int, minVal int, maxVal int) int {
	if value <= 0 {
		return fallback
	}
	if value < minVal {
		return minVal
	}
	if value > maxVal {
		return maxVal
	}
	return value
}

func newTerminalID() string {
	var raw [12]byte
	_, _ = rand.Read(raw[:])
	return "term_" + hex.EncodeToString(raw[:])
}
