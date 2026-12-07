// INPUT: Agent owner/provider/background model、workspace settings、runtime admission、共享 Manager 与项目/线程/会话目录。
// OUTPUT: 宿主预检后的跳过结果，或经 Manager 进程/策略回执、scratch 交接和统一退出管理的一次性 nxs AutoDream 结果；
// 主智能体与项目整理都只读宿主准备的隔离输入目录。
// POS: Nexus 托管 AutoDream 的 runtime 启动与生命周期边界。
package memorymaintenance

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	"github.com/nexus-research-lab/nexus/internal/runtime/clientopts"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
	runtimeselectionsvc "github.com/nexus-research-lab/nexus/internal/service/runtimeselection"
	sessionsvc "github.com/nexus-research-lab/nexus/internal/service/session"
	workspacepkg "github.com/nexus-research-lab/nexus/internal/service/workspace"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

type runtimeDreamRunner struct {
	runtime     *runtimectx.Manager
	config      config.Config
	preferences preferencesService
	providers   clientopts.RuntimeConfigResolver
	selector    *runtimeselectionsvc.Service
	admission   clientopts.AgentRuntimeAdmissionResolver
	projects    projectCatalog
	threads     projectThreadCatalog
	sessions    sessionReader
}

// NewCoordinator 构建 Nexus 托管 AutoDream 协调器。
func NewCoordinator(
	cfg config.Config,
	agents agentCatalog,
	providers clientopts.RuntimeConfigResolver,
	preferences preferencesService,
	admission clientopts.AgentRuntimeAdmissionResolver,
	runtime *runtimectx.Manager,
) *Coordinator {
	runner := &runtimeDreamRunner{
		runtime:     runtime,
		config:      cfg,
		preferences: preferences,
		providers:   providers,
		selector:    runtimeselectionsvc.NewService(preferences),
		admission:   admission,
	}
	return newCoordinator(cfg.MemoryMaintenance, agents, preferences, runner)
}

func (r *runtimeDreamRunner) tryAutoDream(ctx context.Context, agentValue protocol.Agent, gate dreamGate) (result agentclient.AutoDreamResult, err error) {
	ownerContext := contextForAgentOwner(ctx, agentValue)
	selection, err := r.selector.Resolve(ownerContext, runtimeselectionsvc.Request{
		Agent:        &agentValue,
		OwnerUserIDs: []string{agentValue.OwnerUserID},
	})
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	if selection.AutoDreamDisabled {
		return agentclient.AutoDreamResult{
			Status: agentclient.AutoDreamStatusSkipped,
			Reason: "gate_closed",
		}, nil
	}
	// 主智能体的 transcript 目录里也有项目协调者与项目线程的会话：个人整理只读宿主准备的隔离输入。
	maintenanceDir := ""
	if agentValue.IsMain && r.projects != nil {
		inputs, stageErr := r.stageMainAgentDreamInputs(ownerContext, agentValue)
		if stageErr != nil {
			return agentclient.AutoDreamResult{}, stageErr
		}
		if skipped, ok := precheckDream(time.Now(), inputs.ConsolidatedAt, inputs.Pending, gate); ok {
			return skipped, nil
		}
		maintenanceDir = inputs.Dir
	}
	if err := workspacepkg.EnsureUserSkillLibrary(r.config, agentValue.OwnerUserID); err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	runtimeSkillNames, err := workspacepkg.RuntimeSkillNamesForAgent(r.config, agentValue)
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	runtimeDisabledSkillNames, err := workspacepkg.RuntimeDisabledSkillNamesForAgent(
		r.config,
		agentValue,
	)
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	admission, err := clientopts.BeginAgentRuntimeAdmission(
		ownerContext,
		r.admission,
	)
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	defer admission.Release()
	ownerContext = admission.Context()
	provider, model, available, err := r.backgroundSelection(ownerContext, agentValue.OwnerUserID, selection)
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	if !available {
		return agentclient.AutoDreamResult{
			Status: agentclient.AutoDreamStatusSkipped,
			Reason: autoDreamProviderUnavailableReason,
		}, nil
	}
	options, runtimeConfig, err := clientopts.BuildAgentClientOptionsWithConfig(ownerContext, r.providers, clientopts.AgentClientOptionsInput{
		AppMode:                  r.config.AppMode,
		DesktopSandboxEnabled:    r.config.DesktopSandboxEnabled && selection.DesktopSandboxEnabled,
		WorkspacePath:            agentValue.WorkspacePath,
		OwnerUserID:              agentValue.OwnerUserID,
		IsMainAgent:              agentValue.IsMain,
		RuntimeKind:              "nxs",
		Provider:                 provider,
		Model:                    model,
		BackgroundProvider:       provider,
		BackgroundModel:          model,
		PermissionMode:           sdkpermission.ModeAuto,
		SkillIDs:                 runtimeSkillNames,
		DisabledSkillIDs:         runtimeDisabledSkillNames,
		SkillDirectories:         workspacepkg.SkillLibraryRoots(r.config, agentValue.OwnerUserID),
		SettingSources:           ensureProjectSettingsSource(agentValue.Options.SettingSources),
		AutoDreamDisabled:        selection.AutoDreamDisabled,
		ToolSearchEnabled:        selection.ToolSearchEnabled,
		WebSearch:                selection.WebSearch,
		RuntimeIsolationMode:     r.config.RuntimeIsolationMode,
		RuntimeLauncherPath:      r.config.RuntimeLauncherPath,
		MaintenanceTranscriptDir: maintenanceDir,
	})
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	ownerUserID := strings.TrimSpace(agentValue.OwnerUserID)
	if ownerUserID == "" {
		ownerUserID = authctx.OwnerUserID(ownerContext)
	}
	resolvedProvider := provider
	if runtimeConfig != nil && strings.TrimSpace(runtimeConfig.Provider) != "" {
		resolvedProvider = runtimeConfig.Provider
	}
	runContext := runtimectx.WithRuntimeOwner(ownerContext, ownerUserID)
	runContext = runtimectx.WithRuntimeProvider(runContext, resolvedProvider)
	return runManagedDream(r.runtime.TryAutoDream(runContext, "memory-maintenance:"+strings.TrimSpace(agentValue.AgentID), options))
}

func (r *runtimeDreamRunner) tryProjectAutoDream(
	ctx context.Context,
	projectValue projectsvc.MaintenanceProject,
	mainAgent protocol.Agent,
	minHours float64,
) (agentclient.AutoDreamResult, error) {
	if projectValue.Status != protocol.ProjectStatusActive {
		return agentclient.AutoDreamResult{
			Status: agentclient.AutoDreamStatusSkipped,
			Reason: "project_not_active",
		}, nil
	}
	if r.projects == nil {
		return agentclient.AutoDreamResult{
			Status: agentclient.AutoDreamStatusSkipped,
			Reason: "project_catalog_unavailable",
		}, nil
	}
	ownerContext := contextForOwner(ctx, projectValue.OwnerUserID)
	selection, err := r.selector.Resolve(ownerContext, runtimeselectionsvc.Request{
		Agent:        &mainAgent,
		OwnerUserIDs: []string{projectValue.OwnerUserID},
	})
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	if selection.AutoDreamDisabled {
		return agentclient.AutoDreamResult{
			Status: agentclient.AutoDreamStatusSkipped,
			Reason: "gate_closed",
		}, nil
	}

	coordinatorSessionIDs, err := r.coordinatorTranscriptSessionIDs(ownerContext, projectValue, mainAgent)
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	threadSummaries, err := r.projectThreadDreamSummaries(ownerContext, projectValue)
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	inputs, err := r.projects.PrepareDreamSessionsDir(
		ownerContext,
		projectValue.OwnerUserID,
		projectValue.ProjectID,
		mainAgent.WorkspacePath,
		coordinatorSessionIDs,
		threadSummaries,
	)
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	// 宿主已掌握全部输入：未到间隔或没有新输入时不启动 runtime，nxs 仍会在运行时再判断一次。
	if minHours <= 0 {
		minHours = defaultProjectDreamMinHours
	}
	gate := dreamGate{minHours: minHours, minSessions: projectDreamMinSessions}
	if skipped, ok := precheckDream(time.Now(), inputs.ConsolidatedAt, inputs.Pending, gate); ok {
		return skipped, nil
	}

	admission, err := clientopts.BeginAgentRuntimeAdmission(ownerContext, r.admission)
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	defer admission.Release()
	ownerContext = admission.Context()

	provider, model, available, err := r.backgroundSelection(ownerContext, projectValue.OwnerUserID, selection)
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	if !available {
		return agentclient.AutoDreamResult{
			Status: agentclient.AutoDreamStatusSkipped,
			Reason: autoDreamProviderUnavailableReason,
		}, nil
	}

	options, runtimeConfig, err := r.buildProjectDreamOptions(
		ownerContext,
		projectValue,
		mainAgent,
		selection,
		provider,
		model,
		inputs.Dir,
		gate,
	)
	if err != nil {
		return agentclient.AutoDreamResult{}, err
	}
	resolvedProvider := provider
	if runtimeConfig != nil && strings.TrimSpace(runtimeConfig.Provider) != "" {
		resolvedProvider = runtimeConfig.Provider
	}
	runContext := runtimectx.WithRuntimeOwner(ownerContext, projectValue.OwnerUserID)
	runContext = runtimectx.WithRuntimeProvider(runContext, resolvedProvider)
	return runManagedDream(r.runtime.TryAutoDream(runContext, "memory-maintenance:project:"+projectValue.ProjectID, options))
}

func (r *runtimeDreamRunner) buildProjectDreamOptions(
	ctx context.Context,
	projectValue projectsvc.MaintenanceProject,
	mainAgent protocol.Agent,
	selection runtimeselectionsvc.Selection,
	provider string,
	model string,
	dreamSessionsDir string,
	gate dreamGate,
) (agentclient.Options, *clientopts.RuntimeConfig, error) {
	readRoots := []string{}
	if workDir := strings.TrimSpace(projectValue.WorkDir); workDir != "" {
		if info, statErr := os.Stat(workDir); statErr == nil && info.IsDir() {
			readRoots = append(readRoots, workDir)
		}
	}
	// 整理 run 仅授予本项目 memory 目录写入权限（CWD 与 MemoryDir 均为本项目记忆目录）；
	// IsMainAgent=false 防止注入主智能体个人工作区路径；隔离 transcript 目录经 MaintenanceTranscriptDir
	// 作为会话目录只读授予，ReadRoots 只额外包含本项目工作目录。
	options, runtimeConfig, err := clientopts.BuildAgentClientOptionsWithConfig(ctx, r.providers, clientopts.AgentClientOptionsInput{
		AppMode:                  r.config.AppMode,
		DesktopSandboxEnabled:    r.config.DesktopSandboxEnabled && selection.DesktopSandboxEnabled,
		WorkspacePath:            mainAgent.WorkspacePath,
		OwnerUserID:              projectValue.OwnerUserID,
		IsMainAgent:              false,
		RuntimeKind:              "nxs",
		Provider:                 provider,
		Model:                    model,
		BackgroundProvider:       provider,
		BackgroundModel:          model,
		PermissionMode:           sdkpermission.ModeAuto,
		SkillIDs:                 []string{},
		SettingSources:           []string{},
		AutoDreamDisabled:        false,
		ToolSearchEnabled:        selection.ToolSearchEnabled,
		WebSearch:                selection.WebSearch,
		RuntimeIsolationMode:     r.config.RuntimeIsolationMode,
		RuntimeLauncherPath:      r.config.RuntimeLauncherPath,
		MaintenanceTranscriptDir: dreamSessionsDir,
		SessionWorkspace: &clientopts.SessionWorkspace{
			CWD:        projectValue.MemoryDir,
			MemoryDir:  projectValue.MemoryDir,
			MemoryMode: clientopts.MemoryReadWrite,
			ReadRoots:  readRoots,
		},
	})
	if err != nil {
		return agentclient.Options{}, nil, err
	}
	enableDream := true
	if options.RuntimeConfig == nil {
		options.RuntimeConfig = &agentclient.RuntimeConfig{Version: 1}
	}
	if options.RuntimeConfig.Memory == nil {
		options.RuntimeConfig.Memory = &agentclient.RuntimeMemoryConfig{}
	}
	options.RuntimeConfig.Memory.AutoDream = &enableDream
	if options.SettingsObject == nil {
		options.SettingsObject = map[string]any{}
	}
	// 项目协调者常驻单一会话 + 线程结果摘要，minSessions 设为 1 避免卡在默认 5 会话门槛。
	options.SettingsObject["memory"] = map[string]any{
		"dream": map[string]any{
			"enabled":     true,
			"minHours":    gate.minHours,
			"minSessions": gate.minSessions,
		},
	}
	return options, runtimeConfig, nil
}

func (r *runtimeDreamRunner) coordinatorTranscriptSessionIDs(
	ctx context.Context,
	projectValue projectsvc.MaintenanceProject,
	mainAgent protocol.Agent,
) ([]string, error) {
	if r.sessions == nil {
		return nil, nil
	}
	return r.conversationTranscriptIDs(ctx, projectValue.ConversationID, mainAgent.AgentID)
}

// conversationTranscriptIDs 返回主智能体在某个项目对话（协调者或线程）里的全部 transcript ID。
func (r *runtimeDreamRunner) conversationTranscriptIDs(
	ctx context.Context,
	conversationID string,
	mainAgentID string,
) ([]string, error) {
	if conversationID == "" || mainAgentID == "" {
		return nil, nil
	}
	sessionKey := protocol.BuildRoomAgentSessionKey(conversationID, mainAgentID, protocol.RoomTypeDM)
	sess, err := r.sessions.GetSession(ctx, sessionKey)
	if errors.Is(err, sessionsvc.ErrSessionNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if sess == nil {
		return nil, nil
	}
	return protocol.SessionTranscriptIDs(*sess), nil
}

// stageMainAgentDreamInputs 为主智能体个人整理准备隔离输入：排除 owner 全部项目（含暂停与归档）
// 协调者与线程的 transcript。项目会话归属无法确认时返回错误，宁可本轮不整理也不把项目内容写进个人记忆。
func (r *runtimeDreamRunner) stageMainAgentDreamInputs(
	ctx context.Context,
	mainAgent protocol.Agent,
) (workspacestore.AgentDreamInputs, error) {
	if r.threads == nil || r.sessions == nil {
		return workspacestore.AgentDreamInputs{}, errors.New("项目会话目录不可用，无法隔离主智能体个人整理输入")
	}
	agentID := strings.TrimSpace(mainAgent.AgentID)
	if agentID == "" || strings.ContainsAny(agentID, `/\`) || agentID == "." || agentID == ".." {
		return workspacestore.AgentDreamInputs{}, errors.New("invalid main agent id for dream inputs")
	}
	exclude := map[string]struct{}{}
	projects, err := r.projects.ListOwnerProjectsForMemoryIsolation(ctx, mainAgent.OwnerUserID)
	if err != nil {
		return workspacestore.AgentDreamInputs{}, err
	}
	addConversation := func(conversationID string) error {
		ids, idErr := r.conversationTranscriptIDs(ctx, conversationID, agentID)
		if idErr != nil {
			return idErr
		}
		for _, id := range ids {
			exclude[id] = struct{}{}
		}
		return nil
	}
	for _, projectValue := range projects {
		if err = addConversation(projectValue.ConversationID); err != nil {
			return workspacestore.AgentDreamInputs{}, err
		}
		threads, threadErr := r.threads.ListProjectThreadsForMaintenance(ctx, mainAgent.OwnerUserID, projectValue.ProjectID)
		if threadErr != nil {
			return workspacestore.AgentDreamInputs{}, threadErr
		}
		for _, thread := range threads {
			if err = addConversation(thread.ConversationID); err != nil {
				return workspacestore.AgentDreamInputs{}, err
			}
		}
	}
	return workspacestore.StageAgentDreamInputs(
		ctx,
		mainAgent.OwnerUserID,
		mainAgent.WorkspacePath,
		filepath.Join("state", "agents", agentID, "dream", "sessions"),
		exclude,
	)
}

func (r *runtimeDreamRunner) projectThreadDreamSummaries(
	ctx context.Context,
	projectValue projectsvc.MaintenanceProject,
) ([]projectsvc.ThreadDreamSummary, error) {
	if r.threads == nil {
		return nil, nil
	}
	items, err := r.threads.ListProjectThreadsForMaintenance(ctx, projectValue.OwnerUserID, projectValue.ProjectID)
	if err != nil {
		return nil, err
	}
	summaries := make([]projectsvc.ThreadDreamSummary, 0, len(items))
	for _, item := range items {
		summaries = append(summaries, projectsvc.ThreadDreamSummary{
			ThreadID:  item.ThreadID,
			Title:     item.Title,
			State:     item.State,
			Task:      item.Task,
			LastReply: item.LastReply,
			UpdatedAt: item.UpdatedAt,
		})
	}
	return summaries, nil
}

func (r *runtimeDreamRunner) backgroundSelection(
	ctx context.Context,
	ownerUserID string,
	selection runtimeselectionsvc.Selection,
) (string, string, bool, error) {
	provider := strings.TrimSpace(selection.Provider)
	model := strings.TrimSpace(selection.Model)
	if r.preferences != nil {
		preferences, err := r.preferences.Get(ctx, strings.TrimSpace(ownerUserID))
		if err != nil {
			return "", "", false, err
		}
		background := preferences.DefaultBackgroundModelSelection
		if strings.TrimSpace(background.Provider) != "" && strings.TrimSpace(background.Model) != "" {
			provider = strings.TrimSpace(background.Provider)
			model = strings.TrimSpace(background.Model)
		}
	}
	if provider == "" || model == "" {
		return "", "", false, nil
	}
	return provider, model, true, nil
}

func contextForAgentOwner(ctx context.Context, agentValue protocol.Agent) context.Context {
	return contextForOwner(ctx, agentValue.OwnerUserID)
}

func contextForOwner(ctx context.Context, ownerUserID string) context.Context {
	ownerUserID = strings.TrimSpace(ownerUserID)
	if ownerUserID == "" {
		return ctx
	}
	return authctx.WithPrincipal(ctx, &authctx.Principal{
		UserID:     ownerUserID,
		Username:   ownerUserID,
		Role:       authctx.RoleOwner,
		AuthMethod: "memory_maintenance",
	})
}

func ensureProjectSettingsSource(sources []string) []string {
	result := make([]string, 0, len(sources)+1)
	found := false
	for _, source := range sources {
		source = strings.TrimSpace(source)
		if source == "" {
			continue
		}
		if source == "project" || source == "projectSettings" {
			found = true
		}
		result = append(result, source)
	}
	if !found {
		result = append(result, "project")
	}
	return result
}

// errDreamExecution 标出 nxs 整理运行本身的失败；宿主侧准备阶段的错误不算一次整理，不覆盖最近结果。
var errDreamExecution = errors.New("auto dream execution failed")

func runManagedDream(result agentclient.AutoDreamResult, err error) (agentclient.AutoDreamResult, error) {
	if err != nil {
		return result, fmt.Errorf("%w: %w", errDreamExecution, err)
	}
	return result, nil
}

// precheckDream 与 nxs 的时间与会话门槛同口径：明确不满足时直接跳过，不为一次必然的跳过启动 runtime。
func precheckDream(now time.Time, consolidatedAt time.Time, pending int, gate dreamGate) (agentclient.AutoDreamResult, bool) {
	if !consolidatedAt.IsZero() && gate.minHours > 0 {
		due := consolidatedAt.Add(time.Duration(gate.minHours * float64(time.Hour)))
		if now.Before(due) {
			return agentclient.AutoDreamResult{
				Status:        agentclient.AutoDreamStatusSkipped,
				Reason:        "time_gate",
				NextCheckAtMS: due.UnixMilli(),
			}, true
		}
	}
	minSessions := gate.minSessions
	if minSessions <= 0 {
		minSessions = 1
	}
	if pending < minSessions {
		return agentclient.AutoDreamResult{
			Status:           agentclient.AutoDreamStatusSkipped,
			Reason:           "session_gate",
			SessionsReviewed: pending,
		}, true
	}
	return agentclient.AutoDreamResult{}, false
}
