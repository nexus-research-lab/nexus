// INPUT: 已授权 `/goal` 或 UI set_goal、Room member/lead 事实与 Goal service。
// OUTPUT: 服务端验证 lead 后的 Goal、携带 exact client message identity 的
// durable 公区控制记录与 draft 消费。
// POS: Room Goal command 的 conversation 级串行业务边界；不创建普通模型 slot。
package realtime

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"

	roomdomain "github.com/nexus-research-lab/nexus/internal/chat/room"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/service/runtimehost"
)

// SetGoalFromCommand 设置共享 Goal，并把用户控制记录写入 Room 公共历史。
func (s *Service) SetGoalFromCommand(
	ctx context.Context,
	request protocol.GoalCommandRequest,
) (protocol.GoalCommandResult, error) {
	sessionKey, conversationID, err := s.validateChatRequest(ChatRequest{
		SessionKey:                  request.SessionKey,
		Content:                     request.CommandContent,
		ClientRequestID:             request.ClientRequestID,
		ClientMessageID:             request.ClientMessageID,
		RoundID:                     request.RoundID,
		UserMessageID:               request.UserMessageID,
		TargetAgentIDs:              request.TargetAgentIDs,
		DeliveryPolicy:              protocol.ChatDeliveryPolicyAuto,
		TrustedConfigurationContext: true,
	})
	if err != nil {
		return protocol.GoalCommandResult{}, err
	}
	lease := s.lockRoomDispatch(sessionKey, conversationID)
	defer lease.Unlock()
	execution, err := s.prepareRoomChat(ctx, ChatRequest{
		SessionKey:                  sessionKey,
		Content:                     request.CommandContent,
		ClientRequestID:             request.ClientRequestID,
		ClientMessageID:             request.ClientMessageID,
		RoundID:                     request.RoundID,
		UserMessageID:               request.UserMessageID,
		TargetAgentIDs:              request.TargetAgentIDs,
		DeliveryPolicy:              protocol.ChatDeliveryPolicyAuto,
		TrustedConfigurationContext: true,
	})
	if err != nil {
		return protocol.GoalCommandResult{}, err
	}
	if len(execution.targetAgentIDs) != 1 {
		return protocol.GoalCommandResult{}, errors.New("Room Goal requires exactly one lead Agent")
	}
	item, err := runtimehost.CreateGoalFromCommand(ctx, s.goals, request, execution.sessionKey, execution.request.RoundID, execution.targetAgentIDs[0])
	if err != nil {
		return protocol.GoalCommandResult{}, err
	}
	committed := execution.persistGoalCommandRecord(item)
	return protocol.GoalCommandResult{
		Goal:                 item,
		UserMessageCommitted: committed,
		InputSeq:             protocol.Int64FromAny(execution.userMessage[protocol.InputSeqField]),
	}, nil
}

func (e *roomChatExecution) persistGoalCommandRecord(item protocol.Goal) bool {
	if e == nil || e.service == nil {
		return false
	}
	e.userMessage["metadata"] = map[string]any{
		"subtype":                 "goal_set",
		"goal_id":                 item.ID,
		"goal_objective_revision": strconv.FormatInt(item.ObjectiveRevision(), 10),
	}
	e.userMessage["control_only"] = true
	// 普通 Room 消息的 client_message_id 只服务当前连接的 optimistic 替换，
	// 但 goal_set 是 host command 的 durable acceptance receipt。ACK 丢失后，
	// 原 Session 必须能用这个 exact identity 收口，而不能按正文或时间猜测。
	if clientMessageID := e.request.ClientMessageID; clientMessageID != "" {
		e.userMessage["client_message_id"] = clientMessageID
	}
	if err := e.service.persistSharedInlineMessage(
		e.contextValue.Room.OwnerUserID,
		e.conversationID,
		e.userMessage,
	); err != nil {
		e.service.LoggerFor(e.ctx).Error("Goal 已设置，但 Room 控制记录持久化失败",
			"session_key", e.sessionKey,
			"goal_id", item.ID,
			"round_id", e.request.RoundID,
			"err", err,
		)
		return false
	}
	if err := e.service.markConversationStarted(
		e.ctx,
		e.conversationID,
		roomMessageActivityTime(e.userMessage),
	); err != nil {
		e.service.LoggerFor(e.ctx).Warn("Goal 控制记录已持久化，但 conversation draft 状态更新失败",
			"session_key", e.sessionKey,
			"goal_id", item.ID,
			"err", err,
		)
	}
	realtimeUserMessage := protocol.Clone(e.userMessage)
	e.service.broadcastSharedEvent(
		e.ctx,
		e.sessionKey,
		e.roomID,
		roomdomain.WrapMessageEvent(e.roomID, e.conversationID, realtimeUserMessage, e.request.RoundID),
	)
	return true
}

func (s *Service) persistRoomGoalCompletionReceipts(
	ctx context.Context,
	roundValue *activeRoomRound,
	refresh bool,
) {
	if roundValue == nil {
		return
	}
	for _, slot := range roundValue.Slots {
		s.persistRoomGoalCompletionReceipt(ctx, roundValue, slot, refresh)
	}
}

func (s *Service) persistRoomGoalCompletionReceipt(
	ctx context.Context,
	roundValue *activeRoomRound,
	slot *activeRoomSlot,
	refresh bool,
) {
	if strings.TrimSpace(slot.WorkspacePath) == "" || strings.TrimSpace(slot.RuntimeSessionKey) == "" {
		return
	}
	goalID, message, receipt, ok := slot.mutable.goal.PrepareGoalCompletionReceipt(ctx, s.goals, s.LoggerFor(ctx), slot.AgentRoundID, refresh)
	if !ok {
		return
	}
	if err := s.ensureSlotOutputAuthorized(ctx, roundValue, slot); err != nil {
		return
	}
	if roomSlotPublishesPublicOutput(slot) {
		if err := s.persistSharedInlineMessage(roundValue.OwnerUserID, roundValue.ConversationID, message); err != nil {
			s.logRoomGoalCompletionReceiptError(ctx, roundValue, slot, goalID, err)
			return
		}
	}
	if err := s.persistPrivateOverlayMessage(slot, message); err != nil {
		s.logRoomGoalCompletionReceiptError(ctx, roundValue, slot, goalID, err)
		return
	}
	slot.mutable.goal.MarkGoalCompletionReceiptStored(goalID, receipt)
	if roomSlotPublishesPublicOutput(slot) {
		event := roomdomain.WrapMessageEvent(
			roundValue.RoomID,
			roundValue.ConversationID,
			message,
			roundValue.RootRoundID,
		)
		s.broadcastSharedEventWithTimeout(ctx, roundValue.SessionKey, roundValue.RoomID, event)
	}
}

func (s *Service) logRoomGoalCompletionReceiptError(
	ctx context.Context,
	roundValue *activeRoomRound,
	slot *activeRoomSlot,
	goalID string,
	err error,
) {
	s.LoggerFor(ctx).Warn(
		"Room Goal 完成收据持久化失败",
		"session_key", roundValue.SessionKey,
		"goal_id", goalID,
		"round_id", slot.AgentRoundID,
		"err", err,
	)
}

type roomGoalUsageScopeLockEntry struct {
	mu   sync.Mutex
	refs int
}

type roomGoalUsageScopeLockRegistry struct {
	mu      sync.Mutex
	entries map[string]*roomGoalUsageScopeLockEntry
}

func newRoomGoalUsageScopeLockRegistry() roomGoalUsageScopeLockRegistry {
	return roomGoalUsageScopeLockRegistry{
		entries: make(map[string]*roomGoalUsageScopeLockEntry),
	}
}

func (r *roomGoalUsageScopeLockRegistry) lock(key string) func() {
	r.mu.Lock()
	if r.entries == nil {
		r.entries = make(map[string]*roomGoalUsageScopeLockEntry)
	}
	entry := r.entries[key]
	if entry == nil {
		entry = &roomGoalUsageScopeLockEntry{}
		r.entries[key] = entry
	}
	entry.refs++
	r.mu.Unlock()

	entry.mu.Lock()
	return func() {
		entry.mu.Unlock()
		r.mu.Lock()
		entry.refs--
		if entry.refs == 0 && r.entries[key] == entry {
			delete(r.entries, key)
		}
		r.mu.Unlock()
	}
}

func roomGoalUsageScopeLockKey(ctx context.Context, slot *activeRoomSlot) string {
	return strings.Join([]string{
		goalUsageOwnerUserIDForRoomSlot(ctx, slot),
		goalUsageSessionKeyForRoomSlot(slot, goalSessionKeyForSlot(slot)),
		goalUsageScopeRoundIDForRoomSlot(slot),
	}, "\x00")
}

func (s *Service) lockRoomGoalUsageScope(ctx context.Context, slot *activeRoomSlot) func() {
	if slot == nil {
		return func() {}
	}
	return s.goalUsageScopeLocks.lock(roomGoalUsageScopeLockKey(ctx, slot))
}

func (s *Service) roomGoalUsagePersistenceSlotsForScope(
	ctx context.Context,
	origin *activeRoomSlot,
) []*activeRoomSlot {
	if origin == nil {
		return nil
	}
	ownerUserID := goalUsageOwnerUserIDForRoomSlot(ctx, origin)
	sessionKey := goalUsageSessionKeyForRoomSlot(origin, goalSessionKeyForSlot(origin))
	slots := make([]*activeRoomSlot, 0)
	for _, candidate := range s.roomGoalUsageSlotsForScope(origin, sessionKey) {
		if goalUsageOwnerUserIDForRoomSlot(ctx, candidate) != ownerUserID {
			continue
		}
		slots = append(slots, candidate)
	}
	sort.Slice(slots, func(i, j int) bool {
		if slots[i].RuntimeSessionKey != slots[j].RuntimeSessionKey {
			return slots[i].RuntimeSessionKey < slots[j].RuntimeSessionKey
		}
		return slots[i].AgentRoundID < slots[j].AgentRoundID
	})
	return slots
}

// flushRoomSubagentUsageBeforeExternalBind 把当前进程已知的 child pending 先写成
// 旧/空 Goal checkpoint。BindUsageScopeFromNow 随后才能把此刻以前的累计值排除，
// 同时保留运行中 child evidence 作为新 Goal 的 terminal barrier。
func (s *Service) flushRoomSubagentUsageBeforeExternalBind(
	ctx context.Context,
	origin *activeRoomSlot,
) error {
	_, ok := s.goals.(roomGoalUsageSourceRecorder)
	if !ok {
		return nil
	}
	for _, slot := range s.roomGoalUsagePersistenceSlotsForScope(ctx, origin) {
		pending := slot.subagentUsageObservationPendingSnapshot()
		if len(pending) == 0 {
			continue
		}
		taskIDs := make([]string, 0, len(pending))
		for taskID := range pending {
			taskIDs = append(taskIDs, taskID)
		}
		sort.Strings(taskIDs)
		goalID := slot.childGoalIDForUsage()
		goalSessionKey := goalUsageSessionKeyForRoomSlot(slot, goalSessionKeyForSlot(slot))
		for _, taskID := range taskIDs {
			observation := pending[taskID]
			_, err := runtimehost.RetryGoalUsage(ctx, s.goalUsageRetryBaseDelay, func() (protocol.GoalUsageSourceResult, error) {
				return s.persistSubagentGoalUsageObservationForSlot(ctx, slot, taskID, observation, goalID, goalSessionKey)
			})
			if err != nil {
				return fmt.Errorf(
					"flush Room child usage before external Goal bind: runtime=%q task=%q: %w",
					slot.RuntimeSessionKey,
					taskID,
					err,
				)
			}
			slot.mutable.goal.ClearSubagentUsagePending(taskID, observation)
		}
	}
	return nil
}
