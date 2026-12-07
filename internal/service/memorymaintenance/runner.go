// INPUT: Agent owner/provider/background model、workspace settings、runtime admission 与共享 Manager。
// OUTPUT: 经 Manager 进程/策略回执、scratch 交接和统一退出管理的一次性 nxs AutoDream 结果。
// POS: Nexus 托管 AutoDream 的 runtime 启动与生命周期边界。
package memorymaintenance

import (
	"context"
	"errors"
	"os"
	"strings"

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

func (r *runtimeDreamRunner) tryAutoDream(ctx context.Context, agentValue protocol.Agent) (result agentclient.AutoDreamResult, err error) {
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
		AppMode:               r.config.AppMode,
		DesktopSandboxEnabled: r.config.DesktopSandboxEnabled && selection.DesktopSandboxEnabled,
		WorkspacePath:         agentValue.WorkspacePath,
		OwnerUserID:           agentValue.OwnerUserID,
		IsMainAgent:           agentValue.IsMain,
		RuntimeKind:           "nxs",
		Provider:              provider,
		Model:                 model,
		BackgroundProvider:    provider,
		BackgroundModel:       model,
		PermissionMode:        sdkpermission.ModeAuto,
		SkillIDs:              runtimeSkillNames,
		DisabledSkillIDs:      runtimeDisabledSkillNames,
		SkillDirectories:      workspacepkg.SkillLibraryRoots(r.config, agentValue.OwnerUserID),
		SettingSources:        ensureProjectSettingsSource(agentValue.Options.SettingSources),
		AutoDreamDisabled:     selection.AutoDreamDisabled,
		ToolSearchEnabled:     selection.ToolSearchEnabled,
		WebSearch:             selection.WebSearch,
		RuntimeIsolationMode:  r.config.RuntimeIsolationMode,
		RuntimeLauncherPath:   r.config.RuntimeLauncherPath,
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
	return r.runtime.TryAutoDream(runContext, "memory-maintenance:"+strings.TrimSpace(agentValue.AgentID), options)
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
	dreamSessionsDir, inputCount, err := r.projects.PrepareDreamSessionsDir(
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
	if inputCount == 0 {
		return agentclient.AutoDreamResult{
			Status: agentclient.AutoDreamStatusSkipped,
			Reason: "session_gate",
		}, nil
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
		dreamSessionsDir,
		minHours,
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
	return r.runtime.TryAutoDream(runContext, "memory-maintenance:project:"+projectValue.ProjectID, options)
}

func (r *runtimeDreamRunner) buildProjectDreamOptions(
	ctx context.Context,
	projectValue projectsvc.MaintenanceProject,
	mainAgent protocol.Agent,
	selection runtimeselectionsvc.Selection,
	provider string,
	model string,
	dreamSessionsDir string,
	minHours float64,
) (agentclient.Options, *clientopts.RuntimeConfig, error) {
	readRoots := []string{dreamSessionsDir}
	if workDir := strings.TrimSpace(projectValue.WorkDir); workDir != "" {
		if info, statErr := os.Stat(workDir); statErr == nil && info.IsDir() {
			readRoots = append(readRoots, workDir)
		}
	}
	// 整理 run 仅授予本项目 memory 目录写入权限（CWD 与 MemoryDir 均为本项目记忆目录）；
	// IsMainAgent=false 防止注入主智能体个人工作区路径，ReadRoots 只包含本项目隔离 transcript 目录与工作目录。
	options, runtimeConfig, err := clientopts.BuildAgentClientOptionsWithConfig(ctx, r.providers, clientopts.AgentClientOptionsInput{
		AppMode:               r.config.AppMode,
		DesktopSandboxEnabled: r.config.DesktopSandboxEnabled && selection.DesktopSandboxEnabled,
		WorkspacePath:         mainAgent.WorkspacePath,
		OwnerUserID:           projectValue.OwnerUserID,
		IsMainAgent:           false,
		RuntimeKind:           "nxs",
		Provider:              provider,
		Model:                 model,
		BackgroundProvider:    provider,
		BackgroundModel:       model,
		PermissionMode:        sdkpermission.ModeAuto,
		SkillIDs:              []string{},
		SettingSources:        []string{},
		AutoDreamDisabled:     false,
		ToolSearchEnabled:     selection.ToolSearchEnabled,
		WebSearch:             selection.WebSearch,
		RuntimeIsolationMode:  r.config.RuntimeIsolationMode,
		RuntimeLauncherPath:   r.config.RuntimeLauncherPath,
		SessionDataDir:        dreamSessionsDir,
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
	if minHours <= 0 {
		minHours = defaultProjectDreamMinHours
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
			"minHours":    minHours,
			"minSessions": 1,
		},
	}
	return options, runtimeConfig, nil
}

func (r *runtimeDreamRunner) coordinatorTranscriptSessionIDs(
	ctx context.Context,
	projectValue projectsvc.MaintenanceProject,
	mainAgent protocol.Agent,
) ([]string, error) {
	if r.sessions == nil || projectValue.ConversationID == "" || mainAgent.AgentID == "" {
		return nil, nil
	}
	sessionKey := protocol.BuildRoomAgentSessionKey(projectValue.ConversationID, mainAgent.AgentID, protocol.RoomTypeDM)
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
