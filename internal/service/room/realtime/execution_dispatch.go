// INPUT: orchestration Assignment target preflight、current Spec/accepted dependency WorkContract、structured Dispatch 与 Room context。
// OUTPUT: 不依赖 @ 文本、带可执行输入的 slot/queue 投递，以及 managed Execution target admission。
// POS: Execution outbox 到 Room realtime 数据面的消费侧适配器。
package realtime

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"

	roomdomain "github.com/nexus-research-lab/nexus/internal/chat/room"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	orchestrationsvc "github.com/nexus-research-lab/nexus/internal/service/orchestration"
	roomsvc "github.com/nexus-research-lab/nexus/internal/service/room"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

type executionTargetAuthorizer interface {
	AuthorizeRoomRuntimeTarget(context.Context, orchestrationsvc.ActorContext, *protocol.ExecutionWorkBinding) error
}

type executionAttemptActivator interface {
	ActivateRoomAttempt(context.Context, orchestrationsvc.ActorContext, orchestrationsvc.RoomAttemptActivationInput) error
}

type executionAttemptTerminalizer interface {
	FinishRoomAttempt(context.Context, orchestrationsvc.ActorContext, orchestrationsvc.RoomAttemptTerminalInput) error
}

type roomExecutionOutboxSpec struct {
	ownerUserID         string
	sessionKey          string
	roomID              string
	conversationID      string
	executionID         string
	sourceAgentID       string
	targetAgentID       string
	coordinatorAgentID  string
	handoffID           string
	content             string
	workBinding         *protocol.ExecutionWorkBinding
	reviewBinding       *protocol.ExecutionReviewBinding
	logBroadcastFailure string
	logDispatchField    string
	logDispatchID       string
	missingLocationErr  string
	handoffConflictErr  string
	queueConflictErr    string
	wrapPermanent       func(error) error
	handoffMatches      func(workspacestore.RoomPublicHandoff) bool
	queueItemMatches    func(protocol.InputQueueItem) bool
	customizeQueueItem  func(*protocol.InputQueueItem)
	authorizeTarget     func(context.Context, *activeRoomRound) error
}

func (s *Service) deliverRoomExecutionOutbox(ctx context.Context, spec roomExecutionOutboxSpec) (string, string, error) {
	wrapPermanent := spec.wrapPermanent
	if wrapPermanent == nil {
		wrapPermanent = func(err error) error { return err }
	}
	contextValue, err := s.rooms.GetConversationContextForSystem(ctx, spec.conversationID)
	if err != nil {
		return "", "", err
	}
	if err = requireGroupRoomContext(contextValue); err != nil {
		return "", "", wrapPermanent(err)
	}
	if err = authorizeAssignmentTargetContext(contextValue, orchestrationsvc.AssignmentTargetRequest{
		OwnerUserID: spec.ownerUserID, SessionKey: spec.sessionKey, ExecutionID: spec.executionID,
		RoomID: spec.roomID, ConversationID: spec.conversationID,
		ActorAgentID: spec.sourceAgentID, TargetAgentID: spec.targetAgentID,
		Strategy: protocol.AssignmentStrategyRoomMember,
	}); err != nil {
		return "", "", wrapPermanent(err)
	}
	accepted, existingQueueItemID, err := s.ensureRoomExecutionHandoff(spec, wrapPermanent)
	if err != nil {
		return "", "", err
	}
	if accepted {
		return spec.handoffID, existingQueueItemID, nil
	}
	parentRound := &activeRoomRound{
		SessionKey: spec.sessionKey, RoomID: contextValue.Room.ID, ConversationID: contextValue.Conversation.ID,
		CoordinatorAgentID: strings.TrimSpace(spec.coordinatorAgentID), RoomType: contextValue.Room.RoomType,
		Context: contextValue, RoundID: spec.handoffID, RootRoundID: spec.handoffID,
		OwnerUserID: contextValue.Room.OwnerUserID,
	}
	if err = spec.authorizeTarget(ctx, parentRound); err != nil {
		return "", "", err
	}
	return s.enqueueRoomExecutionOutbox(ctx, contextValue, parentRound, spec, wrapPermanent)
}

func (s *Service) ensureRoomExecutionHandoff(spec roomExecutionOutboxSpec, wrapPermanent func(error) error) (bool, string, error) {
	handoff, inserted, err := s.publicHandoffs.Detect(spec.ownerUserID, workspacestore.RoomPublicHandoff{
		HandoffID: spec.handoffID, ConversationID: spec.conversationID, RoomID: spec.roomID,
		RootRoundID: spec.handoffID, SourceAgentRoundID: spec.handoffID, SourceMessageID: spec.handoffID,
		SourceAgentID: spec.sourceAgentID, TargetAgentID: spec.targetAgentID, Content: spec.content,
		WorkBinding: spec.workBinding, ReviewBinding: spec.reviewBinding,
	})
	if err != nil {
		return false, "", err
	}
	if !spec.handoffMatches(handoff) ||
		strings.TrimSpace(handoff.SourceAgentID) != strings.TrimSpace(spec.sourceAgentID) ||
		strings.TrimSpace(handoff.TargetAgentID) != strings.TrimSpace(spec.targetAgentID) {
		return false, "", wrapPermanent(errors.New(spec.handoffConflictErr))
	}
	if inserted || strings.TrimSpace(handoff.Status) == "detected" {
		if err = s.publicHandoffs.MarkSourceFinished(spec.ownerUserID, spec.conversationID, spec.handoffID); err != nil {
			return false, "", err
		}
		handoff.Status = "source_finished"
	}
	if executionDispatchHandoffAccepted(handoff.Status) {
		return true, strings.TrimSpace(handoff.QueueItemID), nil
	}
	return false, "", nil
}

func (s *Service) enqueueRoomExecutionOutbox(
	ctx context.Context,
	contextValue *protocol.ConversationContextAggregate,
	parentRound *activeRoomRound,
	spec roomExecutionOutboxSpec,
	wrapPermanent func(error) error,
) (string, string, error) {
	if contextValue == nil || parentRound == nil {
		return "", "", errors.New("durable Room input queue is unavailable")
	}
	targetAgentID := strings.TrimSpace(spec.targetAgentID)
	sourceAgentID := strings.TrimSpace(spec.sourceAgentID)
	ownerUserID := strings.TrimSpace(spec.ownerUserID)
	locations, err := s.roomInputQueueLocationsByAgent(ctx, contextValue)
	if err != nil {
		return "", "", err
	}
	location, ok := locations[targetAgentID]
	if !ok {
		return "", "", wrapPermanent(errors.New(spec.missingLocationErr))
	}
	item := protocol.InputQueueItem{
		ID: spec.handoffID, Scope: protocol.InputQueueScopeRoom, SessionKey: location.Location.SessionKey,
		RoomID: spec.roomID, ConversationID: spec.conversationID, AgentID: targetAgentID,
		SourceAgentID: sourceAgentID, SourceMessageID: spec.handoffID, HandoffID: spec.handoffID,
		TargetAgentIDs: []string{targetAgentID}, Source: protocol.InputQueueSourceAgentRoomMessage,
		Content: spec.content, DeliveryPolicy: protocol.ChatDeliveryPolicyQueue,
		OwnerUserID: ownerUserID, RootRoundID: roomRootRoundID(parentRound),
		WorkBinding: spec.workBinding.Clone(), ReviewBinding: spec.reviewBinding.Clone(),
	}
	if spec.customizeQueueItem != nil {
		spec.customizeQueueItem(&item)
	}
	items, inserted, err := s.InputQueue.EnqueueBounded(location.Location, item, 0)
	if errors.Is(err, workspacestore.ErrContinuationStopped) {
		return "", "", wrapPermanent(err)
	}
	if err != nil {
		return "", "", err
	}
	if !inserted {
		for _, existing := range items {
			if existing.ID == spec.handoffID || strings.TrimSpace(existing.HandoffID) == spec.handoffID {
				item = existing
				break
			}
		}
		if !spec.queueItemMatches(item) {
			return "", "", wrapPermanent(errors.New(spec.queueConflictErr))
		}
	}
	if err = s.publicHandoffs.MarkQueued(ownerUserID, spec.conversationID, spec.handoffID, item.ID); err != nil {
		return "", "", err
	}
	if err = s.broadcastRoomInputQueueSnapshot(ctx, spec.sessionKey, contextValue); err != nil {
		s.LoggerFor(ctx).Warn(spec.logBroadcastFailure, spec.logDispatchField, spec.logDispatchID, "err", err)
	}
	if len(s.findActiveDeliverySlotsByAgent(spec.sessionKey, spec.conversationID, []string{targetAgentID})) == 0 {
		s.StartSessionBackgroundTask(spec.sessionKey, ownerUserID, func(taskCtx context.Context) {
			s.dispatchNextInputQueueItem(taskCtx, spec.sessionKey, spec.roomID, spec.conversationID)
		})
	}
	return spec.handoffID, item.ID, nil
}

func requireNonEmptyFields(values map[string]string) error {
	for name, value := range values {
		if strings.TrimSpace(value) == "" {
			return fmt.Errorf("%s is required", name)
		}
	}
	return nil
}

// AuthorizeAssignmentTarget 在 Assignment 写库前验证目标是当前 Room 的 Agent member。
func (s *Service) AuthorizeAssignmentTarget(ctx context.Context, request orchestrationsvc.AssignmentTargetRequest) error {
	if s.rooms == nil {
		return errors.New("Room context store is unavailable")
	}
	contextValue, err := s.rooms.GetConversationContextForSystem(ctx, strings.TrimSpace(request.ConversationID))
	if err != nil {
		return err
	}
	return authorizeAssignmentTargetContext(contextValue, request)
}

func authorizeAssignmentTargetContext(contextValue *protocol.ConversationContextAggregate, request orchestrationsvc.AssignmentTargetRequest) error {
	if err := requireGroupRoomContext(contextValue); err != nil {
		return err
	}
	if strings.TrimSpace(request.OwnerUserID) != strings.TrimSpace(contextValue.Room.OwnerUserID) ||
		strings.TrimSpace(request.RoomID) != strings.TrimSpace(contextValue.Room.ID) ||
		strings.TrimSpace(request.ConversationID) != strings.TrimSpace(contextValue.Conversation.ID) ||
		strings.TrimSpace(request.SessionKey) != protocol.BuildRoomSharedSessionKey(contextValue.Conversation.ID) {
		return errors.New("Assignment target request is outside the Room execution scope")
	}
	targetAgentID := strings.TrimSpace(request.TargetAgentID)
	if targetAgentID == "" || !roomdomain.IsMemberAgent(contextValue.Members, targetAgentID) {
		return roomsvc.ErrRoomMemberNotFound
	}
	if _, ok := findRoomSessionForAgent(contextValue.Sessions, targetAgentID); !ok {
		return errors.New("target Room member has no runtime session")
	}
	return nil
}

// DeliverExecutionDispatch 同步接受一个已 claim 的 outbox item。
// Dispatch 先进入目标的 durable input queue，再由统一 Room delivery path 创建 slot。
func (s *Service) DeliverExecutionDispatch(ctx context.Context, delivery orchestrationsvc.ExecutionDispatchDelivery) (orchestrationsvc.ExecutionDispatchReceipt, error) {
	if err := validateExecutionDispatchDelivery(delivery); err != nil {
		return orchestrationsvc.ExecutionDispatchReceipt{}, orchestrationsvc.PermanentExecutionDispatchDelivery(err)
	}
	if delivery.Kind != protocol.ExecutionDispatchRoomDirected && delivery.Kind != protocol.ExecutionDispatchRoomPublic {
		return orchestrationsvc.ExecutionDispatchReceipt{}, orchestrationsvc.PermanentExecutionDispatchDelivery(errors.New("Room delivery requires a Room Dispatch kind"))
	}
	binding := delivery.Binding
	handoffID, queueItemID, err := s.deliverRoomExecutionOutbox(ctx, roomExecutionOutboxSpec{
		ownerUserID: delivery.OwnerUserID, sessionKey: delivery.SessionKey,
		roomID: delivery.RoomID, conversationID: delivery.ConversationID,
		executionID: binding.ExecutionID, sourceAgentID: delivery.SourceAgentID,
		targetAgentID: delivery.TargetAgentID, coordinatorAgentID: delivery.SourceAgentID,
		handoffID:   "execution_dispatch_" + binding.DispatchID,
		content:     renderExecutionDispatchInstruction(delivery, s.executionSubmissionContract),
		workBinding: &binding, logBroadcastFailure: "广播 Execution Dispatch 队列快照失败",
		logDispatchField: "dispatch_id", logDispatchID: binding.DispatchID,
		missingLocationErr: "Execution Dispatch target has no durable queue location",
		handoffConflictErr: "Execution Dispatch handoff identity conflicts with durable Room state",
		queueConflictErr:   "Execution Dispatch queue identity conflicts with durable Room state",
		wrapPermanent:      orchestrationsvc.PermanentExecutionDispatchDelivery,
		handoffMatches: func(h workspacestore.RoomPublicHandoff) bool {
			return executionWorkBindingEqual(h.WorkBinding, &binding)
		},
		queueItemMatches: func(item protocol.InputQueueItem) bool { return executionWorkBindingEqual(item.WorkBinding, &binding) },
		customizeQueueItem: func(item *protocol.InputQueueItem) {
			if delivery.UserContinuation {
				item.ContinuationPauseRevision = &delivery.ContinuationPauseRevision
				item.Source = protocol.InputQueueSourceHostRecovery
				item.RecoveryExecutionID = binding.ExecutionID
				item.RecoveryTarget = &protocol.ExecutionRecoveryTarget{
					ExecutionID: binding.ExecutionID, WorkItemID: binding.WorkItemID, AttemptID: binding.AttemptID,
				}
			}
		},
		authorizeTarget: func(ctx context.Context, parentRound *activeRoomRound) error {
			return s.authorizeManagedExecutionTarget(ctx, parentRound, delivery.TargetAgentID, &binding)
		},
	})
	return orchestrationsvc.ExecutionDispatchReceipt{HandoffID: handoffID, QueueItemID: queueItemID}, err
}

func (s *Service) ensureExecutionDispatchHandoff(delivery orchestrationsvc.ExecutionDispatchDelivery, handoffID, content string) (bool, orchestrationsvc.ExecutionDispatchReceipt, error) {
	binding := delivery.Binding
	accepted, queueItemID, err := s.ensureRoomExecutionHandoff(roomExecutionOutboxSpec{
		ownerUserID: delivery.OwnerUserID, roomID: delivery.RoomID, conversationID: delivery.ConversationID,
		sourceAgentID: delivery.SourceAgentID, targetAgentID: delivery.TargetAgentID,
		handoffID: handoffID, content: content, workBinding: &binding,
		handoffConflictErr: "Execution Dispatch handoff identity conflicts with durable Room state",
		handoffMatches: func(h workspacestore.RoomPublicHandoff) bool {
			return executionWorkBindingEqual(h.WorkBinding, &binding)
		},
	}, orchestrationsvc.PermanentExecutionDispatchDelivery)
	if err != nil || !accepted {
		return accepted, orchestrationsvc.ExecutionDispatchReceipt{}, err
	}
	return true, orchestrationsvc.ExecutionDispatchReceipt{HandoffID: handoffID, QueueItemID: queueItemID}, nil
}

func executionDispatchHandoffAccepted(status string) bool {
	switch strings.TrimSpace(status) {
	case "queued", "started", "finished", "error", "interrupted":
		return true
	default:
		return false
	}
}

func executionWorkBindingEqual(left *protocol.ExecutionWorkBinding, right *protocol.ExecutionWorkBinding) bool {
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	return strings.TrimSpace(left.ExecutionID) == strings.TrimSpace(right.ExecutionID) &&
		strings.TrimSpace(left.PlanID) == strings.TrimSpace(right.PlanID) &&
		strings.TrimSpace(left.WorkItemID) == strings.TrimSpace(right.WorkItemID) &&
		strings.TrimSpace(left.SpecID) == strings.TrimSpace(right.SpecID) &&
		strings.TrimSpace(left.AssignmentID) == strings.TrimSpace(right.AssignmentID) &&
		strings.TrimSpace(left.AttemptID) == strings.TrimSpace(right.AttemptID) &&
		strings.TrimSpace(left.DispatchID) == strings.TrimSpace(right.DispatchID)
}

func (s *Service) authorizeManagedExecutionTarget(ctx context.Context, roundValue *activeRoomRound, targetAgentID string, binding *protocol.ExecutionWorkBinding) error {
	// 没有 binding 的用户消息与裸 @ 永远属于 conversation lane；Room 中同时存在 active Execution 也不能把通信隐式升级成责任。
	if binding == nil {
		return nil
	}
	if s.ExecutionContext == nil || roundValue == nil {
		return errors.New("managed Execution target admission is unavailable")
	}
	authorizer, ok := s.ExecutionContext.(executionTargetAuthorizer)
	if !ok {
		return errors.New("managed Execution target admission is unavailable")
	}
	return authorizer.AuthorizeRoomRuntimeTarget(ctx, orchestrationsvc.ActorContext{
		OwnerUserID: roundValue.OwnerUserID, SessionKey: roundValue.SessionKey,
		ExecutionID: executionIDFromWorkBinding(binding), AgentID: strings.TrimSpace(targetAgentID),
		ActorKind: protocol.ExecutionActorAgent, ScopeKind: protocol.ExecutionScopeRoom,
		RoomID: roundValue.RoomID, ConversationID: roundValue.ConversationID, RootRoundID: roomRootRoundID(roundValue),
	}, binding)
}

func (e *slotExecution) activateBoundRoomAttempt(actor orchestrationsvc.ActorContext) error {
	if e == nil || e.slot == nil || e.slot.WorkBinding == nil {
		return nil
	}
	if e.service == nil || e.service.ExecutionContext == nil {
		return errors.New("managed Execution Attempt activation is unavailable")
	}
	activator, ok := e.service.ExecutionContext.(executionAttemptActivator)
	if !ok {
		return errors.New("managed Execution Attempt activator is unavailable")
	}
	return activator.ActivateRoomAttempt(e.ctx, actor, orchestrationsvc.RoomAttemptActivationInput{
		Binding: *e.slot.WorkBinding.Clone(), RuntimeSessionKey: e.slot.RuntimeSessionKey, RoomSessionID: e.slot.RoomSessionID,
	})
}

func validateExecutionDispatchDelivery(delivery orchestrationsvc.ExecutionDispatchDelivery) error {
	return requireNonEmptyFields(map[string]string{
		"owner_user_id": delivery.OwnerUserID, "session_key": delivery.SessionKey,
		"room_id": delivery.RoomID, "conversation_id": delivery.ConversationID,
		"source_agent_id": delivery.SourceAgentID, "target_agent_id": delivery.TargetAgentID,
		"instruction": delivery.Instruction, "execution_id": delivery.Binding.ExecutionID,
		"plan_id": delivery.Binding.PlanID, "work_item_id": delivery.Binding.WorkItemID,
		"spec_id": delivery.Binding.SpecID, "assignment_id": delivery.Binding.AssignmentID,
		"attempt_id": delivery.Binding.AttemptID, "dispatch_id": delivery.Binding.DispatchID,
	})
}

// SetExecutionSubmissionContract injects the parser-owned schema without a service-to-MCP dependency.
func (s *Service) SetExecutionSubmissionContract(schema string) {
	s.executionSubmissionContract = schema
}

func renderExecutionDispatchInstruction(delivery orchestrationsvc.ExecutionDispatchDelivery, submissionContract string) string {
	binding := delivery.Binding
	var output strings.Builder
	fmt.Fprintf(&output,
		"[Nexus structured work assignment]\nexecution_id: %s\nplan_id: %s\nwork_item_id: %s\nspec_id: %s\nassignment_id: %s\nattempt_id: %s\ndispatch_id: %s\n",
		binding.ExecutionID, binding.PlanID, binding.WorkItemID, binding.SpecID,
		binding.AssignmentID, binding.AttemptID, binding.DispatchID)
	output.WriteString("\n[work_contract]\ninput_refs:")
	for _, ref := range delivery.WorkContract.InputRefs {
		fmt.Fprintf(&output, "\n- %s", strconv.Quote(strings.TrimSpace(ref)))
	}
	output.WriteString("\noutput_scopes:")
	for _, scope := range delivery.WorkContract.OutputScopes {
		fmt.Fprintf(&output, "\n- mode=%s scope=%s", scope.Mode, strconv.Quote(strings.TrimSpace(scope.Scope)))
	}
	output.WriteString("\naccepted_dependencies:")
	for _, dep := range delivery.WorkContract.AcceptedDependencies {
		fmt.Fprintf(&output,
			"\n- work_item_id=%s logical_key=%s spec_id=%s kind=%s submission_id=%s acceptance_id=%s\n  result_summary: %s\n  result_refs:",
			dep.WorkItemID, strconv.Quote(strings.TrimSpace(dep.LogicalKey)), dep.SpecID, dep.Kind,
			dep.SubmissionID, dep.AcceptanceID, strconv.Quote(dep.ResultSummary))
		for _, ref := range dep.ResultRefs {
			fmt.Fprintf(&output, "\n  - %s", strconv.Quote(strings.TrimSpace(ref)))
		}
	}
	fmt.Fprintf(&output, "\n\n[instruction]\n%s", strings.TrimSpace(delivery.Instruction))
	if submissionContract != "" {
		output.WriteString("\n\n[submission_contract]\nAfter completing this assignment, call nexus.command with domain=execution, action=invoke, operation=submit_work. Supply a unique 8-128 character ASCII request_id at the tool top level; reuse it only for the same intent. Inside this trusted WorkBinding omit identity fields. input must match this schema; evidence and result_refs are arrays of strings. Never invent result/content/deliverable_file aliases.\n")
		output.WriteString(submissionContract)
		output.WriteString("\nThis is the current input_schema; reuse it without a contract lookup. The current trusted WorkBinding and allowed_actions still decide authority.")
	}
	return output.String()
}

func executionIDFromWorkBinding(binding *protocol.ExecutionWorkBinding) string {
	if binding == nil {
		return ""
	}
	return strings.TrimSpace(binding.ExecutionID)
}

func executionIDFromRoomBindings(workBinding *protocol.ExecutionWorkBinding, reviewBinding *protocol.ExecutionReviewBinding) string {
	if workBinding != nil {
		return strings.TrimSpace(workBinding.ExecutionID)
	}
	if reviewBinding != nil {
		return strings.TrimSpace(reviewBinding.ExecutionID)
	}
	return ""
}

func executionDispatchID(binding *protocol.ExecutionWorkBinding) string {
	if binding == nil {
		return ""
	}
	return strings.TrimSpace(binding.DispatchID)
}

func roomCoordinatorAgentID(explicit string, contextValue *protocol.ConversationContextAggregate) string {
	if explicit = strings.TrimSpace(explicit); explicit != "" {
		return explicit
	}
	if contextValue == nil {
		return ""
	}
	return strings.TrimSpace(contextValue.Room.HostAgentID)
}

func firstRoomTargetAgentID(values []string) string {
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			return value
		}
	}
	return ""
}

func roomExecutionActorRole(coordinatorAgentID string, actorAgentID string) orchestrationsvc.ExecutionActorRole {
	if coordinatorAgentID = strings.TrimSpace(coordinatorAgentID); coordinatorAgentID != "" &&
		coordinatorAgentID == strings.TrimSpace(actorAgentID) {
		return orchestrationsvc.ExecutionActorCoordinator
	}
	// Host/lead 缺失时 fail closed；不能让任意第一个 slot 成为 coordinator。
	return orchestrationsvc.ExecutionActorMember
}
