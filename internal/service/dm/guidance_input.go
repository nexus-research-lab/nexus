// INPUT: DM 持久引导队列、当前运行 round 与最新 session 元数据。
// OUTPUT: 原子预留且等待 applied ACK 的 PostToolUse 上下文，以及确认后归入实际回复的 durable user 消息。
// POS: DM 引导消息的唯一注入与确认入口；预留与队列编辑共用派发锁。
package dm

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"time"

	dmdomain "github.com/nexus-research-lab/nexus/internal/chat/dm"
	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	"github.com/nexus-research-lab/nexus/internal/service/runtimehost"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	sdkhook "github.com/nexus-research-lab/nexus-agent-sdk-bridge/hook"
)

func (s *Service) withInputQueueGuidanceHook(
	options agentclient.Options,
	sessionKey string,
	location workspacestore.InputQueueLocation,
) agentclient.Options {
	return runtimectx.WithPostToolUseGuidanceHook(options, s.inputQueueGuidanceHook(sessionKey, location))
}

func (s *Service) inputQueueGuidanceHook(
	sessionKey string,
	location workspacestore.InputQueueLocation,
) sdkhook.Callback {
	return func(ctx context.Context, input sdkhook.Input, _ string) (sdkhook.Output, error) {
		ctx = runtimehost.ContextWithExactOwner(ctx, location.OwnerUserID)
		if !runtimehost.IsGuidanceHookEvent(input) {
			return sdkhook.Output{}, nil
		}
		unlock, lockErr := s.dispatchLocks.lock(ctx, sessionKey)
		if lockErr != nil {
			return sdkhook.Output{}, lockErr
		}
		defer unlock()
		runningRoundIDs := s.Runtime.GetRunningRoundIDs(sessionKey)
		if len(runningRoundIDs) == 0 {
			return sdkhook.Output{}, nil
		}
		supportsAppliedAck := s.Runtime != nil && s.Runtime.SupportsHookResponseAck(sessionKey)
		if supportsAppliedAck {
			if s.hasPendingInputQueueGuidance(sessionKey, runningRoundIDs...) {
				return sdkhook.Output{}, nil
			}
		} else {
			for _, roundID := range runningRoundIDs {
				if err := s.confirmPendingInputQueueGuidance(ctx, sessionKey, location, roundID, nil); err != nil {
					return sdkhook.Output{}, err
				}
			}
		}
		items, err := s.InputQueue.SnapshotGuidance(location, runningRoundIDs...)
		if err != nil {
			return sdkhook.Output{}, err
		}
		if len(items) == 0 {
			return sdkhook.Output{}, nil
		}
		if _, err := s.currentGuidanceSession(location, sessionKey); err != nil {
			return sdkhook.Output{}, err
		}
		prepared := make(map[string]preparedDMGuidance, len(items))
		for _, item := range items {
			sourceRoundID := inputQueueItemRoundID(item)
			targetRoundID := textutil.FirstNonEmpty(item.RootRoundID, runningRoundIDs[0])
			runtimeContent, renderErr := s.renderRuntimeContentWithAttachments(ctx, item.Content, item.Attachments)
			if renderErr != nil {
				return sdkhook.Output{}, renderErr
			}
			prepared[item.ID] = preparedDMGuidance{
				item:          item,
				sourceRoundID: sourceRoundID,
				targetRoundID: targetRoundID,
				content:       runtimeContent.PlainText(),
			}
		}
		pending := s.registerPendingInputQueueGuidance(sessionKey, items, prepared)
		if len(pending) == 0 {
			return sdkhook.Output{}, nil
		}
		if activeRoundIDs := s.Runtime.GetRunningRoundIDs(sessionKey); !slices.Equal(activeRoundIDs, runningRoundIDs) {
			for _, guidance := range pending {
				s.clearPendingInputQueueGuidance(sessionKey, guidance.targetRoundID)
			}
			return sdkhook.Output{}, nil
		}

		inputs := make([]runtimectx.GuidedInput, 0, len(pending))
		for _, guidance := range pending {
			inputs = append(inputs, runtimectx.GuidedInput{RoundID: guidance.sourceRoundID, Content: guidance.content})
		}
		ackRoundIDs := slices.Clone(runningRoundIDs)
		ackOwnerUserID := pending[0].item.OwnerUserID
		ackPending := slices.Clone(pending)

		return runtimehost.GuidanceHookOutput(inputs, func() {
			ackCtx := runtimehost.ContextWithQueueOwner(context.Background(), ackOwnerUserID)
			for _, roundID := range ackRoundIDs {
				if ackErr := s.confirmPendingInputQueueGuidance(ackCtx, sessionKey, location, roundID, ackPending); ackErr != nil {
					s.LoggerFor(ackCtx).Warn("确认 DM 引导 applied ACK 失败，保留为后续队列输入", "round_id", roundID, "err", ackErr)
				}
			}
		}), nil
	}
}

func (s *Service) hasPendingInputQueueGuidance(sessionKey string, roundIDs ...string) bool {
	s.inputQueueGuidanceMu.Lock()
	defer s.inputQueueGuidanceMu.Unlock()
	for _, roundID := range roundIDs {
		if len(s.inputQueueGuidancePending[pendingDMGuidanceKey(sessionKey, roundID)]) > 0 {
			return true
		}
	}
	return false
}

func (s *Service) hasInFlightInputQueueGuidance(itemID string) bool {
	itemID = strings.TrimSpace(itemID)
	if itemID == "" {
		return false
	}
	s.inputQueueGuidanceMu.Lock()
	defer s.inputQueueGuidanceMu.Unlock()
	for _, pending := range s.inputQueueGuidancePending {
		if slices.ContainsFunc(pending, func(guidance preparedDMGuidance) bool { return guidance.item.ID == itemID }) {
			return true
		}
	}
	return false
}

func (s *Service) registerPendingInputQueueGuidance(
	sessionKey string,
	items []protocol.InputQueueItem,
	prepared map[string]preparedDMGuidance,
) []preparedDMGuidance {
	s.inputQueueGuidanceMu.Lock()
	defer s.inputQueueGuidanceMu.Unlock()
	if s.inputQueueGuidancePending == nil {
		s.inputQueueGuidancePending = make(map[string][]preparedDMGuidance)
	}
	registered := make([]preparedDMGuidance, 0, len(prepared))
	for _, item := range items {
		guidance, ok := prepared[item.ID]
		if !ok {
			continue
		}
		key := pendingDMGuidanceKey(sessionKey, guidance.targetRoundID)
		if slices.ContainsFunc(s.inputQueueGuidancePending[key], func(item preparedDMGuidance) bool {
			return item.item.ID == guidance.item.ID
		}) {
			continue
		}
		s.inputQueueGuidancePending[key] = append(s.inputQueueGuidancePending[key], guidance)
		registered = append(registered, guidance)
	}
	return registered
}

func (s *Service) confirmPendingInputQueueGuidance(
	ctx context.Context,
	sessionKey string,
	location workspacestore.InputQueueLocation,
	roundID string,
	expected []preparedDMGuidance,
) error {
	key := pendingDMGuidanceKey(sessionKey, roundID)
	s.inputQueueGuidanceMu.Lock()
	defer s.inputQueueGuidanceMu.Unlock()
	pending := s.inputQueueGuidancePending[key]
	if len(pending) == 0 {
		return nil
	}
	selected := pending
	remaining := []preparedDMGuidance(nil)
	if len(expected) > 0 {
		expectedByID := make(map[string]preparedDMGuidance, len(expected))
		for _, guidance := range expected {
			expectedByID[guidance.item.ID] = guidance
		}
		selected = make([]preparedDMGuidance, 0, len(expected))
		remaining = make([]preparedDMGuidance, 0, len(pending))
		for _, guidance := range pending {
			if expectedGuidance, ok := expectedByID[guidance.item.ID]; ok && samePreparedDMGuidance(guidance, expectedGuidance) {
				selected = append(selected, guidance)
			} else {
				remaining = append(remaining, guidance)
			}
		}
		if len(selected) == 0 {
			return nil
		}
	}
	sessionItem, err := s.currentGuidanceSession(location, sessionKey)
	if err != nil {
		return err
	}
	items := make([]protocol.InputQueueItem, 0, len(selected))
	prepared := make(map[string]preparedDMGuidance, len(selected))
	for _, guidance := range selected {
		items = append(items, guidance.item)
		prepared[guidance.item.ID] = guidance
	}
	claimed, snapshot, err := s.InputQueue.DispatchPreparedGuidance(location, items, roundID)
	if err != nil {
		return err
	}
	if len(claimed) == 0 {
		s.setPendingInputQueueGuidanceLocked(key, remaining)
		return nil
	}
	for _, item := range claimed {
		guidance := prepared[item.ID]
		updatedSession, persistErr := s.persistGuidanceUserMessage(ctx, location, sessionItem, guidanceUserMessage{
			userMessageID:   textutil.FirstNonEmpty(guidance.item.SourceMessageID, "msg_user_"+strings.TrimSpace(guidance.sourceRoundID)),
			sourceRoundID:   guidance.sourceRoundID,
			targetRoundID:   guidance.targetRoundID,
			content:         guidance.item.Content,
			attachments:     guidance.item.Attachments,
			clientMessageID: guidance.item.ClientMessageID,
			agentRoundID:    guidance.item.AgentRoundID,
		})
		if persistErr != nil {
			restored, restoreErr := s.RestoreInputQueueItems(location, claimed)
			if restoreErr == nil {
				restoredByID := make(map[string]protocol.InputQueueItem, len(restored))
				for _, restoredItem := range restored {
					restoredByID[restoredItem.ID] = restoredItem
				}
				retry := slices.Clone(remaining)
				for _, guidance := range selected {
					if restoredItem, ok := restoredByID[guidance.item.ID]; ok {
						guidance.item = restoredItem
						retry = append(retry, guidance)
					}
				}
				s.setPendingInputQueueGuidanceLocked(key, retry)
			}
			return errors.Join(persistErr, restoreErr)
		}
		sessionItem = updatedSession
	}
	s.setPendingInputQueueGuidanceLocked(key, remaining)
	s.broadcastInputQueueSnapshot(ctx, sessionKey, snapshot)
	return nil
}

func (s *Service) setPendingInputQueueGuidanceLocked(key string, pending []preparedDMGuidance) {
	if len(pending) == 0 {
		delete(s.inputQueueGuidancePending, key)
		return
	}
	s.inputQueueGuidancePending[key] = pending
}

func (s *Service) clearPendingInputQueueGuidance(sessionKey string, roundID string) {
	s.inputQueueGuidanceMu.Lock()
	defer s.inputQueueGuidanceMu.Unlock()
	delete(s.inputQueueGuidancePending, pendingDMGuidanceKey(sessionKey, roundID))
}

func pendingDMGuidanceKey(sessionKey string, roundID string) string {
	return strings.TrimSpace(sessionKey) + "\x00" + strings.TrimSpace(roundID)
}

type preparedDMGuidance struct {
	item          protocol.InputQueueItem
	sourceRoundID string
	targetRoundID string
	content       string
}

func samePreparedDMGuidance(current preparedDMGuidance, expected preparedDMGuidance) bool {
	current.item.QueueOrder = 0
	current.item.UpdatedAt = 0
	expected.item.QueueOrder = 0
	expected.item.UpdatedAt = 0
	return reflect.DeepEqual(current, expected)
}

func (s *Service) currentGuidanceSession(
	location workspacestore.InputQueueLocation,
	sessionKey string,
) (protocol.Session, error) {
	item, _, err := s.Files.ForOwner(location.OwnerUserID).FindSession(
		[]string{location.WorkspacePath},
		sessionKey,
	)
	if err != nil {
		return protocol.Session{}, err
	}
	if item == nil {
		return protocol.Session{}, fmt.Errorf("DM guidance session not found: %s", sessionKey)
	}
	return *item, nil
}

// guidanceUserMessage 是一条已被 runtime 确认消费、归入 targetRoundID 的用户补充。
type guidanceUserMessage struct {
	userMessageID   string
	sourceRoundID   string
	targetRoundID   string
	content         string
	attachments     []protocol.ChatAttachment
	clientMessageID string
	agentRoundID    string
	// metadata 只由宿主事件设置，使注入行渲染为触发分隔条。
	metadata map[string]string
}

func (s *Service) persistGuidanceUserMessage(
	ctx context.Context,
	location workspacestore.InputQueueLocation,
	sessionItem protocol.Session,
	guidance guidanceUserMessage,
) (protocol.Session, error) {
	targetRoundID := guidance.targetRoundID
	messageValue := dmdomain.BuildUserRoundMarker(
		sessionItem,
		targetRoundID,
		guidance.sourceRoundID,
		guidance.userMessageID,
		protocol.NewInputSeq(),
		guidance.content,
		protocol.ChatDeliveryPolicyGuide,
		guidance.attachments,
	)
	if clientMessageID := strings.TrimSpace(guidance.clientMessageID); clientMessageID != "" {
		messageValue["client_message_id"] = clientMessageID
	}
	if agentRoundID := strings.TrimSpace(guidance.agentRoundID); agentRoundID != "" {
		messageValue["agent_round_id"] = agentRoundID
	}
	messageValue = decorateHostTriggerMessage(messageValue, guidance.metadata)
	if err := s.History.ForOwner(location.OwnerUserID).AppendOverlayMessage(
		location.WorkspacePath,
		sessionItem.SessionKey,
		messageValue,
	); err != nil {
		return sessionItem, err
	}
	if err := s.markRoomConversationStarted(ctx, sessionItem.SessionKey, time.Now().UTC()); err != nil {
		return sessionItem, err
	}
	updatedSession, metaErr := s.refreshSessionMetaAfterMessageForOwner(
		location.OwnerUserID,
		location.WorkspacePath,
		protocol.SessionTranscriptWorkspace(location.WorkspacePath, sessionItem),
		sessionItem,
		messageValue,
	)
	if updatedSession != nil {
		sessionItem = *updatedSession
	}
	event := dmdomain.WrapSessionMessageEvent(sessionItem, messageValue, "durable", targetRoundID)
	s.broadcastEventWithTimeout(ctx, sessionItem.SessionKey, event)
	return sessionItem, metaErr
}
