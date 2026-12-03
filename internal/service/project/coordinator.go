// INPUT: owner 的项目与线程、主智能体身份、DM 侧项目对话控制与 Automation 侧定时任务。
// OUTPUT: 协调者对话的 session key、运行时事实（运行环境覆盖、生命周期闸门、每轮项目头部与线程索引），以及生命周期变化对协调者和线程的影响。
// POS: Project 与协调者运行时之间的唯一接缝；DM 与 Automation 只经这里读写项目语境，不直接碰项目存储。
package project

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/appfs"
	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/runtime/clientopts"
	projectstore "github.com/nexus-research-lab/nexus/internal/storage/project"
)

// MainAgents 解析当前 owner 的主智能体；协调者对话以它的身份运行。
type MainAgents interface {
	GetDefaultAgent(context.Context) (*protocol.Agent, error)
}

// Coordinators 是项目对话（协调者与线程）的运行时控制，由 DM 服务实现；sessionKey 指协调者或线程对话。
type Coordinators interface {
	// PrepareCoordinator 建好项目对话的隐藏会话，让新项目或新线程在第一条输入之前也能读消息与会话设置。
	PrepareCoordinator(ctx context.Context, ownerUserID string, sessionKey string) error
	// WakeCoordinator 在项目重新可派发时处理 inbox 里积压的事件。
	WakeCoordinator(ctx context.Context, ownerUserID string, sessionKey string)
	// StopCoordinator 中断项目对话正在运行的 run。
	StopCoordinator(ctx context.Context, ownerUserID string, sessionKey string) error
	// ForgetCoordinator 撤销项目对话 inbox 里还没处理的事件，包括待触发的跟进。
	ForgetCoordinator(ctx context.Context, ownerUserID string, sessionKey string) error
	// SendToThread 把协调者的任务或补充写进线程 inbox 并唤醒线程。
	SendToThread(ctx context.Context, ownerUserID string, sessionKey string, message ThreadMessage) error
	// NotifyCoordinator 把线程一轮的结果写进协调者 inbox 并唤醒协调者。
	NotifyCoordinator(ctx context.Context, ownerUserID string, sessionKey string, update ThreadUpdate) error
	// ResidentActivity 读取项目对话的运行时事实：是否在跑或有待处理输入、是否在等用户。
	ResidentActivity(ctx context.Context, ownerUserID string, sessionKey string) ResidentActivity
	// RoundUserMessages 逐字读出用户交给协调者某一轮的消息，供协调者转给线程时附上原话。
	RoundUserMessages(ctx context.Context, ownerUserID string, sessionKey string, roundID string) ([]string, error)
}

// ThreadMessage 是交给线程的一条输入；Start 表示这是开线程时的任务说明，From 非空表示来自另一条线程而不是协调者。
type ThreadMessage struct {
	ThreadID string
	Title    string
	Content  string
	Start    bool
	From     *ThreadPeer
	// UserQuotes 是宿主逐字抄来的用户原话（协调者要求附上时），线程据此把它当作用户本人的话。
	UserQuotes []string
	// DedupeKey 让同一条输入重复写入只留一条事件。
	DedupeKey string
}

// ThreadPeer 标明发消息的那条线程。
type ThreadPeer struct {
	ThreadID string
	Title    string
}

// ThreadUpdate 是线程交给协调者的输入：一轮结束时的结果（状态与线程给用户看的回复原文），
// 或 Message 为真时线程直接捎给协调者的话（用户看不到）。DedupeKey 只用于后者，结果按 round_id 去重。
type ThreadUpdate struct {
	ThreadID  string
	Title     string
	RoundID   string
	Status    protocol.ProjectThreadStatus
	Reply     string
	Message   bool
	DedupeKey string
}

// ResidentActivity 是项目对话的运行时事实，线程状态据此推导。
type ResidentActivity struct {
	Working      bool
	WaitingOnYou bool
}

// CoordinatorTasks 是写进协调者 inbox 的定时任务，由 Automation 服务实现。
type CoordinatorTasks interface {
	DisableTasksForSessions(ctx context.Context, ownerUserID string, sessionKeys []string) error
	DeleteTasksForSessions(ctx context.Context, ownerUserID string, sessionKeys []string) error
}

// SetCoordinatorRuntime 注入协调者运行时依赖；未注入时项目只是数据，不影响运行时。
func (s *Service) SetCoordinatorRuntime(agents MainAgents, coordinators Coordinators, tasks CoordinatorTasks) {
	s.mainAgents, s.coordinators, s.tasks = agents, coordinators, tasks
}

// Coordinator 是项目对话（协调者或线程）运行时需要的项目事实；每次读取都重新探测工作目录。
type Coordinator struct {
	ProjectID    string
	Status       protocol.ProjectStatus
	WorkDirState protocol.ProjectWorkDirState
	// Workspace 是协调者会话的运行环境覆盖：cwd 为工作目录，记忆落在项目状态目录。
	Workspace clientopts.SessionWorkspace
	// Announcement 是每轮头部：项目名称与状态、指令全文、附加上下文列表（协调者另有线程索引），变化时才重新告知模型。
	Announcement string
	// Thread 非空时这是项目里的一条线程，不是协调者。
	Thread *ThreadFacts
}

// ThreadFacts 是线程对话自己的事实；CoordinatorSessionKey 是它结果的去处。
type ThreadFacts struct {
	ThreadID              string
	Title                 string
	State                 protocol.ProjectThreadState
	CoordinatorSessionKey string
}

// Runnable 表示项目对话能否起新 run；归档或工作目录失效时事件留在 inbox。线程在项目暂停时也不起 run。
func (c Coordinator) Runnable() bool {
	if c.Thread != nil && c.Status != protocol.ProjectStatusActive {
		return false
	}
	return c.Status != protocol.ProjectStatusArchived && c.WorkDirState == protocol.ProjectWorkDirOK
}

// HoldsHostEvents 表示宿主事件（定时任务、跟进、恢复）暂不派发；用户消息不受影响。
func (c Coordinator) HoldsHostEvents() bool {
	return c.Status != protocol.ProjectStatusActive
}

// AcceptsInput 表示协调者对话能否接收用户输入；归档后只读。
func (c Coordinator) AcceptsInput() bool {
	return c.Status != protocol.ProjectStatusArchived
}

// CoordinatorByConversation 读取以该对话为协调者的项目；不是项目对话时返回 nil。
func (s *Service) CoordinatorByConversation(ctx context.Context, ownerUserID string, conversationID string) (*Coordinator, error) {
	value, err := s.repo.GetByConversation(ctx, ownerUserID, conversationID)
	if errors.Is(err, projectstore.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	value = s.refreshWorkDirState(ctx, value)
	items, err := s.repo.ListContextItems(ctx, ownerUserID, value.ProjectID)
	if err != nil {
		return nil, err
	}
	threads, err := s.repo.ListThreads(ctx, ownerUserID, value.ProjectID)
	if err != nil {
		return nil, err
	}
	resident := projectResident(value, items, clientopts.MemoryReadWrite)
	resident.Announcement += threadIndex(threads)
	return resident, nil
}

// projectResident 是协调者与线程共用的项目事实：cwd 为工作目录，记忆在项目状态目录，附加文件只读。
func projectResident(value projectstore.Project, items []projectstore.ContextItem, memoryMode clientopts.MemoryMode) *Coordinator {
	stateRoot := filepath.Join(appfs.UserDataRoot(value.OwnerUserID), stateRelative(value.ProjectID))
	contextDir := filepath.Join(stateRoot, stateContextDir)
	return &Coordinator{
		ProjectID:    value.ProjectID,
		Status:       value.Status,
		WorkDirState: value.WorkDirState,
		Workspace: clientopts.SessionWorkspace{
			CWD:        value.WorkDir,
			MemoryDir:  filepath.Join(stateRoot, stateMemoryDir),
			MemoryMode: memoryMode,
			ReadRoots:  []string{contextDir},
		},
		Announcement: coordinatorAnnouncement(value, items, contextDir),
	}
}

// coordinatorSessionKey 是协调者对话的 session key；主智能体不可用时为空。
func coordinatorSessionKey(mainAgentID string, value projectstore.Project) string {
	if mainAgentID == "" || value.ConversationID == "" {
		return ""
	}
	return protocol.BuildRoomAgentSessionKey(value.ConversationID, mainAgentID, protocol.RoomTypeDM)
}

// mainAgentID 解析当前 owner 的主智能体；失败只降级为没有协调者入口。
func (s *Service) mainAgentID(ctx context.Context) string {
	if s.mainAgents == nil {
		return ""
	}
	agent, err := s.mainAgents.GetDefaultAgent(ctx)
	if err != nil || agent == nil {
		logx.FromContext(ctx).Warn("解析主智能体失败，项目暂无协调者入口", "err", err)
		return ""
	}
	return agent.AgentID
}

// prepareCoordinator 建好协调者对话的会话；新建与打开详情时调用，存量项目在第一次打开时补建。
// 只记日志：会话没建好时前端读到的是可重试的失败，项目本身照常可用。
func (s *Service) prepareCoordinator(ctx context.Context, value projectstore.Project, sessionKey string) {
	if sessionKey == "" || s.coordinators == nil {
		return
	}
	if err := s.coordinators.PrepareCoordinator(ctx, value.OwnerUserID, sessionKey); err != nil {
		logx.FromContext(ctx).Warn("预建协调者会话失败", "project_id", value.ProjectID, "err", err)
	}
}

// applyLifecycle 让已提交的状态或目录变化作用到协调者：暂停与归档中断运行中的 run，
// 归档停用定时任务，恢复或换目录后处理积压事件。只记日志：项目修改已经生效。
func (s *Service) applyLifecycle(ctx context.Context, before projectstore.Project, after projectstore.Project) {
	sessionKey := coordinatorSessionKey(s.mainAgentID(ctx), after)
	if sessionKey == "" || s.coordinators == nil {
		return
	}
	logger := logx.FromContext(ctx)
	if after.Status != before.Status && after.Status != protocol.ProjectStatusActive {
		if err := s.coordinators.StopCoordinator(ctx, after.OwnerUserID, sessionKey); err != nil {
			logger.Warn("中断协调者失败", "project_id", after.ProjectID, "err", err)
		}
	}
	if after.Status == protocol.ProjectStatusArchived && before.Status != after.Status && s.tasks != nil {
		if err := s.tasks.DisableTasksForSessions(ctx, after.OwnerUserID, []string{sessionKey}); err != nil {
			logger.Warn("停用项目定时任务失败", "project_id", after.ProjectID, "err", err)
		}
	}
	if after.Status != protocol.ProjectStatusArchived && after.WorkDirState == protocol.ProjectWorkDirOK &&
		(after.Status != before.Status || after.WorkDir != before.WorkDir || after.WorkDirState != before.WorkDirState) {
		s.coordinators.WakeCoordinator(ctx, after.OwnerUserID, sessionKey)
	}
	s.applyThreadLifecycle(ctx, before, after)
}

// applyThreadLifecycle 让状态变化作用到线程：暂停与归档中断线程的 run（输入留在 inbox），
// 恢复后唤醒打开着的线程并启动排队的线程。
func (s *Service) applyThreadLifecycle(ctx context.Context, before projectstore.Project, after projectstore.Project) {
	if after.Status == before.Status && after.WorkDir == before.WorkDir && after.WorkDirState == before.WorkDirState {
		return
	}
	mainAgentID := s.mainAgentID(ctx)
	threads, err := s.repo.ListThreads(ctx, after.OwnerUserID, after.ProjectID)
	if err != nil {
		logx.FromContext(ctx).Warn("读取项目线程失败", "project_id", after.ProjectID, "err", err)
		return
	}
	resume := after.Status == protocol.ProjectStatusActive && after.WorkDirState == protocol.ProjectWorkDirOK
	for _, thread := range threads {
		sessionKey := threadSessionKey(mainAgentID, thread)
		if sessionKey == "" || thread.State != protocol.ProjectThreadOpen {
			continue
		}
		if resume {
			s.coordinators.WakeCoordinator(ctx, after.OwnerUserID, sessionKey)
			continue
		}
		if after.Status != protocol.ProjectStatusActive {
			if err := s.coordinators.StopCoordinator(ctx, after.OwnerUserID, sessionKey); err != nil {
				logx.FromContext(ctx).Warn("中断线程失败", "thread_id", thread.ThreadID, "err", err)
			}
		}
	}
	if resume {
		s.startQueuedThreads(ctx, after.OwnerUserID, after.ProjectID)
	}
	s.notifyThreads(ctx, after.OwnerUserID, after.ProjectID)
}

// retireCoordinator 在删除项目前删掉它的定时任务、撤销待处理事件并停下协调者与全部线程；任一步失败都不删除项目，可重试。
func (s *Service) retireCoordinator(ctx context.Context, value projectstore.Project) error {
	sessionKey := coordinatorSessionKey(s.mainAgentID(ctx), value)
	if sessionKey == "" {
		return nil
	}
	if s.tasks != nil {
		if err := s.tasks.DeleteTasksForSessions(ctx, value.OwnerUserID, []string{sessionKey}); err != nil {
			return fmt.Errorf("删除项目定时任务: %w", err)
		}
	}
	if s.coordinators == nil {
		return nil
	}
	if err := s.coordinators.StopCoordinator(ctx, value.OwnerUserID, sessionKey); err != nil {
		return fmt.Errorf("中断协调者: %w", err)
	}
	if err := s.coordinators.ForgetCoordinator(ctx, value.OwnerUserID, sessionKey); err != nil {
		return err
	}
	threads, err := s.repo.ListThreads(ctx, value.OwnerUserID, value.ProjectID)
	if err != nil {
		return err
	}
	mainAgentID := s.mainAgentID(ctx)
	for _, thread := range threads {
		if err := s.silenceThread(ctx, value.OwnerUserID, threadSessionKey(mainAgentID, thread)); err != nil {
			return err
		}
	}
	return nil
}

// coordinatorAnnouncement 渲染每轮头部：只放随项目设置变化的事实，角色与工作方式在系统提示词里。
// 项目文本是用户写的，用标签包住；指令的效力由系统提示词说明（常驻规则，对话里的新要求优先）。
func coordinatorAnnouncement(value projectstore.Project, items []projectstore.ContextItem, contextDir string) string {
	var builder strings.Builder
	fmt.Fprintf(&builder, "<project id=%q status=%q>\nName: %s\n", value.ProjectID, value.Status, value.Name)
	if instructions := strings.TrimSpace(value.Instructions); instructions != "" {
		fmt.Fprintf(&builder, "<project_instructions>\n%s\n</project_instructions>\n", instructions)
	}
	if len(items) > 0 {
		builder.WriteString("<context_files>\nFiles the user attached to this project. Read one when it is relevant.\n")
		for _, item := range items {
			fmt.Fprintf(&builder, "- %s: %s (%d bytes)\n", item.Label, filepath.Join(contextDir, item.BlobRef), item.Size)
		}
		builder.WriteString("</context_files>\n")
	}
	builder.WriteString("</project>")
	return builder.String()
}
