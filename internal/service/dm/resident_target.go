// INPUT: 主智能体的 WebSocket DM 会话，Project 对协调者与项目线程的归属与生命周期事实，以及线程服务对常驻线程的事实。
// OUTPUT: 常驻目标 residentTarget（主窗口、Project 协调者，或两者开的线程）的唯一解析，项目对话的生命周期闸门、运行环境覆盖、
// 系统提示词里的对话语境、每轮项目头部与协调者的线程索引，以及 Project / 线程服务对常驻会话的控制（预建会话、唤醒、中断、撤销待处理事件）。
// POS: 主窗口、协调者与线程共用 inbox、安全点注入、宿主事件、跟进与恢复；它们的差别只在这里判定。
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
	threadsvc "github.com/nexus-research-lab/nexus/internal/service/thread"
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

// residentTarget 是一条常驻会话：主窗口（主智能体唯一的主 DM），Project 协调者（主智能体在项目对话里的 DM），
// 或两者为一件事开的线程（主窗口线程在主智能体 workspace 里运行，项目线程在项目工作目录里运行）。
type residentTarget struct {
	agent      *protocol.Agent
	sessionKey string
	// project 非空时对话在项目语境里（项目协调者或项目线程），内容是解析时读到的项目事实。派发前会重新读取。
	project *projectsvc.Coordinator
	// thread 非空时这是一条线程，内容是解析时读到的线程事实。
	thread *threadsvc.Facts
}

// residentProjects 是 Project 服务提供的项目对话事实。
type residentProjects interface {
	CoordinatorByConversation(ctx context.Context, ownerUserID string, conversationID string) (*projectsvc.Coordinator, error)
	ProjectResident(ctx context.Context, ownerUserID string, projectID string) (*projectsvc.Coordinator, error)
}

// residentThreads 是线程服务提供的线程事实、协调者头部的线程索引与线程回报入口。
type residentThreads interface {
	ByConversation(ctx context.Context, ownerUserID string, conversationID string) (*threadsvc.Facts, error)
	Index(ctx context.Context, ownerUserID string, scope protocol.ThreadScope) string
	RoundFinished(ctx context.Context, ownerUserID string, conversationID string, roundID string, reply string)
	Reopen(ctx context.Context, ownerUserID string, conversationID string) error
	ActivityChanged(ctx context.Context, ownerUserID string, conversationID string)
}

// SetResidentScopes 注入项目与线程事实；未注入时主智能体的 DM 都是主窗口。
func (s *Service) SetResidentScopes(projects residentProjects, threads residentThreads) {
	s.projects, s.threads = projects, threads
}

func (t residentTarget) owner() string { return t.agent.OwnerUserID }

// inProject 表示项目对话（协调者或项目线程）。
func (t residentTarget) inProject() bool { return t.project != nil }

// isThread 表示一条线程（主窗口或项目开的）。
func (t residentTarget) isThread() bool { return t.thread != nil }

// isCoordinator 表示能开线程、收线程回报的协调者：主窗口或项目协调者。
func (t residentTarget) isCoordinator() bool { return t.thread == nil }

// isMainWindow 表示主智能体唯一的主窗口。
func (t residentTarget) isMainWindow() bool { return t.project == nil && t.thread == nil }

// isProjectCoordinator 表示项目协调者。
func (t residentTarget) isProjectCoordinator() bool { return t.project != nil && t.thread == nil }

// threadScope 是协调者开的线程所属的作用域；线程返回自己所在的作用域。
func (t residentTarget) threadScope() protocol.ThreadScope {
	switch {
	case t.thread != nil:
		return t.thread.Scope
	case t.project != nil:
		return protocol.ProjectThreadScope(t.project.ProjectID)
	default:
		return protocol.MainThreadScope()
	}
}

// runnable 表示常驻会话能否起新 run：项目归档或目录失效时不起，项目线程在项目暂停时也不起；主窗口与主窗口线程总能起。
func (t residentTarget) runnable() bool {
	switch {
	case t.project == nil:
		return true
	case t.isThread():
		return t.project.ThreadsRunnable()
	default:
		return t.project.Runnable()
	}
}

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
	conversationID := dmRoomConversationID(parsed)
	if s.threads != nil {
		thread, err := s.threads.ByConversation(ctx, agent.OwnerUserID, conversationID)
		if err != nil {
			return nil, err
		}
		target.thread = thread
	}
	if s.projects == nil {
		return target, nil
	}
	var err error
	switch {
	case target.thread == nil:
		target.project, err = s.projects.CoordinatorByConversation(ctx, agent.OwnerUserID, conversationID)
	case target.thread.Scope.Kind == protocol.ThreadScopeProject:
		target.project, err = s.projects.ProjectResident(ctx, agent.OwnerUserID, target.thread.Scope.ProjectID)
	}
	if err != nil {
		return nil, err
	}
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

// refreshResident 在派发前重新读取项目与线程事实；主窗口原样返回。
func (s *Service) refreshResident(ctx context.Context, target residentTarget) (residentTarget, error) {
	if target.isMainWindow() {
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
	holdHost := t.inProject() && t.project.HoldsHostEvents()
	kept := make([]inboxstore.Event, 0, len(pending))
	for _, event := range pending {
		spec := inboxKindOf(event)
		if (spec.mainOnly && !t.isMainWindow()) || (spec.threadOnly && !t.isThread()) ||
			(spec.coordinatorOnly && !t.isCoordinator()) || (holdHost && spec.host) {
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
	case !t.runnable():
		return nil, ErrProjectPaused
	}
	workspace := t.project.Workspace
	return &workspace, nil
}

// coordinatorPermissionMode 读取线程所属协调者（主窗口或项目协调者）会话的权限模式；
// 线程自身未显式覆盖时沿用父会话档位，避免主窗口免打扰但后台任务反复弹窗。
func (s *Service) coordinatorPermissionMode(ctx context.Context, target *residentTarget) string {
	if s == nil || s.Files == nil || target == nil || !target.isThread() || target.agent == nil {
		return ""
	}
	conversationID := ""
	switch {
	case target.inProject():
		conversationID = strings.TrimSpace(target.project.ConversationID)
	case s.mainWindowRooms != nil:
		conversation, err := s.mainWindowRooms.EnsureDirectRoom(ctx, target.agent.AgentID)
		if err != nil || conversation == nil {
			return ""
		}
		conversationID = strings.TrimSpace(conversation.Conversation.ID)
	}
	if conversationID == "" {
		return ""
	}
	coordinatorKey := protocol.BuildRoomAgentSessionKey(conversationID, target.agent.AgentID, protocol.RoomTypeDM)
	parent, _, err := s.Files.ForOwner(target.owner()).FindSession([]string{target.agent.WorkspacePath}, coordinatorKey)
	if err != nil || parent == nil {
		return ""
	}
	return protocol.SessionRuntimeSettingsFromOptions(parent.Options).PermissionMode
}

// residentPrompt 是常驻会话系统提示词里的对话语境；主窗口返回 nil，沿用主窗口语境。
func (t *residentTarget) residentPrompt() *agentsvc.ResidentPrompt {
	switch {
	case t == nil || t.isMainWindow():
		return nil
	case !t.inProject():
		return &agentsvc.ResidentPrompt{Kind: agentsvc.ResidentMainThread}
	case t.isThread():
		return &agentsvc.ResidentPrompt{Kind: agentsvc.ResidentProjectThread, WorkDir: t.project.Workspace.CWD, MemoryDir: t.project.Workspace.MemoryDir}
	default:
		return &agentsvc.ResidentPrompt{Kind: agentsvc.ResidentProjectCoordinator, WorkDir: t.project.Workspace.CWD, MemoryDir: t.project.Workspace.MemoryDir}
	}
}

// basePrompt 是前厅（主窗口与项目协调者）替换 runtime 内置编码型底座的提示词；后台线程为空，沿用内置底座。
func (t *residentTarget) basePrompt() string {
	if t == nil || !t.isCoordinator() {
		return ""
	}
	return agentsvc.MainWindowBasePrompt()
}

// defaultEffort 是前厅（主窗口与项目协调者）的默认思考强度：未显式设置时用 low 缩短思考耗时；
// 后台线程为空，沿用模型默认深度思考。
func (t *residentTarget) defaultEffort() string {
	if t == nil || !t.isCoordinator() {
		return ""
	}
	return "low"
}

// deniedTools 是前厅（主窗口与项目协调者）收窄掉的工具：写文件、子智能体与浏览器操作只在后台线程里用，
// 前厅只留查、搜、小改与开线程；快速查网页用 WebSearch / WebFetch。
func (t *residentTarget) deniedTools() []string {
	if t == nil || !t.isCoordinator() {
		return nil
	}
	return []string{"Write", "Agent", "mcp__nexus__browser"}
}

// residentSessionPurpose 是常驻会话的隐藏用途：项目对话只经 Project 入口出现，主窗口线程只经任务面板出现；主窗口为空。
func (t *residentTarget) residentSessionPurpose() string {
	switch {
	case t == nil || t.isMainWindow():
		return ""
	case t.isThread() && !t.inProject():
		return protocol.SessionPurposeMainThread
	case t.isThread():
		return protocol.SessionPurposeProjectThread
	default:
		return protocol.SessionPurposeProjectCoordinator
	}
}

// ensureCoordinatorSession 让项目对话与线程只经各自入口出现，不进主智能体的会话目录。
func (s *Service) ensureCoordinatorSession(target *residentTarget, session protocol.Session) (protocol.Session, error) {
	purpose := target.residentSessionPurpose()
	if purpose == "" || protocol.SessionPurpose(session) == purpose {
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

// residentContextualInputs 把常驻会话的易变事实告知模型：项目对话的项目头部，协调者打开与排队中的线程索引。
// 内容变化才重发，compact 或新 SDK 会话后重新告知。
func (r *roundRunner) residentContextualInputs() []runtimectx.ContextualInputBlock {
	if r == nil || r.inbox == nil {
		return nil
	}
	blocks := make([]runtimectx.ContextualInputBlock, 0, 2)
	if r.inbox.inProject() {
		blocks = r.appendAnnouncement(blocks, runtimectx.ContextualInputNameProject, r.inbox.project.Announcement)
	}
	if r.inbox.isCoordinator() && r.service.threads != nil {
		index := r.service.threads.Index(runtimehost.ContextWithExactOwner(context.Background(), r.ownerUserID), r.ownerUserID, r.inbox.threadScope())
		blocks = r.appendAnnouncement(blocks, runtimectx.ContextualInputNameThreads, index)
	}
	return blocks
}

func (r *roundRunner) appendAnnouncement(blocks []runtimectx.ContextualInputBlock, name string, content string) []runtimectx.ContextualInputBlock {
	generation := textutil.PointerValue(r.session.SessionID)
	if !r.service.Announcements.Changed(r.sessionKey, generation, name, content) {
		return blocks
	}
	return append(blocks, runtimectx.NewContextualInputBlock(name, content, runtimectx.ContextualInputPriorityTransport, nil))
}

// residentControlTarget 解析 Project 或线程服务指向的常驻会话；不是常驻会话时返回 ok=false。
func (s *Service) residentControlTarget(ctx context.Context, ownerUserID string, sessionKey string) (residentTarget, bool, error) {
	if s.inbox == nil {
		return residentTarget{}, false, nil
	}
	ctx = runtimehost.ContextWithExactOwner(ctx, ownerUserID)
	return s.resolveResidentTarget(ctx, sessionKey, "")
}

// PrepareResident 建好项目对话或线程的隐藏会话：一出现，前端就能读消息、会话设置与本机文件夹，
// 不必等第一条输入才由 run 建会话。已建好时只做一次文件读取；主窗口不经这里。
func (s *Service) PrepareResident(ctx context.Context, ownerUserID string, sessionKey string) error {
	ctx = runtimehost.ContextWithExactOwner(ctx, ownerUserID)
	target, ok, err := s.resolveResidentTarget(ctx, sessionKey, "")
	if err != nil || !ok || target.isMainWindow() {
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

// WakeResident 在项目恢复、换目录或目录恢复后处理常驻会话 inbox 里积压的事件。
func (s *Service) WakeResident(ctx context.Context, ownerUserID string, sessionKey string) {
	target, ok, err := s.residentControlTarget(ctx, ownerUserID, sessionKey)
	if err != nil {
		s.LoggerFor(ctx).Warn("唤醒常驻会话失败", "session_key", sessionKey, "err", err)
	}
	if ok {
		s.wakeMainInbox(target)
	}
}

// StopResident 中断常驻会话正在运行的 run；没有运行中的 run 时什么都不做。
func (s *Service) StopResident(ctx context.Context, ownerUserID string, sessionKey string) error {
	ctx = runtimehost.ContextWithExactOwner(ctx, ownerUserID)
	if len(s.Runtime.GetRunningRoundIDs(sessionKey)) == 0 {
		return nil
	}
	return s.interruptSession(ctx, sessionKey, messagepkg.InterruptHostControlWithoutMessage)
}

// ForgetResident 撤销常驻会话 inbox 里所有还没处理的事件（含待触发的跟进），供删除项目或停止线程时调用。
func (s *Service) ForgetResident(ctx context.Context, ownerUserID string, sessionKey string) error {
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
