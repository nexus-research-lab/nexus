// INPUT: 线程存储、主智能体身份、常驻运行时（DM）、项目宿主事实与主窗口对话解析。
// OUTPUT: Service 与它的依赖接缝；作用域宿主事实（并发上限、是否接收新线程、协调者 session key）；作用域锁；线程变化通知。
// POS: 常驻线程领域入口；主窗口与项目协调者共用同一套规则，差别只在 host 的解析。
package thread

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	threadstore "github.com/nexus-research-lab/nexus/internal/storage/thread"
)

var (
	// ErrNotFound 表示 owner 的作用域里没有该线程或项目。
	ErrNotFound = threadstore.ErrNotFound
	// ErrInvalidInput 表示标题、任务、消息或收尾结局不合法。
	ErrInvalidInput = errors.New("invalid thread input")
	// ErrThreadLimit 表示今天在这个作用域里开的线程已达上限。
	ErrThreadLimit = errors.New("今天开的线程已达上限")
	// ErrThreadQueued 表示线程还在排队，启动后才能发消息。
	ErrThreadQueued = errors.New("线程还在排队，启动后才能发消息")
	// ErrScopeNotActive 表示线程所属的项目已暂停或归档，不能开线程或给线程发消息。
	ErrScopeNotActive = errors.New("项目已暂停或归档")
	// ErrThreadsUnavailable 表示主智能体不可用，暂时没有线程入口。
	ErrThreadsUnavailable = errors.New("主智能体不可用，暂时不能开线程")
)

// MainAgents 解析当前 owner 的主智能体；线程与协调者都以它的身份运行。
type MainAgents interface {
	GetDefaultAgent(context.Context) (*protocol.Agent, error)
}

// MainWindows 解析主智能体唯一的主窗口对话，主窗口线程的结果交回这里。
type MainWindows interface {
	EnsureDirectRoom(context.Context, string) (*protocol.ConversationContextAggregate, error)
}

// Projects 是项目作为线程宿主的事实，由 Project 服务实现。
type Projects interface {
	// ThreadHost 读取项目的线程宿主事实；项目不存在时 ok 为假。
	ThreadHost(ctx context.Context, ownerUserID string, projectID string) (ProjectHost, bool, error)
	// CoordinatorProjectID 返回以该对话为协调者的项目；不是协调者对话时为空。
	CoordinatorProjectID(ctx context.Context, ownerUserID string, conversationID string) (string, error)
}

// ProjectHost 是项目作为线程宿主的事实：协调者对话、是否接收新线程与输入、并发上限（0 取默认值）。
type ProjectHost struct {
	ConversationID string
	Active         bool
	Concurrency    int
}

// Runtime 是常驻会话（协调者与线程）的运行时控制，由 DM 服务实现。
type Runtime interface {
	// PrepareResident 建好线程的隐藏会话，让新线程在第一条输入之前也能读消息与会话设置。
	PrepareResident(ctx context.Context, ownerUserID string, sessionKey string) error
	// WakeResident 在线程重新可派发时处理 inbox 里积压的事件。
	WakeResident(ctx context.Context, ownerUserID string, sessionKey string)
	// StopResident 中断常驻会话正在运行的 run。
	StopResident(ctx context.Context, ownerUserID string, sessionKey string) error
	// ForgetResident 撤销常驻会话 inbox 里还没处理的事件，包括待触发的跟进。
	ForgetResident(ctx context.Context, ownerUserID string, sessionKey string) error
	// SendToThread 把协调者、用户或其他线程的输入写进线程 inbox 并唤醒线程。
	SendToThread(ctx context.Context, ownerUserID string, sessionKey string, message Message) error
	// NotifyCoordinator 把线程一轮的结果或捎的话写进协调者 inbox 并唤醒协调者。
	NotifyCoordinator(ctx context.Context, ownerUserID string, sessionKey string, update Update) error
	// ResidentActivity 读取常驻会话的运行时事实：是否在跑或有待处理输入、是否在等用户。
	ResidentActivity(ctx context.Context, ownerUserID string, sessionKey string) Activity
	// RoundUserMessages 逐字读出用户交给协调者某一轮的消息，供协调者转给线程时附上原话。
	RoundUserMessages(ctx context.Context, ownerUserID string, sessionKey string, roundID string) ([]string, error)
}

// Message 是交给线程的一条输入；Start 表示开线程时的任务说明，ByUser 表示任务是用户自己开的，
// From 非空表示来自另一条线程而不是协调者。
type Message struct {
	ThreadID string
	Title    string
	Content  string
	Start    bool
	ByUser   bool
	From     *Peer
	// UserQuotes 是宿主逐字抄来的用户原话（协调者要求附上时），线程据此把它当作用户本人的话。
	UserQuotes []string
	// DedupeKey 让同一条输入重复写入只留一条事件。
	DedupeKey string
}

// Peer 标明发消息的那条线程。
type Peer struct {
	ThreadID string
	Title    string
}

// Update 是线程交给协调者的输入：一轮结束时的结果（状态与线程给用户看的回复原文），
// 或 Message 为真时线程直接捎给协调者的话（用户看不到）。DedupeKey 只用于后者，结果按 round_id 去重。
type Update struct {
	ThreadID  string
	Title     string
	RoundID   string
	Status    protocol.ThreadStatus
	Reply     string
	Message   bool
	DedupeKey string
}

// Activity 是常驻会话的运行时事实，线程状态据此推导。
type Activity struct {
	Working      bool
	WaitingOnYou bool
}

// Service 是常驻线程领域服务。
type Service struct {
	repo        *threadstore.Repository
	now         func() time.Time
	agents      MainAgents
	runtime     Runtime
	projects    Projects
	mainWindows MainWindows
	// changed 在线程列表或某条线程的状态可能变化时通知前端重读；未注入时不通知。
	changed func(ctx context.Context, ownerUserID string, scope protocol.ThreadScope)
	// scopeLocks 按 owner + 作用域串行开线程与排队补位：数并发位、写行、启动必须一气呵成，否则同一轮并行开线程会一起越过上限。
	scopeLocks sync.Map
	// sessionProjects 缓存对话 → project_id 的归属判定（主窗口线程为空串），供存储层定位 session 目录。
	sessionProjects sync.Map
}

// NewService 创建线程服务。
func NewService(repo *threadstore.Repository) *Service {
	return &Service{repo: repo, now: func() time.Time { return time.Now().UTC() }}
}

// SetRuntime 注入运行时依赖；未注入时线程只是数据，不能开线程或发消息。
func (s *Service) SetRuntime(agents MainAgents, runtime Runtime, projects Projects, mainWindows MainWindows) {
	s.agents, s.runtime, s.projects, s.mainWindows = agents, runtime, projects, mainWindows
}

// SetChangedNotifier 注入线程变化的实时通知。
func (s *Service) SetChangedNotifier(notify func(ctx context.Context, ownerUserID string, scope protocol.ThreadScope)) {
	s.changed = notify
}

// lockScope 锁住 owner 的一个线程作用域，返回解锁函数。
func (s *Service) lockScope(ownerUserID string, scope protocol.ThreadScope) func() {
	value, _ := s.scopeLocks.LoadOrStore(ownerUserID+"\x00"+string(scope.Kind)+"\x00"+scope.ProjectID, &sync.Mutex{})
	mu := value.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

func (s *Service) notify(ctx context.Context, ownerUserID string, scope protocol.ThreadScope) {
	if s.changed != nil {
		s.changed(ctx, ownerUserID, scope)
	}
}

// host 是一个作用域作为线程宿主的事实；协调者 session key 由 coordinatorKey 按需解析。
type host struct {
	scope       protocol.ThreadScope
	mainAgentID string
	active      bool
	concurrency int
	// projectConversationID 是项目协调者的对话；主窗口作用域为空，主窗口对话按需解析。
	projectConversationID string
}

// host 读取作用域的宿主事实；项目不存在时返回 ErrNotFound。
func (s *Service) host(ctx context.Context, ownerUserID string, scope protocol.ThreadScope) (host, error) {
	value := host{scope: scope, mainAgentID: s.mainAgentID(ctx), active: true, concurrency: protocol.ThreadDefaultConcurrency}
	switch scope.Kind {
	case protocol.ThreadScopeMain:
		return value, nil
	case protocol.ThreadScopeProject:
		if s.projects == nil {
			return value, ErrNotFound
		}
		project, ok, err := s.projects.ThreadHost(ctx, ownerUserID, scope.ProjectID)
		if err != nil {
			return value, err
		}
		if !ok {
			return value, ErrNotFound
		}
		value.active, value.projectConversationID = project.Active, project.ConversationID
		if project.Concurrency > 0 {
			value.concurrency = project.Concurrency
		}
		return value, nil
	default:
		return value, ErrInvalidInput
	}
}

// runnable 表示宿主能驱动线程：主智能体与运行时都在。
func (h host) runnable(s *Service) bool {
	return h.mainAgentID != "" && s.runtime != nil
}

// coordinatorKey 解析线程结果的去处：项目协调者对话，或主智能体的主窗口；主智能体不可用时为空。
func (s *Service) coordinatorKey(ctx context.Context, h host) string {
	if h.mainAgentID == "" {
		return ""
	}
	if h.scope.Kind == protocol.ThreadScopeProject {
		return sessionKeyOf(h.mainAgentID, h.projectConversationID)
	}
	conversationID, err := s.mainWindowConversation(ctx, h.mainAgentID)
	if err != nil {
		logx.FromContext(ctx).Warn("解析主窗口对话失败", "err", err)
		return ""
	}
	return sessionKeyOf(h.mainAgentID, conversationID)
}

func (s *Service) mainWindowConversation(ctx context.Context, mainAgentID string) (string, error) {
	if s.mainWindows == nil || mainAgentID == "" {
		return "", nil
	}
	conversation, err := s.mainWindows.EnsureDirectRoom(ctx, mainAgentID)
	if err != nil || conversation == nil {
		return "", err
	}
	return conversation.Conversation.ID, nil
}

// mainAgentID 解析当前 owner 的主智能体；失败只降级为没有线程入口。
func (s *Service) mainAgentID(ctx context.Context) string {
	if s.agents == nil {
		return ""
	}
	agent, err := s.agents.GetDefaultAgent(ctx)
	if err != nil || agent == nil {
		logx.FromContext(ctx).Warn("解析主智能体失败，暂无线程入口", "err", err)
		return ""
	}
	return agent.AgentID
}

// MaintenanceThreadSummary 是项目后台自动记忆整理消费的线程快照：结果摘要作为项目整理输入，
// 对话 ID 用于把线程 transcript 排除出主智能体的个人整理。
type MaintenanceThreadSummary struct {
	ThreadID       string
	ConversationID string
	Title          string
	State          protocol.ThreadState
	Task           string
	LastReply      string
	UpdatedAt      time.Time
}

// ListProjectThreadsForMaintenance 列出项目下的全部线程（含尚无交回结果的线程），供后台记忆整理读取。
func (s *Service) ListProjectThreadsForMaintenance(
	ctx context.Context,
	ownerUserID string,
	projectID string,
) ([]MaintenanceThreadSummary, error) {
	if s == nil || s.repo == nil || ownerUserID == "" || projectID == "" {
		return nil, nil
	}
	items, err := s.repo.List(ctx, ownerUserID, protocol.ProjectThreadScope(projectID))
	if err != nil {
		return nil, err
	}
	summaries := make([]MaintenanceThreadSummary, 0, len(items))
	for _, item := range items {
		summaries = append(summaries, MaintenanceThreadSummary{
			ThreadID:       item.ThreadID,
			ConversationID: item.ConversationID,
			Title:          item.Title,
			State:          item.State,
			Task:           item.Task,
			LastReply:      item.LastReply,
			UpdatedAt:      item.UpdatedAt,
		})
	}
	return summaries, nil
}

// sessionKeyOf 是主智能体在某个对话里的 session key；任一为空时为空。
func sessionKeyOf(mainAgentID string, conversationID string) string {
	if mainAgentID == "" || conversationID == "" {
		return ""
	}
	return protocol.BuildRoomAgentSessionKey(conversationID, mainAgentID, protocol.RoomTypeDM)
}
