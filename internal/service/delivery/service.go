// INPUT: deliver_files 校验通过的交付（owner、Agent、会话、轮次、路径）；主智能体、主窗口对话与主窗口线程列表。
// OUTPUT: 交付登记与变化通知；主窗口「产出」列表（同一路径只留最近一次，标出来自哪条后台线程）。
// POS: 交付记录的领域入口；登记永不让交付失败，列表只认主窗口与主窗口线程的会话。
package delivery

import (
	"context"
	"sort"
	"time"

	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	deliverystore "github.com/nexus-research-lab/nexus/internal/storage/delivery"
)

const (
	// listScanLimit 是在本作用域会话里读取的最近交付行数上限；去重后最多返回 listLimit 个文件。
	listScanLimit = 500
	listLimit     = 200
)

// MainAgents 解析当前 owner 的主智能体。
type MainAgents interface {
	GetDefaultAgent(context.Context) (*protocol.Agent, error)
}

// MainWindows 解析主智能体唯一的主窗口对话。
type MainWindows interface {
	EnsureDirectRoom(context.Context, string) (*protocol.ConversationContextAggregate, error)
}

// MainThreads 列出主窗口或项目的后台线程（带 session key 与标题）。
type MainThreads interface {
	List(ctx context.Context, ownerUserID string, scope protocol.ThreadScope) ([]protocol.ThreadView, error)
}

// Projects 读取当前 owner 下项目的协调者会话信息。
type Projects interface {
	Get(ctx context.Context, projectID string) (protocol.ProjectView, error)
}

// Service 是交付记录服务。
type Service struct {
	repo        *deliverystore.Repository
	now         func() time.Time
	agents      MainAgents
	mainWindows MainWindows
	threads     MainThreads
	projects    Projects
	// changed 在主智能体有新交付时通知前端重读；未注入时不通知。
	changed func(ctx context.Context, ownerUserID string)
}

// NewService 创建交付记录服务。
func NewService(repo *deliverystore.Repository) *Service {
	return &Service{repo: repo, now: func() time.Time { return time.Now().UTC() }}
}

// SetMainWindow 注入主窗口事实；未注入时 ListMain 为空。
func (s *Service) SetMainWindow(agents MainAgents, mainWindows MainWindows, threads MainThreads) {
	s.agents, s.mainWindows, s.threads = agents, mainWindows, threads
}

// SetProjects 注入项目查询，供项目工作台列出协调者与项目线程交付过的文件。
func (s *Service) SetProjects(projects Projects) {
	s.projects = projects
}

// SetChangedNotifier 注入交付变化的实时通知。
func (s *Service) SetChangedNotifier(notify func(ctx context.Context, ownerUserID string)) {
	s.changed = notify
}

// RecordDeliveries 登记一次已校验的交付；失败只记日志，交付照常完成。
func (s *Service) RecordDeliveries(ctx context.Context, ownerUserID, agentID, sessionKey, agentRoundID string, paths []string) {
	now := s.now()
	values := make([]deliverystore.Delivery, 0, len(paths))
	for _, path := range paths {
		values = append(values, deliverystore.Delivery{
			OwnerUserID: ownerUserID, AgentID: agentID, SessionKey: sessionKey,
			AgentRoundID: agentRoundID, Path: path, DeliveredAt: now,
		})
	}
	if err := s.repo.Record(ctx, values); err != nil {
		logx.FromContext(ctx).Warn("登记文件交付失败", "agent_id", agentID, "err", err)
		return
	}
	if s.changed != nil {
		s.changed(ctx, ownerUserID)
	}
}

// ListMain 列出主智能体在主窗口与主窗口后台线程里交付过的文件，新的在前；同一路径只留最近一次。
func (s *Service) ListMain(ctx context.Context, ownerUserID string) ([]protocol.DeliveryView, error) {
	sources, mainAgentID, err := s.mainSources(ctx, ownerUserID)
	if err != nil || mainAgentID == "" {
		return []protocol.DeliveryView{}, err
	}
	return s.listForSources(ctx, ownerUserID, mainAgentID, sources)
}

// ListProject 列出项目协调者与项目线程交付过的文件，新的在前；同一路径只留最近一次。
func (s *Service) ListProject(ctx context.Context, ownerUserID string, projectID string) ([]protocol.DeliveryView, error) {
	sources, mainAgentID, err := s.projectSources(ctx, ownerUserID, projectID)
	if err != nil || mainAgentID == "" {
		return []protocol.DeliveryView{}, err
	}
	return s.listForSources(ctx, ownerUserID, mainAgentID, sources)
}

func (s *Service) listForSources(
	ctx context.Context,
	ownerUserID string,
	agentID string,
	sources map[string]protocol.ThreadView,
) ([]protocol.DeliveryView, error) {
	sessionKeys := make([]string, 0, len(sources))
	for sessionKey := range sources {
		sessionKeys = append(sessionKeys, sessionKey)
	}
	sort.Strings(sessionKeys)
	rows, err := s.repo.ListBySessions(ctx, ownerUserID, agentID, sessionKeys, listScanLimit)
	if err != nil {
		return nil, err
	}
	views := make([]protocol.DeliveryView, 0, len(rows))
	seen := make(map[string]bool, len(rows))
	for _, row := range rows {
		source, ok := sources[row.SessionKey]
		if !ok || seen[row.Path] {
			continue
		}
		seen[row.Path] = true
		views = append(views, protocol.DeliveryView{
			Path: row.Path, AgentID: row.AgentID, DeliveredAt: row.DeliveredAt,
			ThreadID: source.ThreadID, ThreadTitle: source.Title,
		})
		if len(views) == listLimit {
			break
		}
	}
	return views, nil
}

// projectSources 把项目协调者与项目线程的 session key 映射到来源；协调者自身的来源为空线程。
func (s *Service) projectSources(ctx context.Context, ownerUserID string, projectID string) (map[string]protocol.ThreadView, string, error) {
	if s.agents == nil || s.projects == nil || s.threads == nil {
		return nil, "", nil
	}
	projectView, err := s.projects.Get(ctx, projectID)
	if err != nil {
		return nil, "", err
	}
	agent, err := s.agents.GetDefaultAgent(ctx)
	if err != nil || agent == nil {
		return nil, "", err
	}
	sources := make(map[string]protocol.ThreadView)
	if projectView.CoordinatorSessionKey != "" {
		sources[projectView.CoordinatorSessionKey] = protocol.ThreadView{}
	}
	threads, err := s.threads.List(ctx, ownerUserID, protocol.ProjectThreadScope(projectView.ProjectID))
	if err != nil {
		return nil, "", err
	}
	for _, thread := range threads {
		if thread.SessionKey != "" {
			sources[thread.SessionKey] = thread
		}
	}
	return sources, agent.AgentID, nil
}

// mainSources 把主窗口与主窗口线程的 session key 映射到来源；主窗口自身的来源为空线程。
func (s *Service) mainSources(ctx context.Context, ownerUserID string) (map[string]protocol.ThreadView, string, error) {
	if s.agents == nil || s.mainWindows == nil || s.threads == nil {
		return nil, "", nil
	}
	agent, err := s.agents.GetDefaultAgent(ctx)
	if err != nil || agent == nil {
		return nil, "", err
	}
	conversation, err := s.mainWindows.EnsureDirectRoom(ctx, agent.AgentID)
	if err != nil || conversation == nil {
		return nil, "", err
	}
	sources := map[string]protocol.ThreadView{
		protocol.BuildRoomAgentSessionKey(conversation.Conversation.ID, agent.AgentID, protocol.RoomTypeDM): {},
	}
	threads, err := s.threads.List(ctx, ownerUserID, protocol.MainThreadScope())
	if err != nil {
		return nil, "", err
	}
	for _, thread := range threads {
		if thread.SessionKey != "" {
			sources[thread.SessionKey] = thread
		}
	}
	return sources, agent.AgentID, nil
}
