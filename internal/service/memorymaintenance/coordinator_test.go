package memorymaintenance

// 本文件验证 Nexus 只唤醒启用且到期的 Agent，并遵守 nxs 返回的 next check。

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/runtime/clientopts"
	agentsvc "github.com/nexus-research-lab/nexus/internal/service/agent"
	preferencessvc "github.com/nexus-research-lab/nexus/internal/service/preferences"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
	runtimeselectionsvc "github.com/nexus-research-lab/nexus/internal/service/runtimeselection"
	workspacepkg "github.com/nexus-research-lab/nexus/internal/service/workspace"
)

type fakeAgentCatalog struct {
	agents []protocol.Agent
}

func (f fakeAgentCatalog) ListAllAgentRecordsForMaintenance(context.Context) ([]protocol.Agent, error) {
	return append([]protocol.Agent(nil), f.agents...), nil
}

func (f fakeAgentCatalog) EnsureRuntimeSettingsProjection(agentValue protocol.Agent) error {
	return agentsvc.EnsureRuntimeSettingsProjection(agentValue)
}

func (f fakeAgentCatalog) LoadRuntimeSettingsProjection(agentValue protocol.Agent) (map[string]any, error) {
	return agentsvc.LoadRuntimeSettingsProjection(agentValue.WorkspacePath)
}

type fakeDreamRunner struct {
	mu     sync.Mutex
	calls  []string
	result agentclient.AutoDreamResult
	done   chan struct{}
}

type fakePreferencesService struct {
	preferences preferencessvc.Preferences
}

func (f fakePreferencesService) Get(context.Context, string) (preferencessvc.Preferences, error) {
	return f.preferences, nil
}

func (f *fakeDreamRunner) tryAutoDream(_ context.Context, agentValue protocol.Agent, _ dreamGate) (agentclient.AutoDreamResult, error) {
	f.mu.Lock()
	f.calls = append(f.calls, agentValue.AgentID)
	f.mu.Unlock()
	select {
	case f.done <- struct{}{}:
	default:
	}
	return f.result, nil
}

func (f *fakeDreamRunner) callCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.calls)
}

func TestCoordinatorRunOnceRespectsEnabledAndNextCheck(t *testing.T) {
	now := time.Date(2026, 7, 10, 12, 0, 0, 0, time.UTC)
	enabledAgent := newDreamTestAgent(t, "agent-enabled", true)
	disabledAgent := newDreamTestAgent(t, "agent-disabled", false)
	runner := &fakeDreamRunner{
		done: make(chan struct{}, 2),
		result: agentclient.AutoDreamResult{
			Status:        agentclient.AutoDreamStatusSkipped,
			Reason:        "time_gate",
			NextCheckAtMS: now.Add(time.Hour).UnixMilli(),
		},
	}
	coordinator := newCoordinator(config.MemoryMaintenanceConfig{
		MaxConcurrent: 1,
		RunTimeout:    time.Minute,
		SweepInterval: 10 * time.Minute,
	}, fakeAgentCatalog{agents: []protocol.Agent{enabledAgent, disabledAgent}}, fakePreferencesService{}, runner)
	coordinator.now = func() time.Time { return now }

	if err := coordinator.runOnce(context.Background()); err != nil {
		t.Fatalf("runOnce() error = %v", err)
	}
	waitDreamCall(t, runner.done)
	waitForCallCount(t, runner, 1)
	if err := coordinator.runOnce(context.Background()); err != nil {
		t.Fatalf("second RunOnce() error = %v", err)
	}
	time.Sleep(20 * time.Millisecond)
	if got := runner.callCount(); got != 1 {
		t.Fatalf("call count = %d, want next-check suppression", got)
	}
	coordinator.Stop()
}

func TestRuntimeDreamRunnerMaintainsClaudeAgentThroughNXS(t *testing.T) {
	stateRoot := t.TempDir()
	t.Setenv("NEXUS_STATE_ROOT", stateRoot)
	cfg := config.Config{WorkspacePath: filepath.Join(stateRoot, "users")}
	agentValue := protocol.Agent{
		AgentID:       "claude-agent",
		OwnerUserID:   "owner-1",
		WorkspacePath: agentsvc.ResolveWorkspacePath(cfg, "owner-1", "claude-agent"),
	}
	if err := os.MkdirAll(agentValue.WorkspacePath, 0o755); err != nil {
		t.Fatalf("MkdirAll(workspace) error = %v", err)
	}
	prefs := fakePreferencesService{preferences: preferencessvc.Preferences{AgentRuntimeKind: "claude"}}
	runner := &runtimeDreamRunner{
		config:      cfg,
		preferences: prefs,
		selector:    runtimeselectionsvc.NewService(prefs),
	}

	result, err := runner.tryAutoDream(context.Background(), agentValue, dreamGate{minHours: 1, minSessions: 5})
	if err != nil {
		t.Fatalf("tryAutoDream() error = %v", err)
	}
	if result.Reason != autoDreamProviderUnavailableReason {
		t.Fatalf("tryAutoDream() reason = %q, want nxs maintenance to reach provider selection", result.Reason)
	}
}

func newDreamTestAgent(t *testing.T, agentID string, enabled bool) protocol.Agent {
	t.Helper()
	workspace := t.TempDir()
	settingsPath := filepath.Join(workspace, ".nexus", "settings.json")
	if err := os.MkdirAll(filepath.Dir(settingsPath), 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	payload, err := json.Marshal(map[string]any{
		"memory": map[string]any{
			"dream": map[string]any{"enabled": enabled},
		},
	})
	if err != nil {
		t.Fatalf("Marshal() error = %v", err)
	}
	if err = os.WriteFile(settingsPath, payload, 0o600); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	return protocol.Agent{
		AgentID:       agentID,
		OwnerUserID:   "owner-1",
		WorkspacePath: workspace,
		Options:       protocol.Options{Provider: "provider", Model: "model"},
	}
}

func waitDreamCall(t *testing.T, done <-chan struct{}) {
	t.Helper()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for Dream call")
	}
}

func waitForCallCount(t *testing.T, runner *fakeDreamRunner, want int) {
	t.Helper()
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		if runner.callCount() == want {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("call count = %d, want %d", runner.callCount(), want)
}

type fakeProjectCatalog struct {
	mu       sync.Mutex
	inputs   projectsvc.DreamInputs
	projects []projectsvc.MaintenanceProject
	recorded map[string][]workspacepkg.MemoryMaintenanceStatus
}

func (f *fakeProjectCatalog) ListProjectsForMemoryMaintenance(context.Context) ([]projectsvc.MaintenanceProject, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]projectsvc.MaintenanceProject(nil), f.projects...), nil
}

func (f *fakeProjectCatalog) PrepareDreamSessionsDir(
	context.Context, string, string, string, []string, []projectsvc.ThreadDreamSummary,
) (projectsvc.DreamInputs, error) {
	return f.inputs, nil
}

func (f *fakeProjectCatalog) ListOwnerProjectsForMemoryIsolation(context.Context, string) ([]projectsvc.MaintenanceProject, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]projectsvc.MaintenanceProject(nil), f.projects...), nil
}

func (f *fakeProjectCatalog) RecordMemoryMaintenanceStatus(
	_ context.Context,
	_ string,
	projectID string,
	status workspacepkg.MemoryMaintenanceStatus,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.recorded == nil {
		f.recorded = map[string][]workspacepkg.MemoryMaintenanceStatus{}
	}
	f.recorded[projectID] = append(f.recorded[projectID], status)
	return nil
}

func (f *fakeProjectCatalog) statuses(projectID string) []workspacepkg.MemoryMaintenanceStatus {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]workspacepkg.MemoryMaintenanceStatus(nil), f.recorded[projectID]...)
}

type fakeProjectDreamRunner struct {
	fakeDreamRunner
	mu           sync.Mutex
	projectCalls []string
	projectRes   map[string]agentclient.AutoDreamResult
	projectErr   map[string]error
	projectDone  chan string
}

func (f *fakeProjectDreamRunner) tryProjectAutoDream(
	_ context.Context,
	projectValue projectsvc.MaintenanceProject,
	_ protocol.Agent,
	_ float64,
) (agentclient.AutoDreamResult, error) {
	f.mu.Lock()
	f.projectCalls = append(f.projectCalls, projectValue.ProjectID)
	res := f.projectRes[projectValue.ProjectID]
	err := f.projectErr[projectValue.ProjectID]
	f.mu.Unlock()
	select {
	case f.projectDone <- projectValue.ProjectID:
	default:
	}
	return res, err
}

type fakeProviderResolver struct{}

func (fakeProviderResolver) ResolveRuntimeConfig(
	_ context.Context,
	provider string,
	model string,
) (*clientopts.RuntimeConfig, error) {
	return &clientopts.RuntimeConfig{
		Provider:  provider,
		Model:     model,
		AuthToken: "test-key",
		BaseURL:   "https://example.invalid",
	}, nil
}

func TestCoordinatorRunOnceTriggersOnlyActiveProjectsAndPreservesStatus(t *testing.T) {
	now := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	mainAgent := newDreamTestAgent(t, "main-agent", true)
	mainAgent.IsMain = true

	projects := &fakeProjectCatalog{
		projects: []projectsvc.MaintenanceProject{
			{ProjectID: "proj-active", OwnerUserID: "owner-1", Status: protocol.ProjectStatusActive, MemoryDir: t.TempDir()},
			{ProjectID: "proj-paused", OwnerUserID: "owner-1", Status: protocol.ProjectStatusPaused, MemoryDir: t.TempDir()},
			{ProjectID: "proj-archived", OwnerUserID: "owner-1", Status: protocol.ProjectStatusArchived, MemoryDir: t.TempDir()},
			{ProjectID: "proj-failing", OwnerUserID: "owner-1", Status: protocol.ProjectStatusActive, MemoryDir: t.TempDir()},
			{ProjectID: "proj-prep-error", OwnerUserID: "owner-1", Status: protocol.ProjectStatusActive, MemoryDir: t.TempDir()},
		},
	}
	runner := &fakeProjectDreamRunner{
		fakeDreamRunner: fakeDreamRunner{
			done: make(chan struct{}, 4),
			result: agentclient.AutoDreamResult{
				Status:        agentclient.AutoDreamStatusSkipped,
				Reason:        "time_gate",
				NextCheckAtMS: now.Add(time.Hour).UnixMilli(),
			},
		},
		projectDone: make(chan string, 8),
		projectRes: map[string]agentclient.AutoDreamResult{
			"proj-active": {
				Status:           agentclient.AutoDreamStatusCompleted,
				Reason:           "completed",
				SessionsReviewed: 2,
				Summary:          "Updated architecture notes.",
				WrittenPaths:     []string{"memory/arch.md"},
				NextCheckAtMS:    now.Add(10 * time.Minute).UnixMilli(),
			},
		},
		projectErr: map[string]error{
			"proj-failing":    fmt.Errorf("%w: provider timeout at /Users/someone/.nexus", errDreamExecution),
			"proj-prep-error": errors.New("selector unavailable"),
		},
	}

	coordinator := newCoordinator(config.MemoryMaintenanceConfig{
		MaxConcurrent: 2,
		RunTimeout:    time.Minute,
		SweepInterval: 10 * time.Minute,
	}, fakeAgentCatalog{agents: []protocol.Agent{mainAgent}}, fakePreferencesService{}, runner)
	coordinator.projects = projects
	coordinator.projectRunner = runner
	coordinator.now = func() time.Time { return now }

	if err := coordinator.runOnce(context.Background()); err != nil {
		t.Fatalf("runOnce() error = %v", err)
	}
	coordinator.Stop()

	runner.mu.Lock()
	gotCalls := append([]string(nil), runner.projectCalls...)
	runner.mu.Unlock()
	slices.Sort(gotCalls)
	wantCalls := []string{"proj-active", "proj-failing", "proj-prep-error"}
	if !slices.Equal(gotCalls, wantCalls) {
		t.Fatalf("projectCalls = %v, want only active projects %v", gotCalls, wantCalls)
	}

	activeStatuses := projects.statuses("proj-active")
	if len(activeStatuses) != 1 || activeStatuses[0].Status != "completed" || activeStatuses[0].Summary != "Updated architecture notes." {
		t.Fatalf("proj-active statuses = %+v, want 1 completed status", activeStatuses)
	}
	failingStatuses := projects.statuses("proj-failing")
	if len(failingStatuses) != 1 || failingStatuses[0].Status != "failed" || failingStatuses[0].Reason != "execution_failed" {
		t.Fatalf("proj-failing statuses = %+v, want 1 failed status", failingStatuses)
	}
	if strings.Contains(failingStatuses[0].Summary, "/Users/") {
		t.Fatalf("failed status leaked raw error: %+v", failingStatuses[0])
	}
	// 准备阶段的错误不是一次整理运行，不能覆盖最近结果。
	if got := projects.statuses("proj-prep-error"); len(got) != 0 {
		t.Fatalf("proj-prep-error statuses = %+v, want none", got)
	}

	// 推进时钟后再次扫描，若返回 skipped（未到时间/无新会话），不得覆盖先前已记录的 completed 结果。
	runner.mu.Lock()
	runner.projectRes["proj-active"] = agentclient.AutoDreamResult{
		Status:        agentclient.AutoDreamStatusSkipped,
		Reason:        "session_gate",
		NextCheckAtMS: now.Add(2 * time.Hour).UnixMilli(),
	}
	runner.mu.Unlock()
	coordinator.now = func() time.Time { return now.Add(15 * time.Minute) }
	if err := coordinator.runOnce(context.Background()); err != nil {
		t.Fatalf("second runOnce() error = %v", err)
	}
	coordinator.Stop()
	if got := len(projects.statuses("proj-active")); got != 1 {
		t.Fatalf("skipped run unexpectedly overwrote status: count = %d, want 1", got)
	}
}

func TestBuildProjectDreamOptionsIsolatesMemoryAndTranscripts(t *testing.T) {
	stateRoot := t.TempDir()
	t.Setenv("NEXUS_STATE_ROOT", stateRoot)
	cfg := config.Config{WorkspacePath: filepath.Join(stateRoot, "users")}

	mainWorkspace := agentsvc.ResolveWorkspacePath(cfg, "owner-1", "main-agent")
	if err := os.MkdirAll(mainWorkspace, 0o755); err != nil {
		t.Fatal(err)
	}
	projectWorkDir := t.TempDir()
	projectMemoryDir := filepath.Join(stateRoot, "users", "owner-1", "state", "projects", "proj-1", "memory")
	dreamSessionsDir := filepath.Join(stateRoot, "users", "owner-1", "state", "projects", "proj-1", "dream", "sessions")
	otherProjectDir := filepath.Join(stateRoot, "users", "owner-1", "state", "projects", "proj-2", "memory")
	for _, dir := range []string{projectMemoryDir, dreamSessionsDir, otherProjectDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	runner := &runtimeDreamRunner{
		config:    cfg,
		providers: fakeProviderResolver{},
	}
	projectValue := projectsvc.MaintenanceProject{
		ProjectID:      "proj-1",
		OwnerUserID:    "owner-1",
		Name:           "Proj 1",
		WorkDir:        projectWorkDir,
		Status:         protocol.ProjectStatusActive,
		ConversationID: "pconv_1",
		MemoryDir:      projectMemoryDir,
	}
	mainAgent := protocol.Agent{
		AgentID:       "main-agent",
		OwnerUserID:   "owner-1",
		WorkspacePath: mainWorkspace,
		IsMain:        true,
	}
	ownerCtx := contextForOwner(context.Background(), "owner-1")
	options, _, err := runner.buildProjectDreamOptions(
		ownerCtx,
		projectValue,
		mainAgent,
		runtimeselectionsvc.Selection{Provider: "openai", Model: "gpt-5"},
		"openai",
		"gpt-5",
		dreamSessionsDir,
		dreamGate{minHours: 2.0, minSessions: projectDreamMinSessions},
	)
	if err != nil {
		t.Fatalf("buildProjectDreamOptions() error = %v", err)
	}

	if options.CWD != projectMemoryDir {
		t.Fatalf("CWD = %q, want project memory dir %q", options.CWD, projectMemoryDir)
	}
	if options.Env["NEXUS_MEMORY_DIR"] != projectMemoryDir {
		t.Fatalf("NEXUS_MEMORY_DIR = %q, want %q", options.Env["NEXUS_MEMORY_DIR"], projectMemoryDir)
	}
	if options.Session.Dir != dreamSessionsDir {
		t.Fatalf("Session.Dir = %q, want isolated dream sessions dir %q", options.Session.Dir, dreamSessionsDir)
	}
	if _, leaked := options.Env["NEXUSCTL_WORKSPACE_PATH"]; leaked {
		t.Fatalf("NEXUSCTL_WORKSPACE_PATH must not be exposed to project dream run: %q", options.Env["NEXUSCTL_WORKSPACE_PATH"])
	}
	if slices.Contains(options.AdditionalDirectories, mainWorkspace) {
		t.Fatalf("AdditionalDirectories must not contain personal workspace: %v", options.AdditionalDirectories)
	}
	if slices.Contains(options.AdditionalDirectories, otherProjectDir) {
		t.Fatalf("AdditionalDirectories must not contain other project dir: %v", options.AdditionalDirectories)
	}
	if !slices.Contains(options.AdditionalDirectories, dreamSessionsDir) {
		t.Fatalf("AdditionalDirectories = %v, want dreamSessionsDir %q", options.AdditionalDirectories, dreamSessionsDir)
	}
	if options.RuntimeConfig == nil || options.RuntimeConfig.Memory == nil || options.RuntimeConfig.Memory.AutoDream == nil || !*options.RuntimeConfig.Memory.AutoDream {
		t.Fatalf("RuntimeConfig.Memory.AutoDream must be true, got %+v", options.RuntimeConfig)
	}
	memObj, _ := options.SettingsObject["memory"].(map[string]any)
	dreamObj, _ := memObj["dream"].(map[string]any)
	if dreamObj["enabled"] != true || dreamObj["minHours"] != 2.0 || dreamObj["minSessions"] != 1 {
		t.Fatalf("SettingsObject memory.dream = %+v, want enabled=true minHours=2 minSessions=1", dreamObj)
	}
}
