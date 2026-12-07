package memorymaintenance

// 本文件负责 AutoDream 宿主时钟、Agent 扫描和运行占用。

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/logx"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	preferencessvc "github.com/nexus-research-lab/nexus/internal/service/preferences"
	projectsvc "github.com/nexus-research-lab/nexus/internal/service/project"
	threadsvc "github.com/nexus-research-lab/nexus/internal/service/thread"
	workspacepkg "github.com/nexus-research-lab/nexus/internal/service/workspace"
)

const (
	autoDreamProviderUnavailableReason        = "provider_unavailable"
	autoDreamProviderUnavailableRetryInterval = time.Hour
	defaultProjectDreamMinHours               = 1.0
	// defaultAgentDreamMinSessions 与 nxs 默认会话门槛一致；Agent settings 未配置时宿主预检按它判断。
	defaultAgentDreamMinSessions = 5
	// projectDreamMinSessions：项目协调者常驻单一会话加线程结果摘要，门槛设为 1 才不会卡住。
	projectDreamMinSessions = 1
)

// dreamGate 是宿主预检与 nxs 共用的整理阈值。
type dreamGate struct {
	minHours    float64
	minSessions int
}

type agentCatalog interface {
	ListAllAgentRecordsForMaintenance(context.Context) ([]protocol.Agent, error)
	EnsureRuntimeSettingsProjection(protocol.Agent) error
	LoadRuntimeSettingsProjection(protocol.Agent) (map[string]any, error)
}

type projectCatalog interface {
	ListProjectsForMemoryMaintenance(context.Context) ([]projectsvc.MaintenanceProject, error)
	PrepareDreamSessionsDir(
		ctx context.Context,
		ownerUserID string,
		projectID string,
		mainAgentWorkspace string,
		coordinatorSessionIDs []string,
		threads []projectsvc.ThreadDreamSummary,
	) (projectsvc.DreamInputs, error)
	ListOwnerProjectsForMemoryIsolation(context.Context, string) ([]projectsvc.MaintenanceProject, error)
	RecordMemoryMaintenanceStatus(
		ctx context.Context,
		ownerUserID string,
		projectID string,
		status workspacepkg.MemoryMaintenanceStatus,
	) error
}

type projectThreadCatalog interface {
	ListProjectThreadsForMaintenance(
		ctx context.Context,
		ownerUserID string,
		projectID string,
	) ([]threadsvc.MaintenanceThreadSummary, error)
}

type sessionReader interface {
	GetSession(ctx context.Context, rawSessionKey string) (*protocol.Session, error)
}

type dreamRunner interface {
	tryAutoDream(context.Context, protocol.Agent, dreamGate) (agentclient.AutoDreamResult, error)
}

type projectDreamRunner interface {
	tryProjectAutoDream(context.Context, projectsvc.MaintenanceProject, protocol.Agent, float64) (agentclient.AutoDreamResult, error)
}

type preferencesService interface {
	Get(context.Context, string) (preferencessvc.Preferences, error)
}

// autoDreamSettings 只做宿主侧廉价预检，nxs 仍会再次执行完整 gate 判断。
func autoDreamSettings(catalog agentCatalog, agentValue protocol.Agent) (bool, dreamGate, error) {
	gate := dreamGate{minHours: defaultProjectDreamMinHours, minSessions: defaultAgentDreamMinSessions}
	if err := catalog.EnsureRuntimeSettingsProjection(agentValue); err != nil {
		return false, gate, err
	}
	settings, err := catalog.LoadRuntimeSettingsProjection(agentValue)
	if err != nil {
		return false, gate, err
	}
	// 只认 memory.dream.enabled；旧键已被 nxs 在加载时拒绝，这里不再兜底。
	memorySettings, _ := settings["memory"].(map[string]any)
	dreamSettings, _ := memorySettings["dream"].(map[string]any)
	enabled, _ := dreamSettings["enabled"].(bool)
	if minHours := positiveNumber(dreamSettings["minHours"]); minHours > 0 {
		gate.minHours = minHours
	}
	if minSessions := positiveNumber(dreamSettings["minSessions"]); minSessions >= 1 {
		gate.minSessions = int(minSessions)
	}
	return enabled, gate, nil
}

func positiveNumber(raw any) float64 {
	switch value := raw.(type) {
	case float64:
		if value > 0 {
			return value
		}
	case int:
		if value > 0 {
			return float64(value)
		}
	}
	return 0
}

// Coordinator 是 Nexus 托管模式下唯一的 AutoDream 唤醒者（同时覆盖 Agent 与活跃 Project）。
type Coordinator struct {
	agents        agentCatalog
	projects      projectCatalog
	preferences   preferencesService
	config        config.MemoryMaintenanceConfig
	logger        *slog.Logger
	runner        dreamRunner
	projectRunner projectDreamRunner
	now           func() time.Time

	mu         sync.Mutex
	cancel     context.CancelFunc
	running    map[string]struct{}
	nextChecks map[string]time.Time
	started    bool
	semaphore  chan struct{}
	wg         sync.WaitGroup
}

func newCoordinator(
	cfg config.MemoryMaintenanceConfig,
	agents agentCatalog,
	preferences preferencesService,
	runner dreamRunner,
) *Coordinator {
	concurrency := cfg.MaxConcurrent
	if concurrency <= 0 {
		concurrency = 1
	}
	c := &Coordinator{
		agents:      agents,
		preferences: preferences,
		config:      cfg,
		logger:      logx.NewDiscardLogger(),
		runner:      runner,
		now:         time.Now,
		running:     map[string]struct{}{},
		nextChecks:  map[string]time.Time{},
		semaphore:   make(chan struct{}, concurrency),
	}
	if projectRunner, ok := runner.(projectDreamRunner); ok {
		c.projectRunner = projectRunner
	}
	return c
}

// SetProjectMaintenance 注入按 Project 运行自动记忆整理所需的项目、线程与会话读取依赖。
func (c *Coordinator) SetProjectMaintenance(
	projects projectCatalog,
	threads projectThreadCatalog,
	sessions sessionReader,
) {
	if c == nil {
		return
	}
	c.projects = projects
	if rtRunner, ok := c.runner.(*runtimeDreamRunner); ok {
		rtRunner.projects = projects
		rtRunner.threads = threads
		rtRunner.sessions = sessions
	}
}

// SetLogger 注入业务日志实例。
func (c *Coordinator) SetLogger(logger *slog.Logger) {
	if logger == nil {
		c.logger = logx.NewDiscardLogger()
		return
	}
	c.logger = logger
}

// Start 启动后台扫描；首次检查不等待完整 interval。
func (c *Coordinator) Start(ctx context.Context) error {
	if c == nil || c.agents == nil || c.runner == nil || c.config.SweepInterval <= 0 {
		return nil
	}
	c.mu.Lock()
	if c.started {
		c.mu.Unlock()
		return nil
	}
	loopContext, cancel := context.WithCancel(ctx)
	c.cancel = cancel
	c.started = true
	c.mu.Unlock()

	c.wg.Add(1)
	go c.runLoop(loopContext)
	return nil
}

// Stop 停止扫描并等待已经唤醒的 nxs maintenance 退出。
func (c *Coordinator) Stop() {
	if c == nil {
		return
	}
	c.mu.Lock()
	cancel := c.cancel
	c.cancel = nil
	c.started = false
	c.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	c.wg.Wait()
}

// runOnce 扫描一次当前到期 Agent 与活跃 Project；具体 Dream 在受控后台 goroutine 中完成。
func (c *Coordinator) runOnce(ctx context.Context) error {
	if c == nil || c.agents == nil || c.runner == nil {
		return nil
	}
	agents, err := c.agents.ListAllAgentRecordsForMaintenance(ctx)
	if err != nil {
		return err
	}
	now := c.nowTime()
	type ownerDreamGate struct {
		checked bool
		allowed bool
	}
	ownerGates := map[string]ownerDreamGate{}
	ownerDreamAllowed := func(ownerUserID string, targetLabel string) bool {
		if c.preferences == nil {
			return true
		}
		if cached, ok := ownerGates[ownerUserID]; ok && cached.checked {
			return cached.allowed
		}
		preferences, preferenceErr := c.preferences.Get(ctx, ownerUserID)
		if preferenceErr != nil {
			c.logger.Warn("读取用户 AutoDream 设置失败", "target", targetLabel, "err", preferenceErr)
			ownerGates[ownerUserID] = ownerDreamGate{checked: true, allowed: false}
			return false
		}
		allowed := preferences.AutoDreamEnabledForRuntime("nxs")
		ownerGates[ownerUserID] = ownerDreamGate{checked: true, allowed: allowed}
		return allowed
	}

	type mainAgentDreamState struct {
		agent    protocol.Agent
		enabled  bool
		minHours float64
	}
	mainAgents := map[string]mainAgentDreamState{}

	for _, item := range agents {
		agentValue := item
		if !ownerDreamAllowed(agentValue.OwnerUserID, agentValue.AgentID) {
			continue
		}
		enabled, gate, settingsErr := autoDreamSettings(c.agents, agentValue)
		if settingsErr != nil {
			c.logger.Warn("读取 Agent AutoDream 设置失败", "agent_id", agentValue.AgentID, "err", settingsErr)
			continue
		}
		if agentValue.IsMain {
			mainAgents[agentValue.OwnerUserID] = mainAgentDreamState{
				agent:    agentValue,
				enabled:  enabled,
				minHours: gate.minHours,
			}
		}
		if !enabled || !c.claimKey(agentKey(agentValue), now) {
			continue
		}
		c.wg.Add(1)
		go c.runAgent(ctx, agentValue, gate)
	}

	if c.projects == nil || c.projectRunner == nil {
		return nil
	}
	projects, err := c.projects.ListProjectsForMemoryMaintenance(ctx)
	if err != nil {
		c.logger.Warn("列出待整理 Project 失败", "err", err)
		return nil
	}
	for _, item := range projects {
		projectValue := item
		// 暂停与归档项目绝不运行自动记忆整理。
		if projectValue.Status != protocol.ProjectStatusActive {
			continue
		}
		if !ownerDreamAllowed(projectValue.OwnerUserID, projectValue.ProjectID) {
			continue
		}
		mainState, ok := mainAgents[projectValue.OwnerUserID]
		if !ok || !mainState.enabled {
			continue
		}
		if !c.claimKey(projectKey(projectValue), now) {
			continue
		}
		c.wg.Add(1)
		go c.runProject(ctx, projectValue, mainState.agent, mainState.minHours)
	}
	return nil
}

func (c *Coordinator) runLoop(ctx context.Context) {
	defer c.wg.Done()
	if err := c.runOnce(ctx); err != nil {
		c.logger.Error("首次 AutoDream 扫描失败", "err", err)
	}
	ticker := time.NewTicker(c.config.SweepInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := c.runOnce(ctx); err != nil {
				c.logger.Error("AutoDream 扫描失败", "err", err)
			}
		}
	}
}

func (c *Coordinator) runAgent(parent context.Context, agentValue protocol.Agent, gate dreamGate) {
	defer c.wg.Done()
	key := agentKey(agentValue)
	defer c.release(key)

	select {
	case c.semaphore <- struct{}{}:
		defer func() { <-c.semaphore }()
	case <-parent.Done():
		return
	}

	ctx := parent
	cancel := func() {}
	if c.config.RunTimeout > 0 {
		ctx, cancel = context.WithTimeout(parent, c.config.RunTimeout)
	}
	defer cancel()

	result, err := c.runner.tryAutoDream(ctx, agentValue, gate)
	if err != nil {
		c.scheduleNext(key, c.nowTime().Add(c.config.SweepInterval))
		c.logger.Error("唤醒 Agent AutoDream 失败", "agent_id", agentValue.AgentID, "err", err)
		return
	}
	now := c.nowTime()
	nextCheck := c.nextCheckTime(now, result)
	c.scheduleNext(key, nextCheck)
	// 巡检每轮覆盖全部 Agent，跳过是常态；只有真正执行的结果进入 INFO。
	level := slog.LevelInfo
	if result.Status == agentclient.AutoDreamStatusSkipped {
		level = slog.LevelDebug
	}
	c.logger.Log(ctx, level, "Agent AutoDream 检查完成",
		"agent_id", agentValue.AgentID,
		"status", result.Status,
		"reason", result.Reason,
		"sessions_reviewed", result.SessionsReviewed,
		"written_paths", result.WrittenPaths,
		"next_check_at", nextCheck.UTC(),
	)
}

func (c *Coordinator) runProject(
	parent context.Context,
	projectValue projectsvc.MaintenanceProject,
	mainAgent protocol.Agent,
	minHours float64,
) {
	defer c.wg.Done()
	key := projectKey(projectValue)
	defer c.release(key)

	select {
	case c.semaphore <- struct{}{}:
		defer func() { <-c.semaphore }()
	case <-parent.Done():
		return
	}

	ctx := parent
	cancel := func() {}
	if c.config.RunTimeout > 0 {
		ctx, cancel = context.WithTimeout(parent, c.config.RunTimeout)
	}
	defer cancel()

	result, err := c.projectRunner.tryProjectAutoDream(ctx, projectValue, mainAgent, minHours)
	if parent.Err() != nil {
		return
	}
	now := c.nowTime()
	if err != nil {
		c.scheduleNext(key, now.Add(c.config.SweepInterval))
		c.logger.Error("唤醒 Project AutoDream 失败", "project_id", projectValue.ProjectID, "err", err)
		// 只有整理运行本身失败才算一次整理结果；准备阶段的临时错误只记日志，不覆盖最近结果。
		// 原始错误可能带本机绝对路径，界面只拿稳定的原因码。
		if errors.Is(err, errDreamExecution) {
			c.recordProjectStatus(parent, projectValue, workspacepkg.MemoryMaintenanceStatus{
				LastRunAt: now.UTC().Format(time.RFC3339),
				Status:    "failed",
				Reason:    "execution_failed",
			})
		}
		return
	}
	nextCheck := c.nextCheckTime(now, result)
	c.scheduleNext(key, nextCheck)

	switch result.Status {
	case agentclient.AutoDreamStatusCompleted:
		c.recordProjectStatus(parent, projectValue, workspacepkg.MemoryMaintenanceStatus{
			LastRunAt:        now.UTC().Format(time.RFC3339),
			Status:           string(agentclient.AutoDreamStatusCompleted),
			Reason:           result.Reason,
			SessionsReviewed: result.SessionsReviewed,
			Summary:          strings.TrimSpace(result.Summary),
			WrittenPaths:     result.WrittenPaths,
		})
	case agentclient.AutoDreamStatusSkipped:
		// 巡检跳过（未到时间/无新会话等）不覆盖最近一次真实整理的时间与结果。
	default:
		c.recordProjectStatus(parent, projectValue, workspacepkg.MemoryMaintenanceStatus{
			LastRunAt:        now.UTC().Format(time.RFC3339),
			Status:           "failed",
			Reason:           strings.TrimSpace(result.Reason),
			SessionsReviewed: result.SessionsReviewed,
			Summary:          strings.TrimSpace(result.Summary),
		})
	}

	level := slog.LevelInfo
	if result.Status == agentclient.AutoDreamStatusSkipped {
		level = slog.LevelDebug
	}
	c.logger.Log(ctx, level, "Project AutoDream 检查完成",
		"project_id", projectValue.ProjectID,
		"status", result.Status,
		"reason", result.Reason,
		"sessions_reviewed", result.SessionsReviewed,
		"written_paths", result.WrittenPaths,
		"next_check_at", nextCheck.UTC(),
	)
}

func (c *Coordinator) recordProjectStatus(
	ctx context.Context,
	projectValue projectsvc.MaintenanceProject,
	status workspacepkg.MemoryMaintenanceStatus,
) {
	if c.projects == nil {
		return
	}
	if err := c.projects.RecordMemoryMaintenanceStatus(ctx, projectValue.OwnerUserID, projectValue.ProjectID, status); err != nil {
		c.logger.Warn("记录 Project AutoDream 状态失败", "project_id", projectValue.ProjectID, "err", err)
	}
}

func (c *Coordinator) nextCheckTime(now time.Time, result agentclient.AutoDreamResult) time.Time {
	nextCheck := time.UnixMilli(result.NextCheckAtMS)
	providerUnavailable := result.Status == agentclient.AutoDreamStatusSkipped &&
		strings.TrimSpace(result.Reason) == autoDreamProviderUnavailableReason
	if providerUnavailable {
		return now.Add(max(c.config.SweepInterval, autoDreamProviderUnavailableRetryInterval))
	}
	if result.NextCheckAtMS <= 0 || !nextCheck.After(now) {
		return now.Add(c.config.SweepInterval)
	}
	return nextCheck
}

func (c *Coordinator) claimKey(key string, now time.Time) bool {
	if key == "" {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, exists := c.running[key]; exists {
		return false
	}
	if next := c.nextChecks[key]; !next.IsZero() && next.After(now) {
		return false
	}
	c.running[key] = struct{}{}
	return true
}

func (c *Coordinator) release(key string) {
	c.mu.Lock()
	delete(c.running, key)
	c.mu.Unlock()
}

func (c *Coordinator) scheduleNext(key string, next time.Time) {
	c.mu.Lock()
	c.nextChecks[key] = next.UTC()
	c.mu.Unlock()
}

func (c *Coordinator) nowTime() time.Time {
	if c.now == nil {
		return time.Now().UTC()
	}
	return c.now().UTC()
}

func agentKey(agentValue protocol.Agent) string {
	agentID := strings.TrimSpace(agentValue.AgentID)
	if agentID == "" {
		return ""
	}
	return "agent:" + strings.TrimSpace(agentValue.OwnerUserID) + ":" + agentID
}

func projectKey(projectValue projectsvc.MaintenanceProject) string {
	projectID := strings.TrimSpace(projectValue.ProjectID)
	if projectID == "" {
		return ""
	}
	return "project:" + strings.TrimSpace(projectValue.OwnerUserID) + ":" + projectID
}
