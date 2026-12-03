// INPUT: 主智能体的 WebSocket DM 会话，以及 Project 对该会话（协调者或线程）的归属与生命周期事实。
// OUTPUT: 常驻目标 residentTarget（主窗口、Project 协调者或线程）的唯一解析，协调者的生命周期闸门、运行环境覆盖、系统提示词里的项目路径、每轮项目头部，
// 以及 Project 服务对协调者的控制（预建会话、唤醒、中断、撤销待处理事件）和写进协调者 inbox 的定时任务。
// POS: 主窗口、协调者与线程共用 inbox、安全点注入、宿主事件、跟进与恢复；三者的差别只在这里判定。
package dm

import (
	"context"
	"errors"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
	messagepkg "github.com/nexus-research-lab/nexus/internal/message"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	"github.com/nexus-research-lab/nexus/internal/runtime/clientopts"
	agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
	"github.com/nexus-research-lab/nexus/internal/service/runtimehost"
	inboxstore "github.com/nexus-research-lab/nexus/internal/storage/inbox"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

var (
	// ErrProjectArchived 表示项目已归档，协调者对话只读。
	ErrProjectArchived = errors.New("项目已归档，协调者对话只读")
	// ErrProjectWorkDirMissing 表示项目工作目录不可用，协调者暂不起 run。
	ErrProjectWorkDirMissing = errors.New("项目工作目录不可用，恢复后再继续")
	// ErrProjectPaused 表示项目已暂停，线程暂不起 run，恢复后继续。
	ErrProjectPaused = errors.New("项目已暂停，恢复后线程继续")
)

// residentTarget 是一条常驻会话：主窗口（主智能体唯一的主 DM），Project 协调者（主智能体在项目语境里的 DM），
// 或项目里的线程（协调者为一件事开的独立对话）。
type residentTarget struct {
	agent      *protocol.Agent
	sessionKey string
	// project 非空时是项目对话，内容是解析时读到的项目事实；project.Thread 非空即线程。派发前会重新读取。
	project *projectsvc.Coordinator
}

// coordinatorProjects 是 Project 服务提供的项目对话事实与线程回报入口。
type coordinatorProjects interface {
	CoordinatorByConversation(ctx context.Context, ownerUserID string, conversationID string) (*projectsvc.Coordinator, error)
	ThreadByConversation(ctx context.Context, ownerUserID string, conversationID string) (*projectsvc.Coordinator, error)
	ThreadRoundFinished(ctx context.Context, ownerUserID string, conversationID string, roundID string, reply string)
	ReopenThread(ctx context.Context, ownerUserID string, conversationID string) error
	ThreadActivityChanged(ctx context.Context, ownerUserID string, conversationID string)
}

// SetCoordinatorProjects 注入 Project 协调者事实；未注入时主智能体的 DM 都是主窗口。
func (s *Service) SetCoordinatorProjects(projects coordinatorProjects) {
	s.projects = projects
}

func (t residentTarget) owner() string { return t.agent.OwnerUserID }

// inProject 表示项目对话（协调者或线程）；isCoordinator 与 isThread 区分两者。
func (t residentTarget) inProject() bool { return t.project != nil }

func (t residentTarget) isCoordinator() bool { return t.project != nil && t.project.Thread == nil }

func (t residentTarget) isThread() bool { return t.project != nil && t.project.Thread != nil }

func (t residentTarget) conversationID() string {
	return dmRoomConversationID(protocol.ParseSessionKey(t.sessionKey))
}

func (t residentTarget) location() workspacestore.InputQueueLocation {
	return workspacestore.InputQueueLocation{
		OwnerUserID:   t.agent.OwnerUserID,
		Scope:         protocol.InputQueueScopeDM,
		WorkspacePath: t.agent.WorkspacePath,
		SessionKey:    t.sessionKey,
	}
}

func isResidentSession(agent *protocol.Agent, parsed protocol.SessionKey) bool {
	return agent != nil && agent.IsMain && dmRoomConversationID(parsed) != ""
}

// residentTargetOf 在已解析出 Agent 的路径上判定常驻会话；不是返回 nil。
// 每轮只在受理时算一次，之后由 dmChatExecution 与 roundRunner 持有。
func (s *Service) residentTargetOf(ctx context.Context, agent *protocol.Agent, sessionKey string) (*residentTarget, error) {
	parsed := protocol.ParseSessionKey(sessionKey)
	if !isResidentSession(agent, parsed) {
		return nil, nil
	}
	target := &residentTarget{agent: agent, sessionKey: sessionKey}
	if s.projects == nil {
		return target, nil
	}
	conversationID := dmRoomConversationID(parsed)
	project, err := s.projects.CoordinatorByConversation(ctx, agent.OwnerUserID, conversationID)
	if err == nil && project == nil {
		project, err = s.projects.ThreadByConversation(ctx, agent.OwnerUserID, conversationID)
	}
	if err != nil {
		return nil, err
	}
	target.project = project
	return target, nil
}

// resolveResidentTarget 只在会话是常驻会话时返回 ok；其他 DM 继续走原有路径。
func (s *Service) resolveResidentTarget(ctx context.Context, sessionKey string, agentID string) (residentTarget, bool, error) {
	normalized, err := protocol.RequireStructuredSessionKey(sessionKey)
	if err != nil {
		return residentTarget{}, false, err
	}
	parsed := protocol.ParseSessionKey(normalized)
	if dmRoomConversationID(parsed) == "" {
		return residentTarget{}, false, nil
	}
	resolvedAgentID, err := s.resolveChatAgentID(ctx, parsed, agentID)
	if err != nil {
		return residentTarget{}, false, err
	}
	agent, err := s.Agents.GetAgent(ctx, resolvedAgentID)
	if err != nil {
		return residentTarget{}, false, err
	}
	if !isResidentSession(agent, parsed) {
		return residentTarget{}, false, nil
	}
	if strings.TrimSpace(agent.OwnerUserID) != authctx.OwnerUserID(ctx) {
		return residentTarget{}, false, errors.New("agent owner does not match request owner")
	}
	target, err := s.residentTargetOf(ctx, agent, normalized)
	if err != nil {
		return residentTarget{}, false, err
	}
	return *target, true, nil
}

// refreshResident 在派发前重新读取项目事实；主窗口原样返回。
func (s *Service) refreshResident(ctx context.Context, target residentTarget) (residentTarget, error) {
	if !target.inProject() {
		return target, nil
	}
	refreshed, err := s.residentTargetOf(ctx, target.agent, target.sessionKey)
	if err != nil {
		return target, err
	}
	return *refreshed, nil
}

// admitInboxEvents 去掉当前目标不能处理的事件：Echo、IM 回执只属于主窗口，协调者输入只属于线程，线程结果只属于协调者；
// 暂停或归档的项目暂不处理宿主事件，用户消息不受影响。被留下的事件仍在 inbox 等待。
func (t residentTarget) admitInboxEvents(pending []inboxstore.Event) []inboxstore.Event {
	if !t.inProject() {
		return pending
	}
	holdHost := t.project.HoldsHostEvents()
	kept := make([]inboxstore.Event, 0, len(pending))
	for _, event := range pending {
		spec := inboxKindOf(event)
		if spec.mainOnly || (spec.threadOnly && !t.isThread()) || (spec.coordinatorOnly && !t.isCoordinator()) ||
			(holdHost && spec.host) {
			continue
		}
		kept = append(kept, event)
	}
	return kept
}

// sessionWorkspace 是项目对话 run 的运行环境覆盖；项目归档、线程所在项目暂停或目录失效时拒绝起 run。主窗口返回 nil。
func (t *residentTarget) sessionWorkspace() (*clientopts.SessionWorkspace, error) {
	if t == nil || !t.inProject() {
		return nil, nil
	}
	switch {
	case t.project.Status == protocol.ProjectStatusArchived:
		return nil, ErrProjectArchived
	case t.project.WorkDirState != protocol.ProjectWorkDirOK:
		return nil, ErrProjectWorkDirMissing
	case !t.project.Runnable():
		return nil, ErrProjectPaused
	}
	workspace := t.project.Workspace
	return &workspace, nil
}

// coordinatorPrompt 是项目对话系统提示词里的项目路径与角色；主窗口返回 nil，沿用主窗口语境。
func (t *residentTarget) coordinatorPrompt() *agentsvc.ProjectCoordinatorPrompt {
	if t == nil || !t.inProject() {
		return nil
	}
	return &agentsvc.ProjectCoordinatorPrompt{
		WorkDir:   t.project.Workspace.CWD,
		MemoryDir: t.project.Workspace.MemoryDir,
		Thread:    t.isThread(),
	}
}

// ensureCoordinatorSession 让项目对话（协调者与线程）只经 Project 入口出现，不进主智能体的会话目录。
func (s *Service) ensureCoordinatorSession(target *residentTarget, session protocol.Session) (protocol.Session, error) {
	if target == nil || !target.inProject() {
		return session, nil
	}
	purpose := protocol.SessionPurposeProjectCoordinator
	if target.isThread() {
		purpose = protocol.SessionPurposeProjectThread
	}
	if protocol.SessionPurpose(session) == purpose {
		return session, nil
	}
	if session.Options == nil {
		session.Options = map[string]any{}
	}
	session.Options[protocol.OptionSessionHiddenFromDirectory] = true
	session.Options[protocol.OptionSessionPurpose] = purpose
	updated, err := s.Files.ForOwner(target.owner()).UpsertSession(target.agent.WorkspacePath, session)
	if err != nil || updated == nil {
		return session, err
	}
	return *updated, nil
}

// projectContextualInputs 把项目头部作为宿主事实告知协调者与线程：内容变化才重发，compact 或新 SDK 会话后重新告知。
func (r *roundRunner) projectContextualInputs() []runtimectx.ContextualInputBlock {
	if r == nil || r.inbox == nil || !r.inbox.inProject() {
		return nil
	}
	content := r.inbox.project.Announcement
	generation := textutil.PointerValue(r.session.SessionID)
	if !r.service.Announcements.Changed(r.sessionKey, generation, runtimectx.ContextualInputNameProject, content) {
		return nil
	}
	return []runtimectx.ContextualInputBlock{runtimectx.NewContextualInputBlock(
		runtimectx.ContextualInputNameProject,
		content,
		runtimectx.ContextualInputPriorityTransport,
		nil,
	)}
}

// coordinatorTarget 解析 Project 服务指向的项目对话（协调者或线程）；不是项目对话时返回 ok=false。
func (s *Service) coordinatorTarget(ctx context.Context, ownerUserID string, sessionKey string) (residentTarget, bool, error) {
	if s.inbox == nil {
		return residentTarget{}, false, nil
	}
	ctx = runtimehost.ContextWithExactOwner(ctx, ownerUserID)
	target, ok, err := s.resolveResidentTarget(ctx, sessionKey, "")
	if err != nil || !ok || !target.inProject() {
		return residentTarget{}, false, err
	}
	return target, true, nil
}

// PrepareCoordinator 建好协调者对话的隐藏会话：项目一出现，前端就能读消息、会话设置与本机文件夹，
// 不必等第一条输入才由 run 建会话。已建好时只做一次文件读取。
func (s *Service) PrepareCoordinator(ctx context.Context, ownerUserID string, sessionKey string) error {
	ctx = runtimehost.ContextWithExactOwner(ctx, ownerUserID)
	target, ok, err := s.resolveResidentTarget(ctx, sessionKey, "")
	if err != nil || !ok || !target.inProject() {
		return err
	}
	parsed := protocol.ParseSessionKey(target.sessionKey)
	sessionItem, err := s.ensureSession(ctx, target.agent, parsed, target.sessionKey)
	if err != nil {
		return err
	}
	_, err = s.ensureCoordinatorSession(&target, sessionItem)
	return err
}

// WakeCoordinator 在项目恢复、换目录或目录恢复后处理协调者 inbox 里积压的事件。
func (s *Service) WakeCoordinator(ctx context.Context, ownerUserID string, sessionKey string) {
	target, ok, err := s.coordinatorTarget(ctx, ownerUserID, sessionKey)
	if err != nil {
		s.LoggerFor(ctx).Warn("唤醒协调者失败", "session_key", sessionKey, "err", err)
	}
	if ok {
		s.wakeMainInbox(target)
	}
}

// StopCoordinator 中断协调者正在运行的 run；没有运行中的 run 时什么都不做。
func (s *Service) StopCoordinator(ctx context.Context, ownerUserID string, sessionKey string) error {
	ctx = runtimehost.ContextWithExactOwner(ctx, ownerUserID)
	if len(s.Runtime.GetRunningRoundIDs(sessionKey)) == 0 {
		return nil
	}
	return s.interruptSession(ctx, sessionKey, messagepkg.InterruptHostControlWithoutMessage)
}

// ForgetCoordinator 撤销协调者 inbox 里所有还没处理的事件（含待触发的跟进），供删除项目时调用。
func (s *Service) ForgetCoordinator(ctx context.Context, ownerUserID string, sessionKey string) error {
	if s.inbox == nil {
		return nil
	}
	ctx = runtimehost.ContextWithExactOwner(ctx, ownerUserID)
	for kind := range inboxKinds {
		if _, err := s.inbox.CancelKind(ctx, sessionKey, kind); err != nil {
			return err
		}
	}
	s.notifyMainInboxTimer()
	return nil
}
