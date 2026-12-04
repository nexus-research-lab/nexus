// INPUT: owner 的项目、主智能体身份、DM 侧协调者控制、Automation 侧定时任务与线程服务。
// OUTPUT: 协调者对话的 session key、项目对话的运行时事实（运行环境覆盖、生命周期闸门、每轮项目头部）、项目作为线程宿主的事实，
// 以及生命周期变化对协调者和线程的影响。
// POS: Project 与常驻运行时之间的唯一接缝；DM、Automation 与线程服务只经这里读项目语境，不直接碰项目存储。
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
	threadsvc "github.com/nexus-research-lab/nexus/internal/service/thread"
	projectstore "github.com/nexus-research-lab/nexus/internal/storage/project"
)

// MainAgents 解析当前 owner 的主智能体；协调者对话以它的身份运行。
type MainAgents interface {
	GetDefaultAgent(context.Context) (*protocol.Agent, error)
}

// Coordinators 是项目协调者对话的运行时控制，由 DM 服务实现；线程的运行时控制在 service/thread。
type Coordinators interface {
	// PrepareResident 建好协调者对话的隐藏会话，让新项目在第一条输入之前也能读消息与会话设置。
	PrepareResident(ctx context.Context, ownerUserID string, sessionKey string) error
	// WakeResident 在项目重新可派发时处理 inbox 里积压的事件。
	WakeResident(ctx context.Context, ownerUserID string, sessionKey string)
	// StopResident 中断协调者正在运行的 run。
	StopResident(ctx context.Context, ownerUserID string, sessionKey string) error
	// ForgetResident 撤销协调者 inbox 里还没处理的事件，包括待触发的跟进。
	ForgetResident(ctx context.Context, ownerUserID string, sessionKey string) error
}

// Threads 是项目生命周期对线程的影响，由线程服务实现。
type Threads interface {
	// ProjectLifecycleChanged 在项目恢复时唤醒线程并补位排队的线程，暂停或归档时中断线程。
	ProjectLifecycleChanged(ctx context.Context, ownerUserID string, projectID string, resume bool, paused bool)
	// RetireProject 在删除项目前停下全部线程并撤销待处理输入。
	RetireProject(ctx context.Context, ownerUserID string, projectID string) error
}

// CoordinatorTasks 是写进协调者 inbox 的定时任务，由 Automation 服务实现。
type CoordinatorTasks interface {
	DisableTasksForSessions(ctx context.Context, ownerUserID string, sessionKeys []string) error
	DeleteTasksForSessions(ctx context.Context, ownerUserID string, sessionKeys []string) error
}

// SetCoordinatorRuntime 注入协调者运行时依赖；未注入时项目只是数据，不影响运行时。
func (s *Service) SetCoordinatorRuntime(agents MainAgents, coordinators Coordinators, tasks CoordinatorTasks, threads Threads) {
	s.mainAgents, s.coordinators, s.tasks, s.threads = agents, coordinators, tasks, threads
}

// Coordinator 是项目对话（协调者或项目线程）运行时需要的项目事实；每次读取都重新探测工作目录。
type Coordinator struct {
	ProjectID      string
	ConversationID string
	Status         protocol.ProjectStatus
	WorkDirState   protocol.ProjectWorkDirState
	// Workspace 是协调者会话的运行环境覆盖：cwd 为工作目录，记忆落在项目状态目录。
	Workspace clientopts.SessionWorkspace
	// Announcement 是每轮头部：项目名称与状态、指令全文、附加上下文列表，变化时才重新告知模型。
	Announcement string
}

// Runnable 表示协调者能否起新 run；归档或工作目录失效时事件留在 inbox。
func (c Coordinator) Runnable() bool {
	return c.Status != protocol.ProjectStatusArchived && c.WorkDirState == protocol.ProjectWorkDirOK
}

// ThreadsRunnable 表示项目线程能否起新 run：在协调者的条件之外，项目暂停时线程也不起 run。
func (c Coordinator) ThreadsRunnable() bool {
	return c.Status == protocol.ProjectStatusActive && c.Runnable()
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
	return s.resident(ctx, s.refreshWorkDirState(ctx, value))
}

// ProjectResident 读取项目线程运行所需的项目事实：与协调者相同的工作目录、可写的项目记忆与每轮项目头部。
func (s *Service) ProjectResident(ctx context.Context, ownerUserID string, projectID string) (*Coordinator, error) {
	value, err := s.repo.Get(ctx, ownerUserID, projectID)
	if err != nil {
		return nil, err
	}
	return s.resident(ctx, s.refreshWorkDirState(ctx, value))
}

// ThreadHost 读取项目作为线程宿主的事实：协调者对话、是否运行中、并发上限。
func (s *Service) ThreadHost(ctx context.Context, ownerUserID string, projectID string) (threadsvc.ProjectHost, bool, error) {
	value, err := s.repo.Get(ctx, ownerUserID, projectID)
	if errors.Is(err, projectstore.ErrNotFound) {
		return threadsvc.ProjectHost{}, false, nil
	}
	if err != nil {
		return threadsvc.ProjectHost{}, false, err
	}
	return threadsvc.ProjectHost{
		ConversationID: value.ConversationID,
		Active:         value.Status == protocol.ProjectStatusActive,
		Concurrency:    value.Settings.ThreadMaxConcurrency,
	}, true, nil
}

// CoordinatorProjectID 返回以该对话为协调者的项目；不是协调者对话时为空。
func (s *Service) CoordinatorProjectID(ctx context.Context, ownerUserID string, conversationID string) (string, error) {
	value, err := s.repo.GetByConversation(ctx, ownerUserID, conversationID)
	if errors.Is(err, projectstore.ErrNotFound) {
		return "", nil
	}
	return value.ProjectID, err
}

func (s *Service) resident(ctx context.Context, value projectstore.Project) (*Coordinator, error) {
	items, err := s.repo.ListContextItems(ctx, value.OwnerUserID, value.ProjectID)
	if err != nil {
		return nil, err
	}
	return projectResident(value, items, clientopts.MemoryReadWrite), nil
}

// projectResident 是协调者与线程共用的项目事实：cwd 为工作目录，记忆在项目状态目录，附加文件只读。
func projectResident(value projectstore.Project, items []projectstore.ContextItem, memoryMode clientopts.MemoryMode) *Coordinator {
	stateRoot := filepath.Join(appfs.UserDataRoot(value.OwnerUserID), stateRelative(value.ProjectID))
	contextDir := filepath.Join(stateRoot, stateContextDir)
	return &Coordinator{
		ProjectID:      value.ProjectID,
		ConversationID: value.ConversationID,
		Status:         value.Status,
		WorkDirState:   value.WorkDirState,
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
	if err := s.coordinators.PrepareResident(ctx, value.OwnerUserID, sessionKey); err != nil {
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
		if err := s.coordinators.StopResident(ctx, after.OwnerUserID, sessionKey); err != nil {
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
		s.coordinators.WakeResident(ctx, after.OwnerUserID, sessionKey)
	}
	s.applyThreadLifecycle(ctx, before, after)
}

// applyThreadLifecycle 让状态或目录变化作用到线程：暂停与归档中断线程的 run（输入留在 inbox），
// 恢复后唤醒打开着的线程并启动排队的线程。
func (s *Service) applyThreadLifecycle(ctx context.Context, before projectstore.Project, after projectstore.Project) {
	if s.threads == nil ||
		(after.Status == before.Status && after.WorkDir == before.WorkDir && after.WorkDirState == before.WorkDirState) {
		return
	}
	resume := after.Status == protocol.ProjectStatusActive && after.WorkDirState == protocol.ProjectWorkDirOK
	s.threads.ProjectLifecycleChanged(ctx, after.OwnerUserID, after.ProjectID, resume, after.Status != protocol.ProjectStatusActive)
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
	if err := s.coordinators.StopResident(ctx, value.OwnerUserID, sessionKey); err != nil {
		return fmt.Errorf("中断协调者: %w", err)
	}
	if err := s.coordinators.ForgetResident(ctx, value.OwnerUserID, sessionKey); err != nil {
		return err
	}
	if s.threads == nil {
		return nil
	}
	return s.threads.RetireProject(ctx, value.OwnerUserID, value.ProjectID)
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
