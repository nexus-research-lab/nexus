// INPUT: 会话宿主持有的 Goal provider、续跑计划、用量结算回调与 runtime 选项。
// OUTPUT: DM 与 Room 共用的 Goal 续跑标记、完成收据读取、额度限制标记、用量持久重试与诊断日志装配。
// POS: Goal 规则仍归 service/goal；这里只放两个宿主逐字相同的调用阶段，不持有宿主锁或 Room 公私策略。
package runtimehost

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"time"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	"github.com/nexus-research-lab/nexus/internal/mcp/command"
	messageutil "github.com/nexus-research-lab/nexus/internal/message"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	"github.com/nexus-research-lab/nexus/internal/runtime/clientopts"
	exec "github.com/nexus-research-lab/nexus/internal/runtime/exec"
	goalsvc "github.com/nexus-research-lab/nexus/internal/service/goal"
	orchestrationsvc "github.com/nexus-research-lab/nexus/internal/service/orchestration"
)

// GoalUsagePersistAttempts 是 terminal Goal 用量结算的最大尝试次数。
const GoalUsagePersistAttempts = 5

// DurableGoalContinuationLauncher 由支持持久续跑计划的 Goal provider 实现。
type DurableGoalContinuationLauncher interface {
	MarkContinuationPlanStarted(context.Context, protocol.GoalContinuation) error
	RetryContinuationPlan(context.Context, protocol.GoalContinuation, string) error
}

type durableGoalContinuationSettler interface {
	SettleContinuationPlan(context.Context, string, string, int64) error
}

type goalUsageReportReader interface {
	UsageByGoalID(context.Context, string) (*protocol.GoalUsageReport, error)
}

type goalUsageLimiter interface {
	UsageLimitForSession(context.Context, string, string, string) (*protocol.Goal, error)
}

// MarkGoalContinuationStarted 在 provider 支持持久续跑时标记计划已启动。
func MarkGoalContinuationStarted(ctx context.Context, provider any, plan protocol.GoalContinuation) error {
	if durable, ok := provider.(DurableGoalContinuationLauncher); ok {
		return durable.MarkContinuationPlanStarted(ctx, plan)
	}
	return nil
}

// SettleGoalContinuationAfterRuntime 在 runtime 结束后结算持久续跑计划。
func SettleGoalContinuationAfterRuntime(
	ctx context.Context,
	provider any,
	goalID string,
	roundID string,
	objectiveRevision int64,
) error {
	if durable, ok := provider.(durableGoalContinuationSettler); ok {
		return durable.SettleContinuationPlan(ctx, goalID, roundID, objectiveRevision)
	}
	return nil
}

// GoalCompletionReport 读取已完成 Goal 的用量收据；不可用或尚未完成时返回 false。
func GoalCompletionReport(
	ctx context.Context,
	provider any,
	logger *slog.Logger,
	goalID string,
) (*protocol.GoalUsageReport, bool) {
	reader, ok := provider.(goalUsageReportReader)
	if !ok {
		return nil, false
	}
	report, err := reader.UsageByGoalID(ctx, goalID)
	if err != nil {
		if !errors.Is(err, goalsvc.ErrGoalNotFound) {
			logger.Debug("读取 Goal 完成收据数据失败", "goal_id", goalID, "err", err)
		}
		return nil, false
	}
	if !goalsvc.IsCompletionUsageReport(report, goalID) {
		return nil, false
	}
	return report, true
}

// RecordGoalQuotaLimit 把账号额度拒绝标记到当前会话的 Goal；Goal 不活跃时静默跳过。
func RecordGoalQuotaLimit(
	ctx context.Context,
	provider any,
	logger *slog.Logger,
	sessionKey string,
	roundID string,
	quotaErr error,
) {
	limiter, ok := provider.(goalUsageLimiter)
	if !ok || quotaErr == nil {
		return
	}
	reason, ok := protocol.ClientErrorMessage(quotaErr)
	if !ok {
		return
	}
	if _, err := limiter.UsageLimitForSession(ctx, sessionKey, roundID, reason); err != nil &&
		!goalsvc.IsInactive(err) {
		logger.Warn("标记 Goal 账号额度限制失败",
			"session_key", sessionKey,
			"round_id", roundID,
			"err", err,
		)
	}
}

// PersistGoalUsageWithRetry 以指数退避重试 settle，直至成功、用尽次数或 ctx 结束。
func PersistGoalUsageWithRetry(ctx context.Context, baseDelay time.Duration, settle func() bool) bool {
	for attempt := 0; attempt < GoalUsagePersistAttempts; attempt++ {
		if attempt > 0 && !WaitGoalUsagePersistRetry(ctx, baseDelay, attempt) {
			return false
		}
		if settle() {
			return true
		}
	}
	return false
}

// WaitGoalUsagePersistRetry 按尝试次数指数退避等待；ctx 结束时返回 false。
func WaitGoalUsagePersistRetry(ctx context.Context, baseDelay time.Duration, attempt int) bool {
	if baseDelay <= 0 {
		baseDelay = 20 * time.Millisecond
	}
	timer := time.NewTimer(baseDelay * time.Duration(1<<min(attempt-1, 4)))
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

// SafeDeliveryPolicy 只允许经认证 WebSocket adapter 受理的输入使用 guide 投递。
func SafeDeliveryPolicy(policy protocol.ChatDeliveryPolicy, trustedConfigurationContext bool) protocol.ChatDeliveryPolicy {
	policy = protocol.NormalizeChatDeliveryPolicy(string(policy))
	if !trustedConfigurationContext && policy == protocol.ChatDeliveryPolicyGuide {
		return protocol.ChatDeliveryPolicyQueue
	}
	return policy
}

// WithRuntimeDiagnosticsLogger 把 SDK stderr 与诊断事件接入宿主日志；诊断开关由 runtime 配置与环境共同决定。
func WithRuntimeDiagnosticsLogger(options agentclient.Options, logger *slog.Logger) agentclient.Options {
	diagnosticsEnabled := runtimectx.AgentSDKDiagnosticsEnabledForOptions(options)
	previousStderr := options.Callbacks.Stderr
	options.Callbacks.Stderr = func(line string) {
		normalizedLine := runtimectx.NormalizeRuntimeStderrLine(line)
		if previousStderr != nil {
			previousStderr(normalizedLine)
		}
		if diagnosticsEnabled {
			logger.Info("Agent SDK stderr", "stderr", normalizedLine)
		} else {
			logger.Debug("Agent SDK stderr", "stderr", normalizedLine)
		}
	}
	previousDiagnostics := options.Callbacks.Diagnostics
	options.Callbacks.Diagnostics = func(event agentclient.DiagnosticEvent) {
		if previousDiagnostics != nil {
			previousDiagnostics(event)
		}
		component := strings.TrimSpace(event.Component)
		eventName := strings.TrimSpace(event.Event)
		if diagnosticsEnabled {
			logger.Info("Agent SDK diagnostics",
				"component", component,
				"event", eventName,
				"attrs", clientopts.SanitizeRuntimeDiagnosticAttributes(event.Event, event.Attributes),
			)
			return
		}
		if clientopts.ShouldLogRuntimeStartupDiagnostic(event) {
			logger.Info("Agent SDK startup diagnostics",
				"component", component,
				"event", eventName,
				"attrs", clientopts.SanitizeRuntimeDiagnosticAttributes(event.Event, event.Attributes),
			)
			return
		}
		if clientopts.ShouldWarnRuntimeStartupDiagnostic(event) {
			logger.Warn("Agent SDK startup diagnostics",
				"component", component,
				"event", eventName,
				"attrs", clientopts.SanitizeRuntimeDiagnosticAttributes(event.Event, event.Attributes),
			)
		}
	}
	if !diagnosticsEnabled {
		return options
	}
	logger.Info("Agent SDK diagnostics 已启用",
		"diagnostics_env", runtimectx.AgentSDKDiagnosticsValueForOptions(options),
		"provider_debug_body", runtimectx.AgentSDKProviderDebugBodyValueForOptions(options),
	)
	return options
}

type goalContinuationFailureRecorder interface {
	RecordContinuationRuntimeFailure(context.Context, string, goalsvc.ContinuationRuntimeIdentity, string, ...int64) (*protocol.Goal, error)
}

// RecordGoalContinuationDispatchFailure 记录续跑在 runtime 启动前投递失败；
// 持久续跑计划走 RetryContinuationPlan，否则把同一 round 记为回执与审计 round。
func RecordGoalContinuationDispatchFailure(
	ctx context.Context,
	provider any,
	logger *slog.Logger,
	plan protocol.GoalContinuation,
	dispatchErr error,
) {
	if provider == nil || dispatchErr == nil {
		return
	}
	reason := strings.TrimSpace(dispatchErr.Error())
	if reason == "" {
		reason = "Goal continuation dispatch failed before runtime start"
	}
	var err error
	if durable, ok := provider.(DurableGoalContinuationLauncher); ok {
		err = durable.RetryContinuationPlan(ctx, plan, reason)
	} else if recorder, ok := provider.(goalContinuationFailureRecorder); ok {
		_, err = recorder.RecordContinuationRuntimeFailure(
			ctx,
			plan.Goal.ID,
			goalsvc.ContinuationRuntimeIdentity{ReceiptRoundID: plan.RoundID, AuditRoundID: plan.RoundID},
			reason,
			plan.Goal.ObjectiveRevision(),
		)
	}
	if err != nil && !goalsvc.IsExpectedMutationError(err) {
		logger.Warn("记录 Goal 续跑投递失败原因失败",
			"session_key", plan.Goal.SessionKey,
			"goal_id", plan.Goal.ID,
			"round_id", plan.RoundID,
			"err", err,
		)
	}
}

type goalUsageLimitByGoal interface {
	UsageLimitForGoal(context.Context, string, string, string) (*protocol.Goal, error)
}

// RecordGoalUsageLimit 在 runtime 报告用量上限后标记 Goal；有 Goal 绑定时按 Goal 标记，
// 否则按会话标记。Goal 不活跃时静默跳过。
func RecordGoalUsageLimit(
	ctx context.Context,
	provider any,
	logger *slog.Logger,
	sessionKey string,
	goalID string,
	roundID string,
	reason string,
) {
	goalID = strings.TrimSpace(goalID)
	var err error
	if byGoal, ok := provider.(goalUsageLimitByGoal); ok && goalID != "" {
		_, err = byGoal.UsageLimitForGoal(ctx, goalID, roundID, reason)
	} else if bySession, ok := provider.(goalUsageLimiter); ok {
		_, err = bySession.UsageLimitForSession(ctx, sessionKey, roundID, reason)
	}
	if err != nil && !goalsvc.IsInactive(err) {
		logger.Warn("标记 Goal usage limit 失败",
			"session_key", sessionKey,
			"goal_id", goalID,
			"round_id", roundID,
			"err", err,
		)
	}
}

// LogGoalMutationFailure 记录尽力型 Goal 变更失败；预期的并发推进错误不记录。
func LogGoalMutationFailure(logger *slog.Logger, message string, err error, sessionKey, goalID, roundID string, fields ...any) {
	if err == nil || goalsvc.IsExpectedMutationError(err) {
		return
	}
	attrs := append([]any{"session_key", sessionKey, "goal_id", goalID, "round_id", roundID}, fields...)
	logger.Warn(message, append(attrs, "err", err)...)
}

// RetryGoalUsage 以指数退避执行 op，最多 GoalUsagePersistAttempts 次；
// 返回首个成功结果、最后一次错误，或等待期间 ctx 结束的错误。
func RetryGoalUsage[T any](ctx context.Context, baseDelay time.Duration, op func() (T, error)) (T, error) {
	var (
		zero T
		err  error
	)
	for attempt := 0; attempt < GoalUsagePersistAttempts; attempt++ {
		if attempt > 0 && !WaitGoalUsagePersistRetry(ctx, baseDelay, attempt) {
			return zero, ctx.Err()
		}
		var result T
		if result, err = op(); err == nil {
			return result, nil
		}
	}
	return zero, err
}

// GoalUsageScopeBinder 由支持 durable from-now 用量边界的 Goal provider 实现。
type GoalUsageScopeBinder interface {
	BindUsageScopeFromNow(context.Context, protocol.GoalUsageScopeBinding) (protocol.GoalUsageScopeBindResult, error)
}

// BindGoalUsageScopeFromNow 建立 durable from-now 用量边界。ErrGoalInvalidState 表示
// provider 没有 durable scope 能力，按成功处理并沿用内存记账；其他错误必须阻止 Reset。
func BindGoalUsageScopeFromNow(
	ctx context.Context,
	binder GoalUsageScopeBinder,
	baseDelay time.Duration,
	binding protocol.GoalUsageScopeBinding,
) error {
	_, err := RetryGoalUsage(ctx, baseDelay, func() (struct{}, error) {
		_, bindErr := binder.BindUsageScopeFromNow(ctx, binding)
		if errors.Is(bindErr, goalsvc.ErrGoalInvalidState) {
			return struct{}{}, nil
		}
		return struct{}{}, bindErr
	})
	return err
}

type goalUsageRoundClaimer interface {
	ClaimUsageSourceRound(context.Context, protocol.GoalUsageSourceRoundClaim) (protocol.GoalUsageSourceResult, error)
}

// ClaimGoalUsageSourceRound 认领子任务用量 source round；provider 不支持认领时视为已完成。
func ClaimGoalUsageSourceRound(
	ctx context.Context,
	provider any,
	baseDelay time.Duration,
	claim protocol.GoalUsageSourceRoundClaim,
) bool {
	claimer, ok := provider.(goalUsageRoundClaimer)
	if !ok {
		return true
	}
	_, err := RetryGoalUsage(ctx, baseDelay, func() (protocol.GoalUsageSourceResult, error) {
		return claimer.ClaimUsageSourceRound(ctx, claim)
	})
	return err == nil
}

// RunGoalContinuation 为 sessionKey 准备下一轮 Goal 续跑计划并交给宿主 dispatch；
// 启动前失败会回写 Goal，预期的并发推进错误静默结束。
func RunGoalContinuation(
	ctx context.Context,
	provider any,
	logger *slog.Logger,
	sessionKey string,
	causedByRoundID string,
	shouldDefer func(protocol.GoalContinuation) bool,
	dispatch func(context.Context, protocol.GoalContinuation) error,
) {
	planner, ok := provider.(goalsvc.ContinuationPlanProvider)
	if !ok || sessionKey == "" {
		return
	}
	plan, err := goalsvc.PrepareContinuationForDispatch(ctx, planner, sessionKey, causedByRoundID, shouldDefer)
	if err != nil {
		LogGoalMutationFailure(logger, "准备 Goal 自动续跑失败", err, sessionKey, "", causedByRoundID)
		return
	}
	if plan == nil {
		return
	}
	if err := dispatch(ctx, *plan); err != nil && !goalsvc.IsExpectedMutationError(err) {
		RecordGoalContinuationDispatchFailure(ctx, provider, logger, *plan, err)
		LogGoalMutationFailure(logger, "启动 Goal 自动续跑失败", err, sessionKey, plan.Goal.ID, plan.RoundID)
	}
}

type goalCommandCreator interface {
	Create(context.Context, protocol.CreateGoalRequest) (*protocol.Goal, error)
}

// CreateGoalFromCommand 按 /goal 命令为 sessionKey 创建用户 Goal，不触发同轮续跑；
// leadAgentID 非空时它是 Room 的唯一 lead，返回的 Goal 必须携带同一 lead。
func CreateGoalFromCommand(
	ctx context.Context,
	provider any,
	request protocol.GoalCommandRequest,
	sessionKey string,
	roundID string,
	leadAgentID string,
) (protocol.Goal, error) {
	creator, ok := provider.(goalCommandCreator)
	if !ok {
		return protocol.Goal{}, errors.New("Goal service is unavailable")
	}
	replaceExisting := true
	if request.Options.ReplaceExisting != nil {
		replaceExisting = *request.Options.ReplaceExisting
	}
	item, err := creator.Create(goalsvc.WithActiveGoalContinuationSuppressed(ctx), protocol.CreateGoalRequest{
		SessionKey:      sessionKey,
		Objective:       request.Objective,
		TokenBudget:     request.Options.TokenBudget,
		ReplaceExisting: replaceExisting,
		CreatedBy:       "user",
		RoundID:         roundID,
		OwnerUserID:     authctx.OwnerUserID(ctx),
		RoomLeadAgentID: leadAgentID,
		Metadata:        request.Options.Metadata,
	})
	if err != nil {
		return protocol.Goal{}, err
	}
	if item == nil || strings.TrimSpace(item.ID) == "" {
		return protocol.Goal{}, errors.New("Goal service returned an invalid Goal")
	}
	if leadAgentID != "" && goalsvc.RoomLeadAgentID(*item) != leadAgentID {
		return protocol.Goal{}, errors.New("Goal service returned inconsistent Room command state")
	}
	return *item, nil
}

type goalUsageDeltaRecorder interface {
	RecordUsageForSession(context.Context, string, protocol.GoalUsage, string) (*protocol.Goal, error)
	RecordUsageForGoal(context.Context, string, protocol.GoalUsage, string) (*protocol.Goal, error)
}

// RecordGoalUsageDelta 把用量增量记到 goalID；goalID 为空时记到 sessionKey 的当前 Goal。
// 返回更新后的 Goal 与是否无错误；Goal 不存在不算失败也不记录日志。
func RecordGoalUsageDelta(
	ctx context.Context,
	provider any,
	logger *slog.Logger,
	sessionKey string,
	goalID string,
	roundID string,
	usage protocol.GoalUsage,
) (*protocol.Goal, bool) {
	recorder, ok := provider.(goalUsageDeltaRecorder)
	if !ok || usage.IsZero() {
		return nil, false
	}
	var (
		updated *protocol.Goal
		err     error
	)
	if goalID != "" {
		updated, err = recorder.RecordUsageForGoal(ctx, goalID, usage, roundID)
	} else {
		updated, err = recorder.RecordUsageForSession(ctx, sessionKey, usage, roundID)
	}
	if err != nil && !goalsvc.IsAbsent(err) {
		logger.Warn("记录 Goal usage 失败", "session_key", sessionKey, "goal_id", goalID, "round_id", roundID, "err", err)
	}
	if err != nil || updated == nil {
		return nil, err == nil
	}
	return updated, true
}

// GoalUsageFinalizationProvider 由支持 durable 用量终态冻结的 Goal provider 实现。
type GoalUsageFinalizationProvider interface {
	UsageByGoalID(context.Context, string) (*protocol.GoalUsageReport, error)
	FinalizeUsageForGoal(context.Context, string, protocol.GoalUsage, string) (*protocol.Goal, error)
}

// GoalUsageParentRecorder 由支持 durable parent 用量账本的 Goal provider 实现。
type GoalUsageParentRecorder interface {
	RecordUsageParentSnapshot(context.Context, protocol.GoalUsageParentSnapshot) (protocol.GoalUsageParentResult, error)
}

// GoalUsageSourceRecorder 由支持 durable child 用量快照的 Goal provider 实现。
type GoalUsageSourceRecorder interface {
	RecordUsageSourceSnapshot(context.Context, protocol.GoalUsageSourceSnapshot) (protocol.GoalUsageSourceResult, error)
}

// GoalAccountingCallbacks 聚合单轮 Goal 记账回调，避免 DM 与 Room 重复 6 组注册/反注册。
type GoalAccountingCallbacks struct {
	Identity    func() string
	Flush       func(context.Context) error
	Clear       func()
	Finalize    func() bool
	Activate    func(context.Context, string) error
	CreateGuard func() bool
}

// RegisterGoalAccounting 统一注册单轮 Goal 记账回调并返回对称清理函数。
func (h *Host) RegisterGoalAccounting(sessionKey, roundID, scopeRoundID string, cb GoalAccountingCallbacks) func() {
	if h == nil || h.Runtime == nil || sessionKey == "" || roundID == "" {
		return func() {}
	}
	h.Runtime.RegisterGoalAccountingIdentity(sessionKey, roundID, cb.Identity)
	h.Runtime.RegisterGoalAccountingFlush(sessionKey, roundID, cb.Flush)
	h.Runtime.RegisterGoalAccountingClear(sessionKey, roundID, cb.Clear)
	h.Runtime.RegisterGoalAccountingFinalize(sessionKey, roundID, cb.Finalize)
	h.Runtime.RegisterGoalAccountingActivate(sessionKey, roundID, cb.Activate)
	h.Runtime.RegisterGoalAccountingCreateGuard(sessionKey, roundID, scopeRoundID, cb.CreateGuard)
	return func() {
		h.Runtime.RegisterGoalAccountingFlush(sessionKey, roundID, nil)
		h.Runtime.RegisterGoalAccountingIdentity(sessionKey, roundID, nil)
		h.Runtime.RegisterGoalAccountingClear(sessionKey, roundID, nil)
		h.Runtime.RegisterGoalAccountingFinalize(sessionKey, roundID, nil)
		h.Runtime.RegisterGoalAccountingActivate(sessionKey, roundID, nil)
		h.Runtime.RegisterGoalAccountingCreateGuard(sessionKey, roundID, "", nil)
	}
}

// PrepareGoalUsageDelta 统一计算本轮增量用量；有累加器时委托累加器，否则按快照直出。
func PrepareGoalUsageDelta(acc *goalsvc.RuntimeUsageAccumulator, snapshot goalsvc.RuntimeUsageSnapshot) (protocol.GoalUsage, bool) {
	if acc != nil {
		return acc.PrepareDelta(snapshot)
	}
	usage := snapshot.Usage
	usage.RuntimeSeconds = snapshot.ElapsedSeconds
	return usage, !usage.IsZero()
}

// BuildSubagentUsageSourceSnapshot 构造统一的 nxs 子任务 durable 用量快照。
func BuildSubagentUsageSourceSnapshot(
	ownerUserID, runtimeSessionKey, taskID, goalID, goalSessionKey, roundID, scopeRoundID string,
	observation goalsvc.SubagentUsageObservation,
) protocol.GoalUsageSourceSnapshot {
	return protocol.GoalUsageSourceSnapshot{
		OwnerUserID:            ownerUserID,
		RuntimeSessionKey:      runtimeSessionKey,
		SourceKind:             protocol.GoalUsageSourceKindNXSTask,
		SourceID:               strings.TrimSpace(taskID),
		CumulativeActualTokens: observation.CumulativeTotal,
		EvidenceRequired:       true,
		Terminal:               observation.Terminal,
		TokenUsageObserved:     observation.TerminalTokenUsageObserved,
		GoalID:                 strings.TrimSpace(goalID),
		GoalSessionKey:         goalSessionKey,
		RoundID:                roundID,
		ScopeRoundID:           scopeRoundID,
		ObservedAt:             observation.ObservedAt,
	}
}

// GoalContinuationSettlementOutcome 描述 DM 或 Room 一轮结束时结算 Goal 续跑所需的全部事实。
type GoalContinuationSettlementOutcome struct {
	SessionKey             string
	GoalID                 string
	Identity               goalsvc.ContinuationRuntimeIdentity
	ObjectiveRevision      int64
	Purpose                string
	UserStopped            bool
	ExplicitlyStopped      bool
	Result                 exec.RoundExecutionResult
	FinalAssistant         protocol.Message
	HasCompletionCandidate bool
	HasToolProgress        bool
	HasPendingWork         bool
	LogPrefix              string
}

type goalContinuationSettlementProvider interface {
	RecordContinuationRuntimeFailure(context.Context, string, goalsvc.ContinuationRuntimeIdentity, string, ...int64) (*protocol.Goal, error)
	RecordContinuationUserStop(context.Context, string, goalsvc.ContinuationRuntimeIdentity, ...int64) (*protocol.Goal, error)
	RecordGoalActivity(context.Context, string, string, ...int64) (*protocol.Goal, error)
}

type goalContinuationProgressByIdentity interface {
	RecordContinuationRuntimeProgress(context.Context, string, goalsvc.ContinuationRuntimeIdentity, bool, ...int64) (*protocol.Goal, error)
}

type goalContinuationProgressByRound interface {
	RecordContinuationProgress(context.Context, string, string, bool, ...int64) (*protocol.Goal, error)
}

type goalCompletionMissByIdentity interface {
	RecordContinuationRuntimeCompletionCommandMiss(context.Context, string, goalsvc.ContinuationRuntimeIdentity, string, ...int64) (*protocol.Goal, error)
}

type goalCompletionMissByRound interface {
	RecordCompletionCommandMiss(context.Context, string, string, string, ...int64) (*protocol.Goal, error)
}

// SettleGoalContinuationOutcome 统一结算 DM/Room 轮次结束后的 Goal 续跑状态（用户停止、宿主停止、错误、活动、漏调完成命令、进展）。
func SettleGoalContinuationOutcome(
	ctx context.Context,
	provider any,
	logger *slog.Logger,
	o GoalContinuationSettlementOutcome,
) {
	p, ok := provider.(goalContinuationSettlementProvider)
	if !ok || strings.TrimSpace(o.GoalID) == "" {
		return
	}
	logFail := func(msg string, err error, fields ...any) {
		LogGoalMutationFailure(logger, msg, err, o.SessionKey, o.GoalID, o.Identity.AuditRoundID, fields...)
	}
	if o.UserStopped {
		_, err := p.RecordContinuationUserStop(ctx, o.GoalID, o.Identity, o.ObjectiveRevision)
		logFail("记录用户停止 "+o.LogPrefix+"Goal 续跑失败", err)
		return
	}
	if o.ExplicitlyStopped {
		if o.Purpose == "goal_continuation" {
			err := SettleGoalContinuationAfterRuntime(ctx, provider, o.GoalID, o.Identity.ReceiptRoundID, o.ObjectiveRevision)
			logFail("结算已中断 "+o.LogPrefix+"Goal 续跑回执失败", err)
		}
		return
	}
	if o.Purpose == "goal_continuation" && o.Result.TerminalStatus == "error" {
		reason := textutil.FirstNonEmpty(
			strings.TrimSpace(o.Result.ErrorMessage),
			messageutil.ExtractAssistantDisplayText(o.FinalAssistant),
			"Goal continuation runtime failed",
		)
		_, err := p.RecordContinuationRuntimeFailure(ctx, o.GoalID, o.Identity, reason, o.ObjectiveRevision)
		logFail("记录 "+o.LogPrefix+"Goal 续跑失败原因失败", err)
		return
	}
	if o.Purpose != "goal_continuation" {
		_, err := p.RecordGoalActivity(ctx, o.GoalID, o.Identity.AuditRoundID, o.ObjectiveRevision)
		logFail("记录 "+o.LogPrefix+"Goal 显式活动失败", err)
		return
	}
	if messageutil.AssistantMissedGoalCompletionCommand(o.FinalAssistant, o.HasCompletionCandidate) {
		const reason = "assistant claimed goal completion without an applied nexus.command update_goal receipt"
		var err error
		if byID, ok := provider.(goalCompletionMissByIdentity); ok {
			_, err = byID.RecordContinuationRuntimeCompletionCommandMiss(ctx, o.GoalID, o.Identity, reason, o.ObjectiveRevision)
		} else if byRound, ok := provider.(goalCompletionMissByRound); ok {
			_, err = byRound.RecordCompletionCommandMiss(ctx, o.GoalID, o.Identity.AuditRoundID, reason, o.ObjectiveRevision)
		}
		logFail("记录 "+o.LogPrefix+"Goal 完成命令漏调用失败", err)
		return
	}
	if !o.HasToolProgress && o.HasPendingWork {
		err := SettleGoalContinuationAfterRuntime(ctx, provider, o.GoalID, o.Identity.ReceiptRoundID, o.ObjectiveRevision)
		logFail("结算已启动 "+o.LogPrefix+"Goal 续跑回执失败", err)
		return
	}
	var err error
	if byID, ok := provider.(goalContinuationProgressByIdentity); ok {
		_, err = byID.RecordContinuationRuntimeProgress(ctx, o.GoalID, o.Identity, o.HasToolProgress, o.ObjectiveRevision)
	} else if byRound, ok := provider.(goalContinuationProgressByRound); ok {
		_, err = byRound.RecordContinuationProgress(ctx, o.GoalID, o.Identity.AuditRoundID, o.HasToolProgress, o.ObjectiveRevision)
	}
	logFail("记录 "+o.LogPrefix+"Goal 续跑进展失败", err, "progressed", o.HasToolProgress)
}

// SettleGoalInterruptedOutcome 统一处理宿主取消 DM round 或 Room slot 时的 Goal 收口。
func SettleGoalInterruptedOutcome(
	ctx context.Context,
	provider any,
	logger *slog.Logger,
	sessionKey, goalID string,
	identity goalsvc.ContinuationRuntimeIdentity,
	objectiveRevision int64,
	purpose string,
	userStopped bool,
	logPrefix string,
) {
	SettleGoalContinuationOutcome(ctx, provider, logger, GoalContinuationSettlementOutcome{
		SessionKey:        sessionKey,
		GoalID:            goalID,
		Identity:          identity,
		ObjectiveRevision: objectiveRevision,
		Purpose:           purpose,
		UserStopped:       userStopped,
		ExplicitlyStopped: true,
		LogPrefix:         logPrefix,
	})
}

const (
	subagentUsageRetryInitialDelay = 320 * time.Millisecond
	subagentUsageRetryMaxDelay     = 5 * time.Second
)

// SubagentUsageRetryDelay 计算子任务用量后台重试的下一次退避间隔。
func SubagentUsageRetryDelay(baseDelay, current time.Duration) time.Duration {
	if current > 0 {
		return min(current*2, subagentUsageRetryMaxDelay)
	}
	if baseDelay > 0 {
		return baseDelay
	}
	return subagentUsageRetryInitialDelay
}

// FlushGoalUsageCheckpoint 把 round 中途的用量快照作为非 terminal 检查点落库；
// 结算边界即使没有增量也必须执行一次。
func FlushGoalUsageCheckpoint(
	ctx context.Context,
	snapshot goalsvc.RuntimeUsageSnapshot,
	hasSnapshot bool,
	record func(context.Context, goalsvc.RuntimeUsageSnapshot) bool,
	errMsg string,
) error {
	settlementBoundary := goalsvc.RuntimeUsageSettlementBoundary(ctx)
	if !hasSnapshot && !settlementBoundary {
		return nil
	}
	// 外部 Goal mutation 的 flush 是中途检查点，不是 provider terminal，
	// estimated actual 必须等待真正终态以便 exact total 向下校准。
	snapshot.Terminal = false
	snapshot.SettlementBoundary = settlementBoundary
	if record(ctx, snapshot) {
		return nil
	}
	return errors.New(errMsg)
}

type goalRuntimeContextReader interface {
	RuntimeContext(context.Context, string) (string, *protocol.Goal, error)
}

// LookupModelCreatedGoal 读取模型在当前轮次刚创建的 Goal；不存在时返回 nil 且不记录告警。
func LookupModelCreatedGoal(
	ctx context.Context,
	provider any,
	logger *slog.Logger,
	sessionKey string,
	roundID string,
	logMsg string,
) *protocol.Goal {
	reader, ok := provider.(goalRuntimeContextReader)
	if !ok {
		return nil
	}
	_, goal, err := reader.RuntimeContext(ctx, sessionKey)
	if err != nil {
		if !goalsvc.IsAbsent(err) {
			logger.Warn(logMsg, "session_key", sessionKey, "round_id", roundID, "err", err)
		}
		return nil
	}
	if goal == nil || strings.TrimSpace(goal.ID) == "" {
		return nil
	}
	return goal
}

// RecordSubagentGoalUsageFallback 在无 durable source ledger 的测试/非 SQL provider 上按 runtime delta 记账。
func RecordSubagentGoalUsageFallback(
	ctx context.Context,
	rt *runtimectx.Manager,
	runtimeSessionKey string,
	observations []SubagentUsageSettlement,
	attributed bool,
	recordDelta func(context.Context, protocol.GoalUsage),
) []SubagentUsageSettlement {
	settled := make([]SubagentUsageSettlement, 0, len(observations))
	for _, child := range observations {
		if rt != nil {
			delta := rt.ObserveSubagentUsage(runtimeSessionKey, child.TaskID, child.Observation.CumulativeTotal)
			if delta > 0 && attributed && recordDelta != nil {
				recordDelta(ctx, protocol.GoalUsage{ActualTotalTokens: delta})
			}
		}
		settled = append(settled, SubagentUsageSettlement{
			TaskID:      child.TaskID,
			Observation: child.Observation,
		})
	}
	return settled
}

// ObserveAssistantGoalReceipts 处理 assistant 消息携带的 Execution/Goal 命令回执。
func (h *Host) ObserveAssistantGoalReceipts(
	receipts []nexusmcp.CommandReceipt,
	actor *orchestrationsvc.ActorContext,
	goalsPresent bool,
	ignored bool,
	state *GoalRoundState,
) (hasCreate, hasUpdate, trackGoal bool) {
	if actor != nil && nexusmcp.HasDomain(receipts, command.DomainExecution) {
		h.ExecutionObserver().ObserveCommandReceipts(*actor, receipts)
	}
	if !goalsPresent || ignored {
		return false, false, false
	}
	state.RememberGoalToolProgress(nexusmcp.HasGoalProgress(receipts))
	hasCreate = nexusmcp.HasAppliedOperation(receipts, command.DomainGoal, command.GoalOperationCreate)
	hasUpdate = nexusmcp.HasAppliedOperation(receipts, command.DomainGoal, command.GoalOperationUpdate)
	return hasCreate, hasUpdate, true
}

// GoalSetMetadataStrings 返回 /goal 设置记录的字符串元数据（供 DM round marker 使用）。
func GoalSetMetadataStrings(item protocol.Goal) map[string]string {
	return map[string]string{
		"subtype":                 "goal_set",
		"goal_id":                 item.ID,
		"goal_objective_revision": strconv.FormatInt(item.ObjectiveRevision(), 10),
	}
}

// GoalSetMetadata 返回 /goal 设置记录的通用元数据（供 Room 控制消息使用）。
func GoalSetMetadata(item protocol.Goal) map[string]any {
	return map[string]any{
		"subtype":                 "goal_set",
		"goal_id":                 item.ID,
		"goal_objective_revision": strconv.FormatInt(item.ObjectiveRevision(), 10),
	}
}
