// INPUT: Room slot 的 Goal 上下文、objective revision、parent/child usage 与运行结果。
// OUTPUT: slot 级 Goal accounting、root receipt/agent audit 双身份结算（含用户停止与宿主取消）、跨 runtime 的 child 回补、共享 finalization barrier、协作证据和 objective steering。
// POS: Room runtime 与共享 Goal 领域之间的唯一投影入口。
package realtime

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync/atomic"
	"time"
	"unicode"

	roomdomain "github.com/nexus-research-lab/nexus/internal/chat/room"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"
	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	messageutil "github.com/nexus-research-lab/nexus/internal/message"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	exec "github.com/nexus-research-lab/nexus/internal/runtime/exec"
	goalsvc "github.com/nexus-research-lab/nexus/internal/service/goal"
	goalruntimeusage "github.com/nexus-research-lab/nexus/internal/service/goal/runtimeusage"
	orchestrationsvc "github.com/nexus-research-lab/nexus/internal/service/orchestration"
	"github.com/nexus-research-lab/nexus/internal/service/runtimehost"
)

const roomGoalUsageRetryMaxDelay = 5 * time.Second

// QueueRoomContextualGuidanceInput 把共享 Goal steering 分发到每个活跃 slot，并排除产生 retarget 的 caller。
func (s *Service) QueueRoomContextualGuidanceInput(
	ctx context.Context,
	sessionKey string,
	roundID string,
	contextName string,
	content string,
	excludedAgentID string,
	objectiveRevision int64,
) ([]string, error) {
	sessionKey = strings.TrimSpace(sessionKey)
	excludedAgentID = strings.TrimSpace(excludedAgentID)
	targets := map[string]*activeRoomSlot{}
	for _, roundValue := range s.rounds.snapshot() {
		if roundValue == nil || strings.TrimSpace(roundValue.SessionKey) != sessionKey {
			continue
		}
		for _, slot := range roundValue.Slots {
			if slot == nil || (excludedAgentID != "" && strings.TrimSpace(slot.AgentID) == excludedAgentID) {
				continue
			}
			// Session affinity is not Goal authority. Only a round that already
			// carries an immutable Goal mutation capability may receive retarget
			// steering; ordinary chat/raw @ slots remain untouched.
			if !slot.goalMutationAuthority().valid() {
				continue
			}
			if runtimeSessionKey := strings.TrimSpace(slot.RuntimeSessionKey); runtimeSessionKey != "" {
				targets[runtimeSessionKey] = slot
			}
		}
	}

	roundIDs := map[string]struct{}{}
	var queueErrors []error
	for _, runtimeSessionKey := range slices.Sorted(maps.Keys(targets)) {
		slot := targets[runtimeSessionKey]
		var onConsumed func()
		if objectiveRevision > 0 {
			onConsumed = func() {
				slot.adoptGoalObjectiveRevision(objectiveRevision)
			}
		}
		queued, err := s.Runtime.QueueContextualGuidanceInputOnConsumed(ctx, runtimeSessionKey, roundID, contextName, content, onConsumed)
		if err != nil {
			if errors.Is(err, runtimectx.ErrNoRunningRound) {
				continue
			}
			queueErrors = append(queueErrors, fmt.Errorf("queue Room Goal guidance for %s: %w", runtimeSessionKey, err))
			continue
		}
		for _, queuedRoundID := range queued {
			roundIDs[queuedRoundID] = struct{}{}
		}
	}
	if len(roundIDs) == 0 {
		if err := errors.Join(queueErrors...); err != nil {
			return nil, err
		}
		return nil, runtimectx.ErrNoRunningRound
	}
	return slices.Sorted(maps.Keys(roundIDs)), errors.Join(queueErrors...)
}

// GoalObjectiveRevisionState 返回指定 Room slot 与 MCP server 共用的 objective revision 状态。
func (s *Service) GoalObjectiveRevisionState(
	sessionKey string,
	roundID string,
	agentID string,
	initial int64,
) *atomic.Int64 {
	sessionKey = strings.TrimSpace(sessionKey)
	roundID = strings.TrimSpace(roundID)
	agentID = strings.TrimSpace(agentID)
	var target *activeRoomSlot
	for _, roundValue := range s.rounds.snapshot() {
		if roundValue == nil || strings.TrimSpace(roundValue.SessionKey) != sessionKey {
			continue
		}
		if roundID != "" && roomRootRoundID(roundValue) != roundID && strings.TrimSpace(roundValue.RoundID) != roundID {
			continue
		}
		for _, slot := range roundValue.Slots {
			if slot != nil && strings.TrimSpace(slot.AgentID) == agentID {
				target = slot
				break
			}
		}
		if target != nil {
			break
		}
	}
	if target == nil {
		return nil
	}
	return target.ensureGoalObjectiveRevision(initial)
}
func (s *Service) goalRuntimeContext(ctx context.Context, sessionKey string) (string, string, int64, bool) {
	goalContext, goal, ok := s.goalRuntimeSnapshot(ctx, sessionKey)
	if !ok {
		return "", "", 0, false
	}
	goalID := ""
	objectiveRevision := int64(0)
	if goal != nil {
		goalID = strings.TrimSpace(goal.ID)
		objectiveRevision = goal.ObjectiveRevision()
	}
	return goalContext, goalID, objectiveRevision, true
}

func (s *Service) goalRuntimeSnapshot(
	ctx context.Context,
	sessionKey string,
) (string, *protocol.Goal, bool) {
	if s.goals == nil {
		return "", nil, false
	}
	goalContext, goal, err := s.goals.RuntimeContext(ctx, sessionKey)
	if err != nil {
		if goalsvc.IsAbsent(err) {
			return "", nil, false
		}
		s.LoggerFor(ctx).Warn("读取 Room Goal runtime context 失败", "session_key", sessionKey, "err", err)
		return "", nil, false
	}
	goalContext = strings.TrimSpace(goalContext)
	if goalContext == "" {
		return "", goal, true
	}
	return goalContext, goal, true
}

func (s *Service) recordGoalContinuationProgressForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	roundValue *activeRoomRound,
	result exec.RoundExecutionResult,
	finalAssistant protocol.Message,
) {
	if slot == nil {
		return
	}
	authority := slot.goalMutationAuthority()
	if !authority.valid() {
		return
	}
	currentAuthority, ok := slot.boundGoalAuthority()
	if !ok || currentAuthority.GoalID != authority.GoalID || currentAuthority.ObjectiveRevision < authority.ObjectiveRevision {
		return
	}
	s.recordRoomGoalCollaborationEvidenceForSlot(ctx, slot, finalAssistant)
	purpose, receiptRoundID := "", ""
	if roundValue != nil {
		purpose = strings.TrimSpace(roundValue.InputOptions.Purpose)
		receiptRoundID = roomRootRoundID(roundValue)
	}
	runtimehost.SettleGoalContinuationOutcome(ctx, s.goals, s.LoggerFor(ctx), runtimehost.GoalContinuationSettlementOutcome{
		SessionKey:             goalSessionKeyForSlot(slot),
		GoalID:                 authority.GoalID,
		Identity:               goalsvc.ContinuationRuntimeIdentity{ReceiptRoundID: receiptRoundID, AuditRoundID: slot.AgentRoundID},
		ObjectiveRevision:      currentAuthority.ObjectiveRevision,
		Purpose:                purpose,
		UserStopped:            roomSlotUserStopped(slot),
		ExplicitlyStopped:      roomSlotExplicitlyStopped(slot),
		Result:                 result,
		FinalAssistant:         finalAssistant,
		HasCompletionCandidate: slot.mutable.goal.HasGoalCompletionCandidate(),
		HasToolProgress:        slotHasGoalToolProgress(slot),
		HasPendingWork:         slot.mutable.goal.HasRunningSubagentTask() || slotHasPendingGoalCollaboration(slot, finalAssistant),
		LogPrefix:              "Room ",
	})
}

// recordGoalSlotInterrupted closes the Goal side of a host-cancelled slot.
func (s *Service) recordGoalSlotInterrupted(ctx context.Context, slot *activeRoomSlot, roundValue *activeRoomRound) {
	if s.goals == nil || slot == nil {
		return
	}
	authority := slot.goalMutationAuthority()
	if !authority.valid() {
		return
	}
	currentAuthority, ok := slot.boundGoalAuthority()
	if !ok || currentAuthority.GoalID != authority.GoalID || currentAuthority.ObjectiveRevision < authority.ObjectiveRevision {
		return
	}
	receiptRoundID, purpose := "", ""
	if roundValue != nil {
		receiptRoundID = roomRootRoundID(roundValue)
		purpose = strings.TrimSpace(roundValue.InputOptions.Purpose)
	}
	runtimehost.SettleGoalInterruptedOutcome(
		ctx, s.goals, s.LoggerFor(ctx),
		goalSessionKeyForSlot(slot), authority.GoalID,
		goalsvc.ContinuationRuntimeIdentity{ReceiptRoundID: receiptRoundID, AuditRoundID: slot.AgentRoundID},
		currentAuthority.ObjectiveRevision, purpose, roomSlotUserStopped(slot), "Room ",
	)
}

// roomSlotExplicitlyStopped covers user stops and host control stops; both end
// the slot's work, so its spawned child tasks stop too.
func roomSlotExplicitlyStopped(slot *activeRoomSlot) bool {
	return messageutil.IsExplicitStopInterrupt(roomSlotInterruptReason(slot))
}

func roomSlotUserStopped(slot *activeRoomSlot) bool {
	return roomSlotInterruptReason(slot) == messageutil.InterruptWithoutMessage
}

func slotHasPendingGoalCollaboration(
	slot *activeRoomSlot,
	finalAssistant protocol.Message,
) bool {
	if slot == nil || !slot.goalMutationAuthority().valid() {
		return false
	}
	return slot.hasPendingGoalCollaboration() ||
		len(protocolAgentMentions(finalAssistant["agent_mentions"])) > 0
}

func (s *Service) recordSlotGoalMutation(
	ctx context.Context,
	slot *activeRoomSlot,
	logMessage string,
	mutation func() error,
	fields ...any,
) {
	runtimehost.LogGoalMutationFailure(s.LoggerFor(ctx), logMessage, mutation(), goalSessionKeyForSlot(slot), slot.mutable.goal.UsageGoalID(), slot.AgentRoundID, fields...)
}

func (s *Service) recordRoomGoalCollaborationEvidenceForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	finalAssistant protocol.Message,
) {
	if s.goals == nil || slot == nil || !protocol.IsRoomSharedSessionKey(goalSessionKeyForSlot(slot)) {
		return
	}
	authority := slot.goalMutationAuthority()
	currentAuthority, ok := slot.boundGoalAuthority()
	if !authority.valid() || !ok || currentAuthority.GoalID != authority.GoalID ||
		currentAuthority.ObjectiveRevision < authority.ObjectiveRevision {
		return
	}
	if roomdomain.IsNoReplyAssistantMessage(finalAssistant) {
		return
	}
	if messageutil.ExtractAssistantDisplayText(finalAssistant) == "" {
		return
	}
	s.recordSlotGoalMutation(ctx, slot, "记录 Room Goal 协作证据失败", func() error {
		_, err := s.goals.RecordRoomGoalCollaborationEvidence(ctx, authority.GoalID, slot.AgentRoundID, slot.AgentID, currentAuthority.ObjectiveRevision)
		return err
	}, "agent_id", slot.AgentID)
}

func slotHasGoalToolProgress(slot *activeRoomSlot) bool {
	if slot == nil {
		return false
	}
	return slot.hasGoalToolProgress()
}

func goalSessionKeyForSlot(slot *activeRoomSlot) string {
	if slot == nil {
		return ""
	}
	if sessionKey := strings.TrimSpace(slot.goalSessionKey()); sessionKey != "" {
		return sessionKey
	}
	return strings.TrimSpace(slot.RuntimeSessionKey)
}

func goalUsageOwnerUserIDForRoomSlot(ctx context.Context, slot *activeRoomSlot) string {
	if slot != nil {
		if ownerUserID := strings.TrimSpace(slot.OwnerUserID); ownerUserID != "" {
			return ownerUserID
		}
	}
	return authctx.OwnerUserID(ctx)
}

func goalUsageScopeRoundIDForRoomSlot(slot *activeRoomSlot) string {
	if slot == nil {
		return ""
	}
	if scopeRoundID := strings.TrimSpace(slot.GoalUsageScopeRoundID); scopeRoundID != "" {
		return scopeRoundID
	}
	return strings.TrimSpace(slot.AgentRoundID)
}

func goalUsageSessionKeyForRoomSlot(slot *activeRoomSlot, candidate string) string {
	// 与 Goal command session 解析保持同一边界：group Room 聚合到共享流，
	// private/DM Room 继续使用各 Agent 自己的 Goal session。
	normalize := func(raw string) string {
		sessionKey := strings.TrimSpace(raw)
		if sessionKey == "" {
			return ""
		}
		parsed := protocol.ParseSessionKey(sessionKey)
		if parsed.Kind == protocol.SessionKeyKindAgent &&
			parsed.ChatType == "group" &&
			strings.TrimSpace(parsed.Ref) != "" {
			return protocol.BuildRoomSharedSessionKey(parsed.Ref)
		}
		return sessionKey
	}
	if sessionKey := normalize(candidate); sessionKey != "" {
		return sessionKey
	}
	if slot == nil {
		return ""
	}
	if sessionKey := normalize(slot.goalSessionKey()); sessionKey != "" {
		return sessionKey
	}
	return normalize(slot.RuntimeSessionKey)
}

func beginGoalUsageForSlot(slot *activeRoomSlot) {
	if slot == nil || slot.goalRuntimeIgnored() {
		return
	}
	slot.beginGoalUsage()
}

func (s *Service) registerSlotGoalRuntime(slot *activeRoomSlot) func() {
	if slot == nil || slot.goalRuntimeIgnored() {
		return func() {}
	}
	return s.RegisterGoalAccounting(goalSessionKeyForSlot(slot), strings.TrimSpace(slot.AgentRoundID), goalUsageScopeRoundIDForRoomSlot(slot), runtimehost.GoalAccountingCallbacks{
		Identity: slot.mutable.goal.UsageGoalID,
		Flush:    func(ctx context.Context) error { return s.flushGoalUsageForSlot(ctx, slot) },
		Clear:    func() { clearGoalUsageForSlot(slot) },
		Finalize: func() bool {
			if _, ok := s.goals.(runtimehost.GoalUsageFinalizationProvider); !ok {
				return false
			}
			return slot.beginGoalUsageFinalizing()
		},
		Activate:    func(ctx context.Context, goalID string) error { return s.activateGoalUsageForSlot(ctx, slot, goalID) },
		CreateGuard: slot.mutable.goal.GoalUsageScopeConsumed,
	})
}

func (s *Service) finalizeGoalUsageForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	result exec.RoundExecutionResult,
	finalAssistant protocol.Message,
) {
	snapshot, _ := slotFinalGoalUsageSnapshot(slot, result, finalAssistant)
	settled := runtimehost.PersistGoalUsageWithRetry(ctx, s.goalUsageRetryBaseDelay, func() bool { return s.settleTerminalGoalUsageSnapshotForSlot(ctx, slot, snapshot) })
	slot.setGoalUsageTerminalSettled(settled)
	if !settled {
		s.LoggerFor(ctx).Warn(
			"Room terminal Goal usage 未能持久化",
			"session_key", goalSessionKeyForSlot(slot),
			"goal_id", slot.mutable.goal.UsageGoalID(),
			"round_id", slot.AgentRoundID,
		)
		return
	}
	closeGoalUsageForSlot(slot)
}

func (s *Service) recordGoalUsageLimitForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	result exec.RoundExecutionResult,
) {
	if s.goals == nil || slot == nil || slot.goalRuntimeIgnored() || !result.UsageLimitReached {
		return
	}
	runtimehost.RecordGoalUsageLimit(ctx, s.goals, s.LoggerFor(ctx), goalSessionKeyForSlot(slot), slot.mutable.goal.UsageGoalID(), slot.AgentRoundID, result.UsageLimitReason)
}

func (s *Service) flushGoalUsageForSlot(ctx context.Context, slot *activeRoomSlot) error {
	snapshot, ok := slotFinalGoalUsageSnapshot(slot, exec.RoundExecutionResult{}, slot.mutable.goal.LastGoalAssistantMessage())
	return runtimehost.FlushGoalUsageCheckpoint(ctx, snapshot, ok, func(ctx context.Context, snap goalsvc.RuntimeUsageSnapshot) bool {
		return s.tryRecordGoalUsageSnapshotForSlot(ctx, slot, snap)
	}, "persist Room Goal usage checkpoint")
}

func (s *Service) recordGoalUsageFromSlotAssistantMessageWithActor(
	ctx context.Context,
	slot *activeRoomSlot,
	actor *orchestrationsvc.ActorContext,
	message protocol.Message,
) {
	if s.goals == nil || slot == nil || slot.goalRuntimeIgnored() || protocol.MessageRole(message) != "assistant" {
		return
	}
	receipts := slot.consumeRuntimeCommandReceipts()
	hasSuccessfulCreate, hasSuccessfulUpdate, trackGoal := s.ObserveAssistantGoalReceipts(
		receipts, actor, s.goals != nil, slot.goalRuntimeIgnored(), &slot.mutable.goal.GoalRoundState,
	)
	if !trackGoal {
		return
	}
	snapshot := slotAssistantGoalUsageSnapshot(slot, message)
	if hasSuccessfulCreate {
		s.startRoomGoalUsageFromRoundStartForScope(ctx, slot, goalSessionKeyForSlot(slot))
		goalID, goalSessionKey := s.ensureModelCreatedRoomGoalBinding(ctx, slot)
		s.claimSubagentGoalUsageForRoomScope(ctx, slot, goalID, goalSessionKey)
		_ = s.tryRecordGoalUsageSnapshotForSlotInScope(ctx, slot, snapshot, slot)
	} else {
		s.recordGoalUsageSnapshotForSlot(ctx, slot, snapshot)
	}
	if hasSuccessfulUpdate {
		if goalID := nexusmcp.SuccessfulGoalCompletionID(
			receipts,
			slot.mutable.goal.UsageGoalID(),
		); goalID != "" {
			slot.markGoalCompletionCandidate(goalID)
		}
		// update_goal 返回时各 slot 的 terminal usage 尚未齐全；只冻结 Goal
		// 绑定，等每个 slot 的 round terminal 完成对账后再分别关闭。
		s.beginRoomGoalUsageFinalizing(goalSessionKeyForSlot(slot))
	}
}

func slotFinalGoalUsageSnapshot(slot *activeRoomSlot, result exec.RoundExecutionResult, finalAssistant protocol.Message) (goalsvc.RuntimeUsageSnapshot, bool) {
	return goalruntimeusage.FinalSnapshot(result, finalAssistant, runtimehost.ElapsedSecondsSince(slot.goalUsageStartedAt()))
}

func slotAssistantGoalUsageSnapshot(slot *activeRoomSlot, message protocol.Message) goalsvc.RuntimeUsageSnapshot {
	return goalruntimeusage.AssistantSnapshot(message, runtimehost.ElapsedSecondsSince(slot.goalUsageStartedAt()))
}

func (s *Service) recordGoalUsageSnapshotForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	snapshot goalsvc.RuntimeUsageSnapshot,
) {
	_ = s.tryRecordGoalUsageSnapshotForSlot(ctx, slot, snapshot)
}

func (s *Service) tryRecordGoalUsageSnapshotForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	snapshot goalsvc.RuntimeUsageSnapshot,
) bool {
	return s.tryRecordGoalUsageSnapshotForSlotInScope(ctx, slot, snapshot, nil)
}

func (s *Service) tryRecordGoalUsageSnapshotForSlotInScope(
	ctx context.Context,
	slot *activeRoomSlot,
	snapshot goalsvc.RuntimeUsageSnapshot,
	scopeOrigin *activeRoomSlot,
) bool {
	if s.goals == nil || slot == nil {
		return true
	}
	slot.mutable.goal.Mu.Lock()
	if slot.mutable.goal.runtimeIgnored {
		slot.mutable.goal.Mu.Unlock()
		return true
	}
	goalID := strings.TrimSpace(slot.mutable.goal.IDForUsage)
	goalSessionKey := strings.TrimSpace(slot.mutable.goal.sessionKey)
	if goalSessionKey == "" {
		goalSessionKey = strings.TrimSpace(slot.RuntimeSessionKey)
	}
	usage, ok := runtimehost.PrepareGoalUsageDelta(slot.mutable.goal.Usage, snapshot)
	if !ok {
		slot.mutable.goal.Mu.Unlock()
		return true
	}
	updated, persisted := s.persistGoalUsageDeltaForSlotTarget(ctx, slot, usage, goalID, goalSessionKey)
	if persisted && slot.mutable.goal.Usage != nil {
		slot.mutable.goal.Usage.CommitDelta(usage)
	}
	slot.mutable.goal.Mu.Unlock()
	if updated != nil && goalID == "" {
		s.bindRecordedRoomGoalUsage(scopeOrigin, updated)
	}
	return persisted
}

func (s *Service) bindRecordedRoomGoalUsage(
	scopeOrigin *activeRoomSlot,
	updated *protocol.Goal,
) {
	if updated == nil {
		return
	}
	if scopeOrigin != nil {
		s.bindRoomGoalUsageForScope(scopeOrigin, updated.SessionKey, updated.ID)
		return
	}
	s.bindRoomGoalUsage(updated.SessionKey, updated.ID)
}

func (s *Service) settleTerminalGoalUsageSnapshotForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	snapshot goalsvc.RuntimeUsageSnapshot,
) bool {
	if s.goals == nil || slot == nil {
		return true
	}
	snapshot.Terminal = true
	slot.mutable.goal.Mu.Lock()
	if slot.mutable.goal.runtimeIgnored {
		slot.mutable.goal.Mu.Unlock()
		return true
	}

	var (
		usage                   protocol.GoalUsage
		hasDelta                bool
		unboundTerminalEligible bool
		tokenUsageObserved      = snapshot.TokenUsageObserved
	)
	if slot.mutable.goal.Usage != nil {
		unboundTerminalEligible = slot.mutable.goal.Usage.EligibleForUnboundTerminal()
		usage, hasDelta = slot.mutable.goal.Usage.PrepareDelta(snapshot)
		tokenUsageObserved = slot.mutable.goal.Usage.TokenUsageObserved()
	} else {
		usage = snapshot.Usage
		usage.RuntimeSeconds = snapshot.ElapsedSeconds
		hasDelta = !usage.IsZero()
	}
	goalID := strings.TrimSpace(slot.mutable.goal.IDForUsage)
	goalSessionKey := strings.TrimSpace(slot.mutable.goal.sessionKey)
	if goalSessionKey == "" {
		goalSessionKey = strings.TrimSpace(slot.RuntimeSessionKey)
	}
	if goalID == "" && unboundTerminalEligible {
		// 从未绑定过 Goal 的 Room slot 要把完整 terminal 证据暂存在 root
		// scope；后继 handoff slot 中的 model Create 会原子认领。已经
		// Reset/Close 的 accumulator 不具备该资格，避免 settlement 后整轮重算。
		usage = snapshot.Usage
		usage.RuntimeSeconds = snapshot.ElapsedSeconds
		hasDelta = !usage.IsZero()
	}

	recorder, durable := s.goals.(runtimehost.GoalUsageParentRecorder)
	if durable && (goalID != "" || unboundTerminalEligible) {
		result, err := recorder.RecordUsageParentSnapshot(ctx, protocol.GoalUsageParentSnapshot{
			OwnerUserID:        goalUsageOwnerUserIDForRoomSlot(ctx, slot),
			GoalSessionKey:     goalUsageSessionKeyForRoomSlot(slot, goalSessionKey),
			ScopeRoundID:       goalUsageScopeRoundIDForRoomSlot(slot),
			SourceRoundID:      strings.TrimSpace(slot.AgentRoundID),
			GoalID:             goalID,
			Usage:              usage,
			TokenUsageObserved: tokenUsageObserved,
		})
		if err != nil && !errors.Is(err, goalsvc.ErrGoalInvalidState) {
			slot.mutable.goal.Mu.Unlock()
			return false
		}
		if err == nil {
			if slot.mutable.goal.Usage != nil && hasDelta {
				slot.mutable.goal.Usage.CommitDelta(usage)
			}
			slot.mutable.goal.Mu.Unlock()
			if result.Goal != nil {
				s.bindRoomGoalUsageForScope(slot, result.Goal.SessionKey, result.Goal.ID)
			}
			return true
		}
		// 兼容非 SQL 测试/嵌入 provider：Goal service 暴露方法，但底层
		// repository 没有 durable ledger capability 时继续走 legacy delta。
	}
	if goalID == "" && !unboundTerminalEligible {
		slot.mutable.goal.Mu.Unlock()
		return true
	}
	if !hasDelta {
		slot.mutable.goal.Mu.Unlock()
		return true
	}
	if _, persisted := s.persistGoalUsageDeltaForSlotTarget(
		ctx,
		slot,
		usage,
		goalID,
		goalSessionKey,
	); !persisted {
		slot.mutable.goal.Mu.Unlock()
		return false
	}
	if slot.mutable.goal.Usage != nil {
		slot.mutable.goal.Usage.CommitDelta(usage)
	}
	slot.mutable.goal.Mu.Unlock()
	return true
}

// finalizeCompletedRoomGoalUsage 只在同一共享 session 的全部 parent slot
// terminal usage 已落库且 child source 已 drain 后建立一次最终 fence。
func (s *Service) finalizeCompletedRoomGoalUsage(
	ctx context.Context,
	anchor *activeRoomRound,
) (settled bool) {
	if s.goals == nil || anchor == nil {
		return true
	}
	defer func() {
		if settled {
			s.persistRoomGoalCompletionReceipts(ctx, anchor, true)
		}
	}()
	sessionKey := strings.TrimSpace(anchor.SessionKey)
	goalRounds := make(map[string]string)
	for _, slot := range anchor.Slots {
		if slot == nil {
			continue
		}
		goalID := slot.childGoalIDForUsage()
		if goalID == "" {
			continue
		}
		roundID := strings.TrimSpace(slot.AgentRoundID)
		if roundID == "" {
			roundID = strings.TrimSpace(anchor.RoundID)
		}
		goalRounds[goalID] = roundID
	}
	if len(goalRounds) == 0 {
		return true
	}
	rounds := []*activeRoomRound{anchor}
	seenRounds := map[*activeRoomRound]struct{}{anchor: {}}
	for _, candidate := range s.rounds.snapshot() {
		if candidate == nil || strings.TrimSpace(candidate.SessionKey) != sessionKey {
			continue
		}
		if _, exists := seenRounds[candidate]; exists {
			continue
		}
		seenRounds[candidate] = struct{}{}
		rounds = append(rounds, candidate)
	}

	for _, roundValue := range rounds {
		if roundValue == nil {
			continue
		}
		for _, slot := range roundValue.Slots {
			if slot == nil {
				continue
			}
			goalID := slot.childGoalIDForUsage()
			if _, belongsToAnchorGoal := goalRounds[goalID]; !belongsToAnchorGoal {
				continue
			}
			if slot.goalUsageClaimPending() {
				if !s.claimSubagentGoalUsageForRoomSlot(
					ctx,
					slot,
					goalID,
					goalSessionKeyForSlot(slot),
				) {
					return false
				}
			}
			if !slot.isTerminal() || slot.mutable.goal.HasRunningSubagentTask() {
				return false
			}
			if !slot.goalUsageTerminalSettled() {
				if !runtimehost.PersistGoalUsageWithRetry(ctx, s.goalUsageRetryBaseDelay, func() bool {
					return s.settleTerminalGoalUsageSnapshotForSlot(ctx, slot, goalsvc.RuntimeUsageSnapshot{Terminal: true})
				}) {
					return false
				}
				slot.setGoalUsageTerminalSettled(true)
				closeGoalUsageForSlot(slot)
			}
		}
	}
	finalizer, ok := s.goals.(runtimehost.GoalUsageFinalizationProvider)
	if !ok {
		return true
	}
	for goalID, roundID := range goalRounds {
		if !s.finalizeCompletedRoomGoalWithRetry(ctx, finalizer, goalID, roundID) {
			return false
		}
	}
	return true
}

func (s *Service) finalizeCompletedRoomGoalWithRetry(
	ctx context.Context,
	finalizer runtimehost.GoalUsageFinalizationProvider,
	goalID string,
	roundID string,
) bool {
	return runtimehost.PersistGoalUsageWithRetry(ctx, s.goalUsageRetryBaseDelay, func() bool {
		report, err := finalizer.UsageByGoalID(ctx, goalID)
		if err != nil {
			return false
		}
		if report == nil || protocol.NormalizeGoalStatus(report.Status) != protocol.GoalStatusComplete || report.UsageFinalized {
			return true
		}
		_, err = finalizer.FinalizeUsageForGoal(ctx, goalID, protocol.GoalUsage{}, roundID)
		// ErrGoalUsageUnavailable 表示 durable parent ledger 已证明 provider usage 缺失，
		// 这是终态而非可恢复写失败：保留 usage_finalized=false 并释放业务收尾。
		return err == nil || errors.Is(err, goalsvc.ErrGoalUsageUnavailable)
	})
}

func (s *Service) recordGoalUsageDeltaForSlot(ctx context.Context, slot *activeRoomSlot, usage protocol.GoalUsage) *protocol.Goal {
	if s.goals == nil || slot == nil || usage.IsZero() {
		return nil
	}
	slot.mutable.goal.Mu.Lock()
	if slot.mutable.goal.runtimeIgnored {
		slot.mutable.goal.Mu.Unlock()
		return nil
	}
	goalID := strings.TrimSpace(slot.mutable.goal.IDForUsage)
	goalSessionKey := strings.TrimSpace(slot.mutable.goal.sessionKey)
	if goalSessionKey == "" {
		goalSessionKey = strings.TrimSpace(slot.RuntimeSessionKey)
	}
	updated := s.recordGoalUsageDeltaForSlotTarget(ctx, slot, usage, goalID, goalSessionKey)
	slot.mutable.goal.Mu.Unlock()
	if updated != nil && goalID == "" {
		s.bindRoomGoalUsageForScope(slot, updated.SessionKey, updated.ID)
	}
	return updated
}

// recordGoalUsageDeltaForSlotTarget 在 slot Goal 锁内使用产生 delta 时的固定绑定。
// 它不回读 slot Goal 状态，也不执行跨 slot 绑定，避免在临界区内递归加锁。
func (s *Service) recordGoalUsageDeltaForSlotTarget(
	ctx context.Context,
	slot *activeRoomSlot,
	usage protocol.GoalUsage,
	goalID string,
	goalSessionKey string,
) *protocol.Goal {
	updated, _ := s.persistGoalUsageDeltaForSlotTarget(ctx, slot, usage, goalID, goalSessionKey)
	return updated
}

func (s *Service) persistGoalUsageDeltaForSlotTarget(
	ctx context.Context,
	slot *activeRoomSlot,
	usage protocol.GoalUsage,
	goalID string,
	goalSessionKey string,
) (*protocol.Goal, bool) {
	return runtimehost.RecordGoalUsageDelta(ctx, s.goals, s.LoggerFor(ctx), goalSessionKey, goalID, slot.AgentRoundID, usage)
}

func (s *Service) bindRoomGoalUsage(sessionKey string, goalID string) {
	sessionKey = strings.TrimSpace(sessionKey)
	goalID = strings.TrimSpace(goalID)
	if sessionKey == "" || goalID == "" {
		return
	}
	for _, roundValue := range s.rounds.snapshot() {
		if roundValue == nil || strings.TrimSpace(roundValue.SessionKey) != sessionKey {
			continue
		}
		for _, candidate := range roundValue.Slots {
			if candidate != nil {
				candidate.setGoalBinding(sessionKey, goalID)
			}
		}
	}
}

func (s *Service) roomGoalUsageSlotsForScope(
	origin *activeRoomSlot,
	goalSessionKey string,
) []*activeRoomSlot {
	if origin == nil {
		return nil
	}
	scopeRoundID := goalUsageScopeRoundIDForRoomSlot(origin)
	goalSessionKey = goalUsageSessionKeyForRoomSlot(origin, goalSessionKey)
	if scopeRoundID == "" || goalSessionKey == "" {
		return []*activeRoomSlot{origin}
	}
	slots := make([]*activeRoomSlot, 0)
	seen := make(map[*activeRoomSlot]struct{})
	appendSlot := func(candidate *activeRoomSlot) {
		if candidate == nil {
			return
		}
		if _, ok := seen[candidate]; ok {
			return
		}
		if goalUsageScopeRoundIDForRoomSlot(candidate) != scopeRoundID ||
			goalUsageSessionKeyForRoomSlot(candidate, goalSessionKeyForSlot(candidate)) != goalSessionKey {
			return
		}
		seen[candidate] = struct{}{}
		slots = append(slots, candidate)
	}
	appendSlot(origin)
	for _, roundValue := range s.rounds.snapshot() {
		if roundValue == nil {
			continue
		}
		for _, candidate := range roundValue.Slots {
			appendSlot(candidate)
		}
	}
	return slots
}

func (s *Service) bindRoomGoalUsageForScope(
	origin *activeRoomSlot,
	sessionKey string,
	goalID string,
) {
	sessionKey = strings.TrimSpace(sessionKey)
	goalID = strings.TrimSpace(goalID)
	if sessionKey == "" || goalID == "" {
		return
	}
	for _, slot := range s.roomGoalUsageSlotsForScope(origin, sessionKey) {
		slot.setGoalBinding(sessionKey, goalID)
	}
}

func (s *Service) startRoomGoalUsageFromRoundStartForScope(
	ctx context.Context,
	origin *activeRoomSlot,
	sessionKey string,
) {
	var updated *protocol.Goal
	for _, candidate := range s.roomGoalUsageSlotsForScope(origin, sessionKey) {
		if candidate.goalRuntimeIgnored() {
			continue
		}
		if result := s.startGoalUsageFromRoundStartForSlot(ctx, candidate); result != nil {
			updated = result
		}
	}
	if updated != nil {
		s.bindRoomGoalUsageForScope(origin, updated.SessionKey, updated.ID)
	}
}

func (s *Service) startGoalUsageFromRoundStartForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
) *protocol.Goal {
	if s.goals == nil || slot == nil {
		return nil
	}
	slot.mutable.goal.Mu.Lock()
	if slot.mutable.goal.runtimeIgnored {
		slot.mutable.goal.Mu.Unlock()
		return nil
	}
	if slot.mutable.goal.Usage != nil && slot.mutable.goal.Usage.Active() {
		slot.mutable.goal.Mu.Unlock()
		return nil
	}
	if slot.mutable.goal.Usage == nil {
		slot.mutable.goal.Usage = goalsvc.NewRuntimeUsageAccumulator(false)
	}
	backlog, ok := slot.mutable.goal.Usage.PrepareActivationFromRoundStart()
	if !ok {
		slot.mutable.goal.Mu.Unlock()
		return nil
	}
	goalID := strings.TrimSpace(slot.mutable.goal.IDForUsage)
	goalSessionKey := strings.TrimSpace(slot.mutable.goal.sessionKey)
	if goalSessionKey == "" {
		goalSessionKey = strings.TrimSpace(slot.RuntimeSessionKey)
	}
	updated, persisted := s.persistGoalUsageDeltaForSlotTarget(ctx, slot, backlog, goalID, goalSessionKey)
	if persisted {
		slot.mutable.goal.Usage.CommitDelta(backlog)
	}
	slot.mutable.goal.Mu.Unlock()
	return updated
}

func (s *Service) ensureModelCreatedRoomGoalBinding(
	ctx context.Context,
	slot *activeRoomSlot,
) (string, string) {
	if s.goals == nil || slot == nil {
		return "", ""
	}
	goalID := slot.mutable.goal.UsageGoalID()
	goalSessionKey := goalSessionKeyForSlot(slot)
	if goalID != "" {
		return goalID, goalSessionKey
	}
	goal := runtimehost.LookupModelCreatedGoal(ctx, s.goals, s.LoggerFor(ctx), goalSessionKey, slot.AgentRoundID, "读取 Room model 创建后的 Goal 绑定失败")
	if goal == nil {
		return "", goalSessionKey
	}
	goalID = strings.TrimSpace(goal.ID)
	goalSessionKey = strings.TrimSpace(goal.SessionKey)
	s.bindRoomGoalUsageForScope(slot, goalSessionKey, goalID)
	executionID := ""
	switch protocol.GoalExecutionBindingStateFromGoal(*goal) {
	case protocol.GoalExecutionBindingStateStandalone,
		protocol.GoalExecutionBindingStateReserved:
	case protocol.GoalExecutionBindingStateConfirmed:
		executionID = protocol.GoalReservedExecutionID(*goal)
	case protocol.GoalExecutionBindingStatePending,
		protocol.GoalExecutionBindingStateConflict:
		return goalID, goalSessionKey
	}
	s.grantRoomGoalMutationAuthorityForScope(
		slot,
		goalSessionKey,
		goalID,
		goal.ObjectiveRevision(),
		executionID,
		roomGoalAuthorityModelCreate,
	)
	return goalID, goalSessionKey
}

func (s *Service) grantRoomGoalMutationAuthorityForScope(
	origin *activeRoomSlot,
	goalSessionKey string,
	goalID string,
	objectiveRevision int64,
	executionID string,
	source roomGoalAuthoritySource,
) {
	if origin == nil {
		return
	}
	goalSessionKey = goalUsageSessionKeyForRoomSlot(origin, goalSessionKey)
	goalID = strings.TrimSpace(goalID)
	if goalSessionKey == "" || goalID == "" || objectiveRevision <= 0 {
		return
	}
	for _, candidate := range s.roomGoalUsageSlotsForScope(origin, goalSessionKey) {
		candidate.grantGoalMutationAuthority(roomGoalMutationAuthority{
			SessionKey:        goalSessionKey,
			GoalID:            goalID,
			ObjectiveRevision: objectiveRevision,
			ExecutionID: textutil.FirstNonEmpty(
				executionIDFromRoomBindings(
					candidate.WorkBinding,
					candidate.ReviewBinding,
				),
				executionID,
			),
			RootRoundID: goalUsageScopeRoundIDForRoomSlot(candidate),
			Source:      source,
		})
	}
}

func (s *Service) claimSubagentGoalUsageForRoomScope(
	ctx context.Context,
	origin *activeRoomSlot,
	goalID string,
	goalSessionKey string,
) {
	if s.goals == nil || origin == nil || origin.goalRuntimeIgnored() {
		return
	}
	goalID = strings.TrimSpace(goalID)
	goalSessionKey = strings.TrimSpace(goalSessionKey)
	if goalID == "" || goalSessionKey == "" {
		return
	}
	for _, candidate := range s.roomGoalUsageSlotsForScope(origin, goalSessionKey) {
		if candidate.goalRuntimeIgnored() ||
			!strings.EqualFold(candidate.runtimeKind(), "nxs") {
			continue
		}
		if !s.claimSubagentGoalUsageForRoomSlot(
			ctx,
			candidate,
			goalID,
			goalSessionKey,
		) {
			s.LoggerFor(ctx).Warn(
				"回补 Room model 创建前的 nxs 子任务 Goal usage 失败",
				"session_key", goalSessionKey,
				"runtime_session_key", candidate.RuntimeSessionKey,
				"goal_id", goalID,
				"scope_round_id", goalUsageScopeRoundIDForRoomSlot(candidate),
				"source_round_id", candidate.AgentRoundID,
			)
		}
	}
}

func (s *Service) claimSubagentGoalUsageForRoomSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	goalID string,
	goalSessionKey string,
) bool {
	slot.setGoalUsageClaimPending(true)
	claim := protocol.GoalUsageSourceRoundClaim{
		OwnerUserID:       goalUsageOwnerUserIDForRoomSlot(ctx, slot),
		RuntimeSessionKey: slot.RuntimeSessionKey,
		SourceKind:        protocol.GoalUsageSourceKindNXSTask,
		RoundID:           slot.AgentRoundID,
		ScopeRoundID:      goalUsageScopeRoundIDForRoomSlot(slot),
		GoalID:            strings.TrimSpace(goalID),
		GoalSessionKey:    goalUsageSessionKeyForRoomSlot(slot, goalSessionKey),
	}
	if !runtimehost.ClaimGoalUsageSourceRound(ctx, s.goals, s.goalUsageRetryBaseDelay, claim) {
		return false
	}
	slot.setGoalUsageClaimPending(false)
	return true
}

func (s *Service) recordSubagentGoalUsageForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	message protocol.Message,
) []runtimehost.SubagentUsageSettlement {
	if slot == nil ||
		!strings.EqualFold(slot.runtimeKind(), "nxs") {
		return nil
	}
	observations := slot.mutable.goal.SubagentUsageObservations(message)
	if len(observations) == 0 {
		return nil
	}
	settled := make([]runtimehost.SubagentUsageSettlement, 0, len(observations))
	_, persistent := s.goals.(runtimehost.GoalUsageSourceRecorder)
	if persistent {
		unlockScope := s.lockRoomGoalUsageScope(ctx, slot)
		defer unlockScope()
		// pending 的建立本身也属于 scope 临界区。若 activation 已先拿到锁，
		// 此消息线性化在 bind 之后；若此处先拿到锁，它一定会在 bind 前落库。
		for _, child := range observations {
			slot.mutable.goal.MarkSubagentUsagePending(child.TaskID, child.Observation)
		}
		for _, child := range observations {
			pending := slot.subagentUsageObservationPendingSnapshot()
			observation, exists := pending[child.TaskID]
			if !exists {
				// external activation 已在同一 scope 临界区内完成了 pre-bind
				// flush；调用方的 conditional clear 仍可安全 no-op。
				settled = append(settled, child)
				continue
			}
			goalID := slot.childGoalIDForUsage()
			goalSessionKey := goalUsageSessionKeyForRoomSlot(slot, goalSessionKeyForSlot(slot))
			result, err := runtimehost.RetryGoalUsage(ctx, s.goalUsageRetryBaseDelay, func() (protocol.GoalUsageSourceResult, error) {
				return s.persistSubagentGoalUsageObservationForSlot(ctx, slot, child.TaskID, observation, goalID, goalSessionKey)
			})
			if err != nil {
				s.LoggerFor(ctx).Warn("记录 Room nxs 子任务 Goal usage 失败",
					"session_key", goalSessionKey,
					"goal_id", goalID,
					"scope_round_id", goalUsageScopeRoundIDForRoomSlot(slot),
					"source_round_id", slot.AgentRoundID,
					"task_id", child.TaskID,
					"err", err,
				)
				continue
			}
			settled = append(settled, runtimehost.SubagentUsageSettlement{
				TaskID:      child.TaskID,
				Observation: observation,
			})
			slot.mutable.goal.ClearSubagentUsagePending(child.TaskID, observation)
			if result.Goal != nil {
				s.bindRoomGoalUsageForScope(slot, result.Goal.SessionKey, result.Goal.ID)
			}
		}
		return settled
	}

	for _, child := range observations {
		slot.mutable.goal.MarkSubagentUsagePending(child.TaskID, child.Observation)
	}
	attributed := slot.childGoalIDForUsage() != "" && !slot.goalRuntimeIgnored() && s.goals != nil
	return runtimehost.RecordSubagentGoalUsageFallback(ctx, s.Runtime, slot.RuntimeSessionKey, observations, attributed, func(ctx context.Context, usage protocol.GoalUsage) {
		s.recordGoalUsageDeltaForSlot(ctx, slot, usage)
	})
}

func (s *Service) persistSubagentGoalUsageObservationForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	taskID string,
	observation goalsvc.SubagentUsageObservation,
	goalID string,
	goalSessionKey string,
) (protocol.GoalUsageSourceResult, error) {
	recorder, ok := s.goals.(runtimehost.GoalUsageSourceRecorder)
	if !ok || slot == nil {
		return protocol.GoalUsageSourceResult{}, nil
	}
	result, err := recorder.RecordUsageSourceSnapshot(ctx, runtimehost.BuildSubagentUsageSourceSnapshot(
		goalUsageOwnerUserIDForRoomSlot(ctx, slot),
		slot.RuntimeSessionKey,
		taskID,
		goalID,
		goalUsageSessionKeyForRoomSlot(slot, goalSessionKey),
		slot.AgentRoundID,
		goalUsageScopeRoundIDForRoomSlot(slot),
		observation,
	))
	if err == nil && result.Goal != nil {
		s.bindRoomGoalUsageForScope(slot, result.Goal.SessionKey, result.Goal.ID)
	}
	return result, err
}

func closeGoalUsageForSlot(slot *activeRoomSlot) {
	if slot == nil {
		return
	}
	slot.closeGoalUsage()
}

func clearGoalUsageForSlot(slot *activeRoomSlot) {
	if slot == nil {
		return
	}
	slot.clearGoalUsage()
}

func (s *Service) beginRoomGoalUsageFinalizing(sessionKey string) {
	sessionKey = strings.TrimSpace(sessionKey)
	if sessionKey == "" {
		return
	}
	for _, roundValue := range s.rounds.snapshot() {
		if roundValue == nil || strings.TrimSpace(roundValue.SessionKey) != sessionKey {
			continue
		}
		for _, slot := range roundValue.Slots {
			if slot != nil {
				slot.beginGoalUsageFinalizing()
			}
		}
	}
}

func (s *Service) activateGoalUsageForSlot(
	ctx context.Context,
	slot *activeRoomSlot,
	goalID string,
) error {
	if slot == nil || slot.goalRuntimeIgnored() {
		return nil
	}
	goalID = strings.TrimSpace(goalID)
	unlockScope := s.lockRoomGoalUsageScope(ctx, slot)
	defer unlockScope()
	if goalID != "" {
		if err := s.flushRoomSubagentUsageBeforeExternalBind(ctx, slot); err != nil {
			// 只要还有当前进程已知 checkpoint 未能落库，就不能建立 from-now
			// 边界；否则 retry 会在 bind 后把旧累计误归新 Goal。
			return err
		}
		if binder, ok := s.goals.(runtimehost.GoalUsageScopeBinder); ok {
			binding := protocol.GoalUsageScopeBinding{
				OwnerUserID:    goalUsageOwnerUserIDForRoomSlot(ctx, slot),
				GoalSessionKey: goalUsageSessionKeyForRoomSlot(slot, goalSessionKeyForSlot(slot)),
				SourceKind:     protocol.GoalUsageSourceKindNXSTask,
				ScopeRoundID:   goalUsageScopeRoundIDForRoomSlot(slot),
				GoalID:         goalID,
				BoundAt:        time.Now().UTC(),
			}
			if err := runtimehost.BindGoalUsageScopeFromNow(ctx, binder, s.goalUsageRetryBaseDelay, binding); err != nil {
				// durable bind 是 Reset 的前置条件。失败时保持旧 Goal/baseline，
				// 由 Goal service 把错误表面化并回滚新建 Goal。
				return err
			}
		}
	}
	activateGoalUsageForSlot(ctx, slot, goalID)
	return nil
}

func activateGoalUsageForSlot(_ context.Context, slot *activeRoomSlot, goalID string) {
	if slot == nil || slot.goalRuntimeIgnored() {
		return
	}
	goalID = strings.TrimSpace(goalID)
	if goalID != "" && slot.goalUsageActiveForGoal(goalID) {
		return
	}
	slot.setGoalBinding(goalSessionKeyForSlot(slot), goalID)
	slot.setGoalUsageClaimPending(false)
	snapshot := slotAssistantGoalUsageSnapshot(slot, slot.mutable.goal.LastGoalAssistantMessage())
	slot.resetGoalUsage(snapshot)
}

// goalCancellationProvider 是用户取消当前 Room Goal 所需的最小 Goal 能力。
type goalCancellationProvider interface {
	CurrentOptional(context.Context, string) (*protocol.Goal, error)
	Clear(context.Context, string) (bool, error)
}

// cancelActiveRoomGoalForUser 定义用户取消的边界：只清除 active Goal，
// 不把暂停或已完成的历史 Goal 重新解释为取消，也不触发新的续跑。
func (s *Service) cancelActiveRoomGoalForUser(
	ctx context.Context,
	sessionKey string,
	content string,
) error {
	if !isGoalCancellationRequest(content) {
		return nil
	}
	provider, ok := s.goals.(goalCancellationProvider)
	if !ok {
		return nil
	}
	goal, err := provider.CurrentOptional(ctx, strings.TrimSpace(sessionKey))
	if errors.Is(err, goalsvc.ErrGoalNotFound) || goal == nil {
		return nil
	}
	if err != nil {
		return err
	}
	if protocol.NormalizeGoalStatus(goal.Status) != protocol.GoalStatusActive {
		return nil
	}
	_, err = provider.Clear(ctx, goal.ID)
	if errors.Is(err, goalsvc.ErrGoalNotFound) {
		return nil
	}
	if err == nil {
		s.LoggerFor(ctx).Info("用户取消 Room active Goal",
			"session_key", strings.TrimSpace(sessionKey),
			"goal_id", strings.TrimSpace(goal.ID),
			"content", strings.TrimSpace(content),
		)
	}
	return err
}

// isGoalCancellationRequest 只识别短、明确的停止意图，避免把普通讨论中的“停止”误判为取消。
func isGoalCancellationRequest(content string) bool {
	content = normalizeGoalCancellationText(content)
	if content == "" {
		return false
	}
	if content == "算了" || content == "不用了" || content == "取消" || content == "停止" || content == "停下" {
		return true
	}
	for _, phrase := range []string{
		"算了不用了",
		"不用继续",
		"取消这个任务",
		"取消任务",
		"停止这个任务",
		"停止任务",
	} {
		if strings.Contains(content, phrase) {
			return true
		}
	}
	return false
}

func normalizeGoalCancellationText(content string) string {
	content = strings.TrimSpace(strings.ToLower(content))
	var builder strings.Builder
	for _, runeValue := range content {
		if unicode.IsSpace(runeValue) || unicode.IsPunct(runeValue) {
			continue
		}
		builder.WriteRune(runeValue)
	}
	return builder.String()
}

// INPUT: 当前 Room Goal、调用方 Agent/root round、active slots 与 durable Room work。
// OUTPUT: complete 前的第一个 outstanding-work blocker；调用方主 slot 不阻塞自身。
// POS: Room 实时/持久化工作到 Goal 终态 gate 的唯一投影入口。
// RoomGoalCompletionReport 返回共享 Goal complete 的当前 Room 门禁事实。
func (s *Service) RoomGoalCompletionReport(
	ctx context.Context,
	goal protocol.Goal,
	callerAgentID string,
	callerRoundID string,
) (goalsvc.RoomGoalCompletionReport, error) {
	var report goalsvc.RoomGoalCompletionReport
	if !protocol.IsRoomSharedSessionKey(goal.SessionKey) {
		return report, nil
	}
	parsed := protocol.ParseSessionKey(goal.SessionKey)
	conversationID := strings.TrimSpace(parsed.ConversationID)
	if conversationID == "" {
		return report, nil
	}

	// 同一 conversation 的 queue、wake 和 active slot 必须在同一个派发闸门内观察，
	// 避免 wake 交接窗口被误判为 idle。
	lease := s.lockRoomDispatch(goal.SessionKey, conversationID)
	defer lease.Unlock()

	ctx, contextValue, err := s.internalConversationContext(ctx, conversationID, true)
	if err != nil {
		return report, err
	}
	if blocker := s.activeRoomGoalBlocker(goal.SessionKey, conversationID, callerAgentID, callerRoundID); blocker != "" {
		report.Blocker = blocker
		return report, nil
	}
	if s.publicHandoffs != nil {
		inFlight, handoffErr := s.publicHandoffs.GoalCollaborationInFlightAll(
			contextValue.Room.OwnerUserID,
			protocol.GoalCollaborationBinding{
				GoalID:            goal.ID,
				ObjectiveRevision: goal.ObjectiveRevision(),
			},
		)
		if handoffErr != nil {
			return report, handoffErr
		}
		if inFlight {
			report.Blocker = "a Room Goal collaboration handoff has not settled"
			return report, nil
		}
	}
	if blocker, err := s.roomGoalInputQueueBlocker(ctx, contextValue, &goal); err != nil || blocker != "" {
		report.Blocker = blocker
		return report, err
	}
	report.Blocker, err = s.roomGoalDirectedWakeBlocker(contextValue.Room.OwnerUserID, conversationID, &goal)
	return report, err
}

func (s *Service) activeRoomGoalBlocker(
	sessionKey string,
	conversationID string,
	callerAgentID string,
	callerRoundID string,
) string {
	sessionKey = strings.TrimSpace(sessionKey)
	conversationID = strings.TrimSpace(conversationID)
	callerAgentID = strings.TrimSpace(callerAgentID)
	callerRoundID = strings.TrimSpace(callerRoundID)

	for _, roundValue := range s.rounds.snapshotConversation(conversationID) {
		if roundValue == nil ||
			strings.TrimSpace(roundValue.SessionKey) != sessionKey ||
			strings.TrimSpace(roundValue.ConversationID) != conversationID {
			continue
		}
		// public @ 已从模型输出解析，但尚未交接成目标 slot。
		// 它挂在当前 shared Goal 的 Room round 上，清空或注册 slot 后自动解锁。
		if s.rounds.hasPublicMentions(roundValue) {
			return "a Room public-mention wake has not started"
		}
		for _, slot := range roundValue.Slots {
			if slot == nil {
				continue
			}
			slotAgentID := strings.TrimSpace(slot.AgentID)
			isCallerSlot := callerAgentID != "" && callerRoundID != "" &&
				slotAgentID == callerAgentID &&
				(roomRootRoundID(roundValue) == callerRoundID ||
					strings.TrimSpace(roundValue.RoundID) == callerRoundID ||
					strings.TrimSpace(slot.AgentRoundID) == callerRoundID)
			if slot.mutable.goal.HasRunningSubagentTask() {
				if isCallerSlot {
					return fmt.Sprintf("caller agent %s still has running subagent work", callerAgentID)
				}
				return fmt.Sprintf("agent %s still has running subagent work", slotAgentID)
			}
			if slot.isTerminal() {
				if slot.goalUsageSettlementRequired() && !slot.goalUsageTerminalSettled() {
					return fmt.Sprintf("agent %s terminal Goal usage is not settled", slotAgentID)
				}
				continue
			}
			if isCallerSlot {
				continue
			}
			return fmt.Sprintf("agent %s still has an active Room slot", slotAgentID)
		}
	}
	if s.rounds.hasPublicMentionsForConversation(conversationID) {
		return "a Room public-mention wake has not started"
	}
	return ""
}

func (s *Service) roomGoalInputQueueBlocker(
	ctx context.Context,
	contextValue *protocol.ConversationContextAggregate,
	goals ...*protocol.Goal,
) (string, error) {
	if contextValue == nil {
		return "", nil
	}
	entries, err := s.roomInputQueueEntries(ctx, contextValue)
	if err != nil {
		return "", err
	}
	if len(entries) == 0 {
		return "", nil
	}
	var currentGoal *protocol.Goal
	if len(goals) > 0 {
		currentGoal = goals[0]
	}
	for _, entry := range entries {
		binding := protocol.NormalizeGoalCollaborationBinding(
			entry.Item.GoalCollaborationBinding,
		)
		if binding != nil && currentGoal != nil &&
			!roomGoalCollaborationBindingMatchesGoal(currentGoal, binding) {
			continue
		}
		return fmt.Sprintf("Room input queue item %s has not been consumed", strings.TrimSpace(entry.Item.ID)), nil
	}
	return "", nil
}

func (s *Service) roomGoalDirectedWakeBlocker(
	ownerUserID string,
	conversationID string,
	goals ...*protocol.Goal,
) (string, error) {
	pending, err := s.directedWakes.Pending(ownerUserID)
	if err != nil {
		return "", err
	}
	var currentGoal *protocol.Goal
	if len(goals) > 0 {
		currentGoal = goals[0]
	}
	for _, wake := range pending {
		if strings.TrimSpace(wake.Message.ConversationID) != strings.TrimSpace(conversationID) {
			continue
		}
		binding := protocol.NormalizeGoalCollaborationBinding(
			wake.Message.GoalCollaborationBinding,
		)
		if binding != nil && currentGoal != nil &&
			!roomGoalCollaborationBindingMatchesGoal(currentGoal, binding) {
			continue
		}
		return fmt.Sprintf("Room directed wake %s has not started", strings.TrimSpace(wake.WakeID)), nil
	}
	return "", nil
}
