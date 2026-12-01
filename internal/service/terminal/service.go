// INPUT: 已鉴权 Agent/owner 上下文、workspace 根目录与终端创建/缩放/读写请求。
// OUTPUT: owner 隔离、受并发与沙箱策略约束的 PTY 会话管理器与重连回放订阅。
// POS: 交互式终端唯一生命周期所有者；AppServices.Close 时全量回收存活 PTY 进程。
package terminal

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/confinedfs"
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
	subscriberQueueDepth = 64
	readChunkBytes       = 16 * 1024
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
)

type terminalSubscriber struct {
	ch chan []byte
}

type managedTerminal struct {
	id          string
	agentID     string
	ownerUserID string
	cwd         string
	createdAt   time.Time
	pty         ptyProcess
	history     *ringBuffer

	mu          sync.Mutex
	cols        int
	rows        int
	status      string
	exitCode    *int
	closed      bool
	done        chan struct{}
	subscribers map[string]*terminalSubscriber
}

// Attachment 表示客户端挂载到单个终端会话的实时输出流与初始回放快照。
type Attachment struct {
	Info        SessionInfo
	Snapshot    []byte
	Output      <-chan []byte
	Done        <-chan struct{}
	Unsubscribe func()
}

// Service 管理所有交互式 PTY 终端会话的生命周期。
type Service struct {
	cfg    config.Config
	agents *agentsvc.Service

	mu       sync.Mutex
	sessions map[string]*managedTerminal
	closed   bool
}

// NewService 创建交互式终端服务。
func NewService(cfg config.Config, agents *agentsvc.Service) *Service {
	return &Service{
		cfg:      cfg,
		agents:   agents,
		sessions: make(map[string]*managedTerminal),
	}
}

// Create 在已校验的 Agent workspace 内启动一个新的 PTY 终端会话。
func (s *Service) Create(ctx context.Context, params CreateParams) (*SessionInfo, error) {
	if strings.EqualFold(s.cfg.RuntimeIsolationMode, "enforce") {
		return nil, ErrSandboxUnavailable
	}
	agentValue, err := s.agents.GetAgent(ctx, strings.TrimSpace(params.AgentID))
	if err != nil {
		return nil, err
	}
	ownerUserID := resolveOwnerUserID(ctx)
	targetCwd, relCwd, err := resolveTerminalCwd(agentValue.WorkspacePath, params.Cwd)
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
	runningForOwner := 0
	for _, existing := range s.sessions {
		if existing.ownerUserID == ownerUserID && existing.isRunning() {
			runningForOwner++
		}
	}
	if runningForOwner >= maxTerminalsPerOwner {
		s.mu.Unlock()
		return nil, ErrTerminalLimitReached
	}
	s.mu.Unlock()

	proc, err := startPTY(targetCwd, uint16(cols), uint16(rows))
	if err != nil {
		return nil, err
	}

	sessionID := newTerminalID()
	session := &managedTerminal{
		id:          sessionID,
		agentID:     agentValue.AgentID,
		ownerUserID: ownerUserID,
		cwd:         relCwd,
		createdAt:   time.Now().UTC(),
		pty:         proc,
		history:     newRingBuffer(defaultRingBufferCapacity),
		cols:        cols,
		rows:        rows,
		status:      StatusRunning,
		done:        make(chan struct{}),
		subscribers: make(map[string]*terminalSubscriber),
	}

	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		_ = proc.Close()
		return nil, errors.New("terminal service is closed")
	}
	s.sessions[sessionID] = session
	s.mu.Unlock()

	go session.pumpOutput()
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

// Attach 订阅终端实时输出并原子获取环形缓冲回放快照。
func (s *Service) Attach(ctx context.Context, terminalID string) (*Attachment, error) {
	session, err := s.lookupOwned(ctx, terminalID)
	if err != nil {
		return nil, err
	}
	subID := newTerminalID()
	sub := &terminalSubscriber{
		ch: make(chan []byte, subscriberQueueDepth),
	}

	session.mu.Lock()
	snapshot := session.history.Snapshot()
	info := session.infoLocked()
	if !session.closed {
		session.subscribers[subID] = sub
	} else {
		close(sub.ch)
	}
	session.mu.Unlock()

	return &Attachment{
		Info:     info,
		Snapshot: snapshot,
		Output:   sub.ch,
		Done:     session.done,
		Unsubscribe: func() {
			session.mu.Lock()
			if existing, ok := session.subscribers[subID]; ok {
				delete(session.subscribers, subID)
				close(existing.ch)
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

func (m *managedTerminal) pumpOutput() {
	buf := make([]byte, readChunkBytes)
	for {
		n, readErr := m.pty.Read(buf)
		if n > 0 {
			chunk := make([]byte, n)
			copy(chunk, buf[:n])
			m.history.Write(chunk)
			m.broadcast(chunk)
		}
		if readErr != nil {
			break
		}
	}

	exitCode, _ := m.pty.Wait()
	_ = m.pty.Close()

	m.mu.Lock()
	if !m.closed {
		m.closed = true
		m.status = StatusExited
		code := exitCode
		m.exitCode = &code
		for id, sub := range m.subscribers {
			close(sub.ch)
			delete(m.subscribers, id)
		}
		close(m.done)
	}
	m.mu.Unlock()
}

func (m *managedTerminal) broadcast(chunk []byte) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, sub := range m.subscribers {
		select {
		case sub.ch <- chunk:
		default:
			// 慢消费者丢弃旧块而不是阻塞 PTY 主读循环，避免拖死子进程。
			select {
			case <-sub.ch:
			default:
			}
			select {
			case sub.ch <- chunk:
			default:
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
		TerminalID: m.id,
		AgentID:    m.agentID,
		Cwd:        m.cwd,
		Shell:      m.pty.Shell(),
		Cols:       m.cols,
		Rows:       m.rows,
		Status:     m.status,
		ExitCode:   codeCopy,
		CreatedAt:  m.createdAt,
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
