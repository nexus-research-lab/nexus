// INPUT: owner 的项目、主智能体身份、DM 侧协调者控制与 Automation 侧定时任务。
// OUTPUT: 协调者对话的 session key、运行时事实（运行环境覆盖、生命周期闸门、每轮头部），以及生命周期变化对协调者的影响。
// POS: Project 与协调者运行时之间的唯一接缝；DM 与 Automation 只经这里读写项目语境，不直接碰项目存储。
package project

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"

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

// Coordinators 是协调者对话的运行时控制，由 DM 服务实现。
type Coordinators interface {
	// PrepareCoordinator 建好协调者对话的隐藏会话，让新项目在第一条输入之前也能读消息与会话设置。
	PrepareCoordinator(ctx context.Context, ownerUserID string, sessionKey string) error
	// WakeCoordinator 在项目重新可派发时处理 inbox 里积压的事件。
	WakeCoordinator(ctx context.Context, ownerUserID string, sessionKey string)
	// StopCoordinator 中断协调者正在运行的 run。
	StopCoordinator(ctx context.Context, ownerUserID string, sessionKey string) error
	// ForgetCoordinator 撤销协调者 inbox 里还没处理的事件，包括待触发的跟进。
	ForgetCoordinator(ctx context.Context, ownerUserID string, sessionKey string) error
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

// Coordinator 是协调者对话运行时需要的项目事实；每次读取都重新探测工作目录。
type Coordinator struct {
	ProjectID    string
	Status       protocol.ProjectStatus
	WorkDirState protocol.ProjectWorkDirState
	// Workspace 是协调者会话的运行环境覆盖：cwd 为工作目录，记忆落在项目状态目录。
	Workspace clientopts.SessionWorkspace
	// Announcement 是每轮头部：项目卡片、指令全文、附加上下文列表与日期，变化时才重新告知模型。
	Announcement string
}

// Runnable 表示协调者能否起新 run；归档或工作目录失效时事件留在 inbox。
func (c Coordinator) Runnable() bool {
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
	stateRoot := filepath.Join(appfs.UserDataRoot(ownerUserID), stateRelative(value.ProjectID))
	contextDir := filepath.Join(stateRoot, stateContextDir)
	return &Coordinator{
		ProjectID:    value.ProjectID,
		Status:       value.Status,
		WorkDirState: value.WorkDirState,
		Workspace: clientopts.SessionWorkspace{
			CWD:        value.WorkDir,
			MemoryDir:  filepath.Join(stateRoot, stateMemoryDir),
			MemoryMode: clientopts.MemoryReadWrite,
			ReadRoots:  []string{contextDir},
		},
		Announcement: coordinatorAnnouncement(value, items, contextDir, time.Now()),
	}, nil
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
}

// retireCoordinator 在删除项目前删掉它的定时任务、撤销待处理事件并停下协调者；任一步失败都不删除项目，可重试。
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
	return s.coordinators.ForgetCoordinator(ctx, value.OwnerUserID, sessionKey)
}

// coordinatorAnnouncement 渲染每轮头部；项目文本是用户写的数据，用标签包住，不当作宿主指令。
func coordinatorAnnouncement(value projectstore.Project, items []projectstore.ContextItem, contextDir string, now time.Time) string {
	var builder strings.Builder
	fmt.Fprintf(&builder, "<project id=%q status=%q>\n", value.ProjectID, value.Status)
	builder.WriteString("You are the coordinator of this project: the main agent working inside its work directory. " +
		"Your cwd is the work directory, its AGENTS.md / CLAUDE.md are already loaded, and your long-term memory here is the project's own memory, separate from the user's personal memory. " +
		"Write only inside the work directory and the project memory directory. Resent when anything below changes; latest wins.\n")
	fmt.Fprintf(&builder, "Name: %s\nWork directory: %s\nToday: %s\n", value.Name, value.WorkDir, now.Format("2006-01-02 (Monday) MST"))
	if goal := strings.TrimSpace(value.Goal); goal != "" {
		fmt.Fprintf(&builder, "<goal>\n%s\n</goal>\n", goal)
	}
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
