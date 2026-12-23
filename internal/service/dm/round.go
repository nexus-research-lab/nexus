// INPUT: 已准备的 DM round、runtime 消息、工具面指纹与终态结果。
// OUTPUT: durable 历史、内部轮次的维护策略、SDK session 工具面基线、ACK 门控的引导确认、Goal 结算、用户队列优先的后续派发，以及承接 runtime 自唤醒 turn 的免 query 执行。
// POS: DM 单轮执行生命周期的主状态机。
package dm

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	sdkhook "github.com/nexus-research-lab/nexus-agent-sdk-bridge/hook"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	sdkprotocol "github.com/nexus-research-lab/nexus-agent-sdk-bridge/protocol"
	dmdomain "github.com/nexus-research-lab/nexus/internal/chat/dm"
	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	messagepkg "github.com/nexus-research-lab/nexus/internal/message"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	"github.com/nexus-research-lab/nexus/internal/runtime/exec"
	permissionctx "github.com/nexus-research-lab/nexus/internal/runtime/permission"
	conversationsvc "github.com/nexus-research-lab/nexus/internal/service/conversation"
	goalsvc "github.com/nexus-research-lab/nexus/internal/service/goal"
	"github.com/nexus-research-lab/nexus/internal/service/orchestration"
	"github.com/nexus-research-lab/nexus/internal/service/runtimehost"
	usagesvc "github.com/nexus-research-lab/nexus/internal/service/usage"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

type roundRunner struct {
	// GoalRoundState 是与 DM/Room 共用的每轮 Goal 状态；其 Mu 保护全部 Goal 字段。
	runtimehost.GoalRoundState
	service                     *Service
	workspacePath               string
	session                     protocol.Session
	agent                       *protocol.Agent
	sessionKey                  string
	connectorContext            string
	roundID                     string
	agentRoundID                string
	userMessageID               string
	clientRequestID             string
	content                     string
	runtimeContent              conversationsvc.RuntimeContent
	atomicInput                 bool
	recoveryContext             []runtimectx.ContextualInputBlock
	client                      runtimectx.Client
	runtimeKind                 string
	runtimeProvider             string
	runtimeModel                string
	toolSurfaceFingerprint      string
	forkSourceSessionID         string
	ownerUserID                 string
	mapper                      *dmdomain.MessageMapper
	inputOptions                sdkprotocol.OutboundMessageOptions
	internal                    bool
	executionOrigin             string
	deferredAssistant           *DeferredAssistantHooks
	trustedExternalInteractive  bool
	externalReplyTarget         *ExternalReplyTarget
	executionID                 string
	goalObjectiveRevision       *atomic.Int64
	responsibilityState         *runtimectx.ResponsibilityAuthorityState
	sdkSessionIdentity          *runtimectx.SDKSessionIdentityState
	commandReceipts             *nexusmcp.CommandReceiptState
	subagentCommandAuthority    *bool
	goalUsageBindingMu          sync.Mutex
	automationRun               *protocol.AutomationRunContext
	goalTerminalUsageSnapshot   goalsvc.RuntimeUsageSnapshot
	goalTerminalUsageVersion    uint64
	goalTerminalUsagePending    bool
	goalTokenUsageObserved      bool
	subagentParentTerminal      string
	subagentPostRoundDispatched bool
	postRoundDispatchHook       func()
	permissionMode              sdkpermission.Mode
	vision                      bool
	permissionHandler           sdkpermission.Handler
	deferredRuntimeMessageUUIDs []string
	// runtimeWake 非空表示本轮承接 runtime 自行开启的 turn，不发送 query。
	runtimeWake *runtimeWakeStart
	// inbox 非空即主窗口轮次；inboxEventIDs 是起轮批次，轮末补记 consumed。
	inbox         *residentTarget
	inboxEventIDs []string
	// idleWakeTrigger 由本轮结束后的 idle drain 写入，受 Mu 保护。
	idleWakeTrigger messagepkg.RuntimeWakeTrigger

	// goalUsageRetryBaseDelay 为零时使用生产退避；测试只调整时钟尺度。
	goalUsageRetryBaseDelay time.Duration
	// externalTypingDelay 为零时使用外部通道的产品延迟。
	externalTypingDelay time.Duration
}

func (r *roundRunner) run(ctx context.Context) {
	defer r.service.Runtime.MarkRoundFinished(r.sessionKey, r.roundID)
	defer r.service.clearPendingInputQueueGuidance(r.sessionKey, r.roundID)
	logger := r.service.LoggerFor(ctx).With(
		"session_key", r.sessionKey,
		"agent_id", r.agent.AgentID,
		"round_id", r.roundID,
	)
	logger.Info("开始执行 DM round")
	ownerCtx := runtimehost.ContextWithExactOwner(context.Background(), r.ownerUserID)
	stopTyping := r.startExternalReplyTyping(ownerCtx)
	defer stopTyping()
	result, err := r.executeRound(ctx, logger)
	if r.explicitlyStoppedRound() {
		r.stopRoundSubagents()
	}
	if err != nil {
		if errors.Is(err, exec.ErrRoundInterrupted) {
			r.finishInterrupted(result, r.service.Runtime.GetInterruptReason(r.sessionKey, r.roundID))
			return
		}
		r.failRound(result, err)
		return
	}
	if r.deferredAssistant != nil {
		r.finishDeferredAssistant(result)
		return
	}
	if result.TerminalStatus == "finished" && (result.ResultSubtype == "" || result.ResultSubtype == "success") {
		if err := r.confirmInputQueueGuidanceFallback(context.Background()); err != nil {
			r.failRound(result, err)
			return
		}
	}

	logger.Info("DM round 结束",
		"status", result.TerminalStatus,
		"result_subtype", result.ResultSubtype,
		"error_message", strings.TrimSpace(result.ErrorMessage),
	)
	workStatus := protocol.WorkAttemptStatusSucceeded
	if result.TerminalStatus == "error" {
		workStatus = protocol.WorkAttemptStatusFailed
	}
	if result.TerminalStatus == "interrupted" {
		workStatus = protocol.WorkAttemptStatusInterrupted
	}
	r.finishWorkAttempts(workStatus, result.ErrorMessage)
	finalAssistant := r.mapper.LastAssistantMessage()
	if result.CompletedByAssistant {
		r.deliverExternalAssistantReply(ownerCtx, finalAssistant)
		r.RememberGoalCompletionAssistant(finalAssistant)
		r.persistGoalCompletionReceipt(context.Background(), false)
	}
	r.recordGoalUsageLimit(result)
	r.recordGoalContinuationProgress(result)
	r.finalizeGoalUsage(context.Background(), result, finalAssistant)
	if result.CompletedByAssistant {
		r.RecordTerminalAssistantUsage(finalAssistant, r.writeUsage)
	}
	r.service.Runtime.MarkRoundTerminal(r.sessionKey, r.roundID)
	r.scheduleMainWindowEcho(result)
	if result.CompletedByAssistant {
		r.reportThreadRound(finalAssistant)
	} else {
		r.reportThreadRound(nil)
	}
	r.service.broadcastEventWithTimeout(
		context.Background(),
		r.sessionKey,
		terminalRoundStatusEvent(r, result),
	)
	r.service.broadcastSessionStatus(context.Background(), r.sessionKey)
	// 指标查询不能阻挡已确认的完成事件；同步保存仍在本轮内完成，避免旧轮次覆盖新快照。
	r.broadcastContextUsage()
	r.refreshSessionMetaAfterRoundFinished()
	if r.service.Runtime.HasSubagentHistory(r.sessionKey) {
		r.startIdleSubagentNotificationDrain()
	}
	r.markSubagentParentTerminal(subagentParentTerminalNormal)
	if r.HasRunningSubagentTask() {
		return
	}
	r.dispatchPostRoundWorkAfterSubagents()
}

// terminalRoundStatusEvent 把 SDK 已经返回的终态统一投影成 round_status。
// result 终态可能是正常的 result 消息，也可能是 runtime 自己生成的错误结果；
// 后者不能只依赖瞬时 error 事件，否则客户端错过事件后就只剩“已停止”状态。
func terminalRoundStatusEvent(r *roundRunner, result exec.RoundExecutionResult) protocol.EventMessage {
	if r == nil {
		return protocol.NewRoundStatusEvent("", "", result.TerminalStatus, result.ResultSubtype)
	}
	var event protocol.EventMessage
	if result.TerminalStatus == "error" || result.ResultSubtype == "error" {
		event = protocol.NewRoundStatusErrorEvent(r.sessionKey, r.roundID, result.ErrorMessage)
		if result.UsageLimitReached || protocol.IsProviderTokenLimitError(result.ErrorMessage) {
			protocol.WithConversationFailureCode(event, protocol.ConversationFailureUsageLimited)
		}
	} else {
		event = protocol.NewRoundStatusEvent(r.sessionKey, r.roundID, result.TerminalStatus, result.ResultSubtype)
	}
	if r.agent != nil {
		event.AgentID = r.agent.AgentID
	}
	event.RoundID = r.roundID
	event.AgentRoundID = r.agentRoundID
	return event
}

func (r *roundRunner) executeRound(
	ctx context.Context,
	logger *slog.Logger,
) (exec.RoundExecutionResult, error) {
	contextualInputs := r.contextualInputs()
	if screen := r.desktopAssistScreen(ctx, logger); screen != nil {
		contextualInputs = append(contextualInputs, *screen)
	}
	return r.service.ExecuteAgentRound(ctx, runtimehost.AgentRound{
		Actor:             r.orchestrationActor,
		RuntimeSessionKey: r.sessionKey,
		HookRoundID:       r.roundID,
		AgentRoundID:      r.agentRoundID,
		Client:            r.client,
		Mapper:            runtimehost.RoundMapper{EventMapper: r.mapper.EventMapper},
		Content:           r.runtimeContent.Payload(),
		AtomicInput:       r.atomicInput,
		ContextualInputs:  contextualInputs,
		InputOptions:      r.runtimeInputOptions(),
		ResumeRuntimeTurn: r.runtimeWake != nil,
		InitialMessages:   r.runtimeWakeInitialMessages(),
		InterruptReason: func() string {
			return r.service.Runtime.GetInterruptReason(r.sessionKey, r.roundID)
		},
		ObserveMessage: r.observeRuntimeMessage,
		SyncSessionID: func(sessionID string) error {
			if sourceSessionID := r.forkSourceSessionID; sourceSessionID != "" &&
				strings.TrimSpace(sessionID) == sourceSessionID {
				return errors.New("runtime fork 仍返回 source SDK session")
			}
			updatedSession, syncErr := r.service.syncSDKSessionIDForOwner(
				ctx,
				r.ownerUserID,
				r.workspacePath,
				r.session,
				sessionID,
				r.runtimeKind,
				r.runtimeProvider,
				r.runtimeModel,
				r.toolSurfaceFingerprint,
			)
			if syncErr != nil {
				return syncErr
			}
			r.session = updatedSession
			if r.sdkSessionIdentity != nil {
				r.sdkSessionIdentity.Set(sessionID)
			}
			if forkSessionStateCommitted(r.session, sessionID, r.toolSurfaceFingerprint) {
				r.forkSourceSessionID = ""
			}
			return nil
		},
		HandleDurableMessage: r.handleDurableMessage,
		EmitEvent: func(event protocol.EventMessage) error {
			if r.deferredAssistant != nil {
				return nil
			}
			r.service.broadcastEventWithTimeout(context.Background(), r.sessionKey, event)
			return nil
		},
		ForkPending:  func() bool { return r.forkSourceSessionID != "" },
		Logger:       logger,
		StreamLogger: logger,
	})
}

func (r *roundRunner) orchestrationActor() orchestration.ActorContext {
	agentID := strings.TrimSpace(r.session.AgentID)
	if r.agent != nil {
		agentID = strings.TrimSpace(r.agent.AgentID)
	}
	actor := orchestration.ActorContext{
		OwnerUserID:              r.ownerUserID,
		SessionKey:               r.sessionKey,
		ExecutionID:              r.executionID,
		GoalID:                   strings.TrimSpace(r.IDForUsage),
		GoalObjectiveRevision:    r.currentGoalObjectiveRevision(),
		AgentID:                  agentID,
		Role:                     orchestration.ExecutionActorCoordinator,
		ActorKind:                protocol.ExecutionActorAgent,
		ScopeKind:                protocol.ExecutionScopeDM,
		RootRoundID:              r.roundID,
		RuntimeRoundID:           r.roundID,
		AgentRoundID:             r.agentRoundID,
		PlanMode:                 r.permissionMode == sdkpermission.ModePlan,
		SubagentCommandAuthority: r.subagentCommandAuthority,
	}
	if r.responsibilityState != nil {
		if snapshot, ok := r.responsibilityState.Load(); ok {
			if executionID := strings.TrimSpace(snapshot.ExecutionID); executionID != "" {
				actor.ExecutionID = executionID
			}
			if goalID := strings.TrimSpace(snapshot.GoalID); goalID != "" {
				actor.GoalID = goalID
			}
			actor.GoalObjectiveRevision = snapshot.ObjectiveRevision
			actor.WorkBinding = snapshot.WorkBinding
			actor.ReviewBinding = snapshot.ReviewBinding
			if snapshot.WorkBinding != nil || snapshot.ReviewBinding != nil {
				actor.Role = orchestration.ExecutionActorMember
			}
		}
	}
	return actor
}

// runtimeInputOptions 把产品包装前的真实用户文本单独交给原生 Recall。
func (r *roundRunner) runtimeInputOptions() sdkprotocol.OutboundMessageOptions {
	if r == nil {
		return sdkprotocol.OutboundMessageOptions{}
	}
	options := runtimectx.RuntimeInputOptionsForPurpose(r.inputOptions, "goal_continuation")
	options.RecallQuery = ""
	// Match Room internal rounds: host bookkeeping and recovery instructions
	// must not trigger another model round to extract personal memories.
	if r.internal && runtimectx.SupportsMessageExecutionPolicy(r.client) {
		options.SkipAutoMemory = true
	}
	if r.deferredAssistant != nil {
		options.MessageUUID = strings.TrimSpace(r.userMessageID)
	}
	if r.internal || r.atomicInput || options.Meta || options.Synthetic || options.HiddenFromUser {
		return options
	}
	options.RecallQuery = r.content
	return options
}

// observeRuntimeMessage 在映射前收取 input_consumed：运行中输入只由主窗口 inbox 发送，回执即确认对应事件。
func (r *roundRunner) observeRuntimeMessage(incoming sdkprotocol.ReceivedMessage) {
	if r.inbox != nil && incoming.System != nil && incoming.System.InputConsumed != nil {
		r.service.confirmMainInboxInputs(*r.inbox, r.roundID, incoming.System.InputConsumed.InputIDs)
	}
	r.observeDeferredRuntimeMessage(incoming)
}

func (r *roundRunner) observeDeferredRuntimeMessage(incoming sdkprotocol.ReceivedMessage) {
	if r == nil || r.deferredAssistant == nil {
		return
	}
	if uuid := strings.TrimSpace(incoming.UUID); uuid != "" {
		r.deferredRuntimeMessageUUIDs = append(r.deferredRuntimeMessageUUIDs, uuid)
	}
}

func (r *roundRunner) handleDurableMessage(message protocol.Message) error {
	role := protocol.MessageRole(message)
	if r.deferredAssistant != nil {
		if role == "result" {
			r.RecordResultUsage(message, r.writeUsage)
		}
		return nil
	}
	if runtimehost.ConfirmsGuidance(message) {
		if err := r.confirmInputQueueGuidanceFallback(context.Background()); err != nil {
			return err
		}
	}
	r.annotateSubagentTaskRuntimeKind(message)
	if err := r.persistMessage(message); err != nil {
		return err
	}
	r.service.ExecutionObserver().ObserveArtifacts(r.orchestrationActor(), message)
	settledSubagentUsage := r.recordSubagentGoalUsage(context.Background(), message)
	r.rememberSubagentTaskMessage(message)
	for _, settled := range settledSubagentUsage {
		r.ClearSubagentUsagePending(settled.TaskID, settled.Observation)
	}
	r.RememberGoalAssistantMessage(message)
	r.recordGoalUsageFromAssistantMessage(message)
	if message["role"] == "assistant" {
		roomID, conversationID := dmRoomPermissionRoute(r.sessionKey, r.session)
		r.service.Permission.BindSessionRoute(r.sessionKey, permissionctx.RouteContext{
			DispatchSessionKey: r.sessionKey,
			RoomID:             roomID,
			ConversationID:     conversationID,
			AgentID:            r.agent.AgentID,
			MessageID:          textutil.AnyString(message["message_id"]),
			RoundID:            r.roundID,
			AgentRoundID:       r.agentRoundID,
		})
	}
	return nil
}

func (r *roundRunner) confirmInputQueueGuidance(ctx context.Context) error {
	return r.service.confirmPendingInputQueueGuidance(ctx, r.sessionKey, workspacestore.InputQueueLocation{
		OwnerUserID:   r.ownerUserID,
		Scope:         protocol.InputQueueScopeDM,
		WorkspacePath: r.workspacePath,
		SessionKey:    r.sessionKey,
	}, r.roundID, nil)
}

func (r *roundRunner) confirmInputQueueGuidanceFallback(ctx context.Context) error {
	if r.service.Runtime != nil && r.service.Runtime.SupportsHookResponseAck(r.sessionKey) {
		return nil
	}
	return r.confirmInputQueueGuidance(ctx)
}

func (r *roundRunner) dispatchNextInputQueueItem() {
	location := workspacestore.InputQueueLocation{
		OwnerUserID:   r.ownerUserID,
		Scope:         protocol.InputQueueScopeDM,
		WorkspacePath: r.workspacePath,
		SessionKey:    r.sessionKey,
	}
	r.service.StartSessionBackgroundTask(r.sessionKey, r.ownerUserID, func(ctx context.Context) {
		// 失败、中断与延迟提交的轮次同样要退回主窗口未确认的注入并接续积压。
		if r.inbox != nil {
			r.finishMainInboxRound(ctx)
			return
		}
		r.service.releaseUndeliveredInputQueueGuidance(ctx, r.sessionKey, location, r.roundID)
		r.service.dispatchNextInputQueueItemAtLocation(ctx, r.sessionKey, r.agent.AgentID, location)
	})
}

func (r *roundRunner) dispatchPostRoundWork() {
	if r.postRoundDispatchHook != nil {
		r.postRoundDispatchHook()
		return
	}
	location := workspacestore.InputQueueLocation{
		OwnerUserID:   r.ownerUserID,
		Scope:         protocol.InputQueueScopeDM,
		WorkspacePath: r.workspacePath,
		SessionKey:    r.sessionKey,
	}
	r.service.StartSessionBackgroundTask(r.sessionKey, r.ownerUserID, func(ctx context.Context) {
		// 待处理输入（主窗口 inbox，或其他 DM 的 JSONL 队列）优先于 Goal 续跑。
		if r.inbox != nil {
			if r.finishMainInboxRound(ctx) {
				return
			}
		} else {
			r.service.releaseUndeliveredInputQueueGuidance(ctx, r.sessionKey, location, r.roundID)
			if r.service.dispatchNextInputQueueItemAtLocation(ctx, r.sessionKey, r.agent.AgentID, location) {
				return
			}
		}
		if r.hasGoalRoundBinding() {
			r.dispatchGoalContinuation(ctx)
		}
	})
}

// finishMainInboxRound 收口主窗口轮次：用户主动停止时不自动接续积压。
func (r *roundRunner) finishMainInboxRound(ctx context.Context) bool {
	return r.service.finishMainInboxRound(ctx, *r.inbox, r.roundID, r.inboxEventIDs, !r.userStoppedRound())
}

func (r *roundRunner) persistMessage(message protocol.Message) error {
	if err := r.service.appendRuntimeHistoryMessageForOwner(
		r.ownerUserID,
		r.workspacePath,
		r.session,
		message,
	); err != nil {
		return err
	}
	r.RecordResultUsage(message, r.writeUsage)
	return r.refreshSessionMetaAfterMessage(message)
}

func (r *roundRunner) refreshSessionMetaAfterMessage(message protocol.Message) error {
	updated, err := r.service.refreshSessionMetaAfterMessageForOwner(
		r.ownerUserID,
		r.workspacePath,
		r.session,
		message,
	)
	if err != nil {
		return err
	}
	if updated != nil {
		r.session = *updated
	}
	return nil
}

func (r *roundRunner) refreshSessionMetaAfterRoundFinished() {
	updated, err := r.service.refreshSessionMetaRuntimeStateForOwner(
		r.ownerUserID,
		r.workspacePath,
		r.session,
	)
	if err != nil {
		r.service.LoggerFor(context.Background()).Error("DM round 结束后刷新 session meta 失败",
			"session_key", r.sessionKey,
			"agent_id", r.agent.AgentID,
			"round_id", r.roundID,
			"err", err,
		)
		return
	}
	if updated != nil {
		r.session = *updated
	}
}

func (r *roundRunner) writeUsage(message protocol.Message) bool {
	input := usagesvc.MessageRecordInput(r.ownerUserID, "dm_runtime", message)
	if err := r.service.WriteRuntimeUsage(r.sessionKey, input, r.responsibilityState, r.IDForUsage, r.executionID); err != nil {
		r.service.LoggerFor(context.Background()).Error("DM token usage 写入失败",
			"session_key", r.sessionKey,
			"agent_id", r.agent.AgentID,
			"round_id", r.roundID,
			"err", err,
		)
		return false
	}
	return true
}

const mainWindowBackgroundDenial = "In this conversation, long or background work goes to a background thread. " +
	"Continue the thread that already has this work with message_thread, or call start_thread with a short title and a self-contained task " +
	"(quote_user: true when it comes from the user's request), " +
	"confirm in one sentence, and end your turn. Do not run it here."

// mainWindowBackgroundGuard 只拦 Bash / PowerShell（Windows）的后台运行；前台的一两步命令照常可用。
func mainWindowBackgroundGuard(_ context.Context, input sdkhook.Input, _ string) (sdkhook.Output, error) {
	if input.ToolName != "Bash" && input.ToolName != "PowerShell" {
		return sdkhook.Output{}, nil
	}
	fields, _ := input.ToolInput.(map[string]any)
	if background, _ := fields["run_in_background"].(bool); !background {
		return sdkhook.Output{}, nil
	}
	return runtimectx.DenyToolUse(mainWindowBackgroundDenial), nil
}

const contextUsageReadTimeout = 1500 * time.Millisecond

// broadcastContextUsage 在 runtime 支持时广播本轮结束后的上下文快照。
func (r *roundRunner) broadcastContextUsage() {
	if r == nil || r.service == nil || r.client == nil || r.agent == nil {
		return
	}
	ctx, cancel := context.WithTimeout(
		context.Background(),
		contextUsageReadTimeout,
	)
	defer cancel()
	usage, available, err := runtimectx.ReadContextUsage(ctx, r.client)
	if err != nil {
		r.service.LoggerFor(context.Background()).Debug(
			"DM context usage 读取失败",
			"session_key", r.sessionKey,
			"agent_id", r.agent.AgentID,
			"round_id", r.roundID,
			"err", err,
		)
		return
	}
	if !available {
		return
	}
	usageSnapshot := usage
	r.session.ContextUsage = &usageSnapshot
	r.service.Runtime.RecordContextUsage(
		r.sessionKey,
		r.agent.AgentID,
		usage,
	)
	event := protocol.NewContextUsageEvent(
		r.sessionKey,
		r.agent.AgentID,
		usage,
	)
	event.RoundID = r.roundID
	event.AgentRoundID = r.agentRoundID
	r.service.broadcastEventWithTimeout(
		context.Background(),
		r.sessionKey,
		event,
	)
}

func (r *roundRunner) transportContextualInputs() []runtimectx.ContextualInputBlock {
	channel, chatType, ok := r.safeCurrentIMTransport()
	if !ok {
		return nil
	}
	content := fmt.Sprintf(
		`<nexus_transport_context transport="im" channel="%s" chat_type="%s" route_binding="host">
  <reply_rule>For tools that can return results to this conversation, express only deliver_result=true. Nexus supplies the current route; never provide or guess channel, account, target, thread, or session identifiers.</reply_rule>
</nexus_transport_context>`,
		channel,
		chatType,
	)
	return []runtimectx.ContextualInputBlock{
		runtimectx.NewContextualInputBlock(
			runtimectx.ContextualInputNameTransport,
			content,
			runtimectx.ContextualInputPriorityTransport,
			nil,
		),
	}
}

func (r *roundRunner) safeCurrentIMTransport() (string, string, bool) {
	if r == nil || !r.trustedExternalInteractive || r.agent == nil {
		return "", "", false
	}
	parsed := protocol.ParseSessionKey(r.sessionKey)
	if !parsed.IsStructured ||
		parsed.Kind != protocol.SessionKeyKindAgent ||
		strings.TrimSpace(parsed.AgentID) != strings.TrimSpace(r.agent.AgentID) ||
		protocol.NormalizeSessionChatType(parsed.ChatType) != protocol.RoomTypeDM ||
		strings.TrimSpace(parsed.Ref) == "" {
		return "", "", false
	}
	channel := protocol.NormalizeStoredChannelType(parsed.Channel)
	switch channel {
	case protocol.SessionChannelDiscord,
		protocol.SessionChannelTelegram,
		protocol.SessionChannelDingTalk,
		protocol.SessionChannelWeChat,
		protocol.SessionChannelWeixinPersonal,
		protocol.SessionChannelFeishu:
		return channel, protocol.RoomTypeDM, true
	default:
		return "", "", false
	}
}

// recoveryHistoryRounds 覆盖恢复上下文需要的全部尾部轮次：当前轮、上一轮终态，
// 以及上一条可见用户消息之后最多 5 条 automation 投递（每条投递各自成轮）。
const recoveryHistoryRounds = 8

func (e *dmChatExecution) recoveryContextualInputs() []runtimectx.ContextualInputBlock {
	if e.request.Internal || e.request.RewriteTargetRoundID != "" {
		return runtimehost.QueueRecoveryInputs(e.ctx)
	}
	page, err := e.service.History.ReadMessagesPageContext(
		e.ctx,
		e.agent.WorkspacePath,
		e.session,
		nil,
		workspacestore.HistoryPageQuery{Limit: recoveryHistoryRounds},
	)
	history := page.Items
	if err != nil && e.ctx.Err() == nil {
		// 读模型不可用时退回完整历史，恢复上下文不能因分页索引故障而静默丢失。
		history, err = e.service.History.ReadMessages(e.agent.WorkspacePath, e.session, nil)
	}
	if err != nil {
		e.service.LoggerFor(e.ctx).Warn(
			"读取 DM 上一轮失败上下文失败",
			"session_key", e.sessionKey,
			"agent_id", e.agent.AgentID,
			"err", err,
		)
		return nil
	}
	// AgentHistoryStore 已按当前 DM Agent 隔离，因此不再要求历史行携带 agent_id。
	inputs := append(runtimehost.QueueRecoveryInputs(e.ctx), conversationsvc.AutomationDeliveryContextualInputs(history, e.request.RoundID)...)
	if e.service.imReplies != nil {
		deliveries, readErr := e.service.imReplies.List(e.ctx, e.agent.OwnerUserID, e.sessionKey, "", 0, 5)
		if readErr == nil {
			inputs = append(inputs, conversationsvc.IMDeliveryContextualInputs(deliveries)...)
		}
	}

	return append(inputs, conversationsvc.RoundRecoveryContextualInputs(history, "", e.request.RoundID)...)
}

func (r *roundRunner) contextualInputs() []runtimectx.ContextualInputBlock {
	if r.atomicInput {
		return nil
	}
	inputs := r.transportContextualInputs()
	inputs = append(inputs, r.connectorContextualInputs()...)
	inputs = append(inputs, r.residentContextualInputs()...)
	inputs = append(inputs, r.desktopAssistContextualInputs()...)
	inputs = append(inputs, r.followUpContextualInputs()...)
	inputs = append(inputs, runtimectx.AutomationRunContextualInputs(r.automationRun)...)
	inputs = append(inputs, runtimectx.GoalContextualInputs(r.Context, r.IDForUsage, r.sessionKey)...)
	return append(inputs, r.recoveryContext...)
}
