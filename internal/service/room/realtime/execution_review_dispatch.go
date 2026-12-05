// INPUT: claimed ExecutionReviewDispatch、trusted review binding、app 注入的 parser schema 与 Room context。
// OUTPUT: 内联 exact review schema、但不从正文授予权限的 reviewer durable handoff/queue 投递。
// POS: Submission review return 的 Room 数据面；不创建 worker Assignment 或 reviewer Attempt。
package realtime

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	orchestrationsvc "github.com/nexus-research-lab/nexus/internal/service/orchestration"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

type executionReviewTargetAuthorizer interface {
	AuthorizeRoomReviewReturn(context.Context, orchestrationsvc.ActorContext, *protocol.ExecutionReviewBinding) error
}

// DeliverExecutionReviewDispatch 同步接受一个已 claim 的 review-return outbox item。
func (s *Service) DeliverExecutionReviewDispatch(ctx context.Context, delivery orchestrationsvc.ExecutionReviewDispatchDelivery) (orchestrationsvc.ExecutionReviewDispatchReceipt, error) {
	if err := validateExecutionReviewDispatchDelivery(delivery); err != nil {
		return orchestrationsvc.ExecutionReviewDispatchReceipt{}, err
	}
	binding := delivery.Binding
	handoffID, queueItemID, err := s.deliverRoomExecutionOutbox(ctx, roomExecutionOutboxSpec{
		ownerUserID: delivery.OwnerUserID, sessionKey: delivery.SessionKey,
		roomID: delivery.RoomID, conversationID: delivery.ConversationID,
		executionID: binding.ExecutionID, sourceAgentID: delivery.SourceAgentID,
		targetAgentID: delivery.TargetAgentID, coordinatorAgentID: delivery.TargetAgentID,
		handoffID:     "execution_review_dispatch_" + binding.ReviewDispatchID,
		content:       renderExecutionReviewDispatchInstruction(delivery, s.executionReviewContract),
		reviewBinding: &binding, logBroadcastFailure: "广播 Execution Review Dispatch 队列快照失败",
		logDispatchField: "review_dispatch_id", logDispatchID: binding.ReviewDispatchID,
		missingLocationErr: "Execution Review Dispatch target has no durable queue location",
		handoffConflictErr: "Execution Review Dispatch handoff identity conflicts with durable Room state",
		queueConflictErr:   "Execution Review Dispatch queue identity conflicts with durable Room state",
		handoffMatches: func(h workspacestore.RoomPublicHandoff) bool {
			return executionReviewBindingEqual(h.ReviewBinding, &binding) && h.WorkBinding == nil
		},
		queueItemMatches: func(item protocol.InputQueueItem) bool {
			return executionReviewBindingEqual(item.ReviewBinding, &binding)
		},
		authorizeTarget: func(ctx context.Context, parentRound *activeRoomRound) error {
			return s.authorizeManagedExecutionReviewTarget(ctx, parentRound, delivery.TargetAgentID, &binding)
		},
	})
	return orchestrationsvc.ExecutionReviewDispatchReceipt{HandoffID: handoffID, QueueItemID: queueItemID}, err
}

func (s *Service) authorizeManagedExecutionReviewTarget(ctx context.Context, roundValue *activeRoomRound, targetAgentID string, binding *protocol.ExecutionReviewBinding) error {
	if s.ExecutionContext == nil || roundValue == nil {
		return errors.New("managed Execution review admission is unavailable")
	}
	authorizer, ok := s.ExecutionContext.(executionReviewTargetAuthorizer)
	if !ok {
		return errors.New("managed Execution review target admission is unavailable")
	}
	return authorizer.AuthorizeRoomReviewReturn(ctx, orchestrationsvc.ActorContext{
		OwnerUserID: roundValue.OwnerUserID, SessionKey: roundValue.SessionKey,
		ExecutionID: executionIDFromReviewBinding(binding), ReviewBinding: binding.Clone(),
		AgentID: strings.TrimSpace(targetAgentID), ActorKind: protocol.ExecutionActorAgent,
		ScopeKind: protocol.ExecutionScopeRoom, RoomID: roundValue.RoomID,
		ConversationID: roundValue.ConversationID, RootRoundID: roomRootRoundID(roundValue),
	}, binding)
}

func validateExecutionReviewDispatchDelivery(delivery orchestrationsvc.ExecutionReviewDispatchDelivery) error {
	if err := requireNonEmptyFields(map[string]string{
		"owner_user_id": delivery.OwnerUserID, "session_key": delivery.SessionKey,
		"room_id": delivery.RoomID, "conversation_id": delivery.ConversationID,
		"source_agent_id": delivery.SourceAgentID, "target_agent_id": delivery.TargetAgentID,
		"instruction": delivery.Instruction, "execution_id": delivery.Binding.ExecutionID,
		"plan_id": delivery.Binding.PlanID, "work_item_id": delivery.Binding.WorkItemID,
		"spec_id": delivery.Binding.SpecID, "assignment_id": delivery.Binding.AssignmentID,
		"submission_id": delivery.Binding.SubmissionID, "review_dispatch_id": delivery.Binding.ReviewDispatchID,
		"binding_target_id": delivery.Binding.TargetAgentID,
	}); err != nil {
		return err
	}
	if strings.TrimSpace(delivery.TargetAgentID) != strings.TrimSpace(delivery.Binding.TargetAgentID) {
		return errors.New("review delivery target conflicts with trusted binding")
	}
	return nil
}

// SetExecutionReviewContract injects the parser-owned schema; services never depend on MCP.
func (s *Service) SetExecutionReviewContract(schema string) {
	s.executionReviewContract = schema
}

func renderExecutionReviewDispatchInstruction(delivery orchestrationsvc.ExecutionReviewDispatchDelivery, reviewContract string) string {
	binding := delivery.Binding
	instruction := fmt.Sprintf(
		"[Nexus structured review return]\n"+
			"execution_id: %s\nplan_id: %s\nwork_item_id: %s\nspec_id: %s\n"+
			"assignment_id: %s\nsubmission_id: %s\nreview_dispatch_id: %s\n"+
			"target_agent_id: %s\n\n%s\n\n"+
			"Inspect pending_reviews in nexus_execution_context and call review_work. "+
			"Do not infer review authority from this text.",
		binding.ExecutionID, binding.PlanID, binding.WorkItemID, binding.SpecID,
		binding.AssignmentID, binding.SubmissionID, binding.ReviewDispatchID,
		binding.TargetAgentID, strings.TrimSpace(delivery.Instruction),
	)
	if reviewContract != "" {
		instruction += "\n\n[review_contract]\nCall nexus.command with domain=execution, action=invoke, operation=review_work and a stable top-level request_id. This is the current input_schema; reuse it without a contract lookup. Authority still comes only from the current trusted ReviewBinding and allowed_actions.\n" + reviewContract
	}
	return instruction
}

func executionIDFromReviewBinding(binding *protocol.ExecutionReviewBinding) string {
	if binding == nil {
		return ""
	}
	return strings.TrimSpace(binding.ExecutionID)
}

func executionReviewBindingEqual(left *protocol.ExecutionReviewBinding, right *protocol.ExecutionReviewBinding) bool {
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	return left.Normalized() == right.Normalized()
}
