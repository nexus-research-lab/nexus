// INPUT: Assignment、Submission、Acceptance、Block 与 Takeover 的模型语义 intent 及宿主签发的 exact responsibility binding。
// OUTPUT: 稳定工具契约与使用最新 snapshot revision、稳定 command id 的统一 MutationResult。
// POS: Work Item 协作生命周期与原子批量派发入口；Attempt bookkeeping 由服务自动完成。
package operation

import (
	"context"
	"errors"

	"github.com/nexus-research-lab/nexus/internal/mcp/command"
	"github.com/nexus-research-lab/nexus/internal/mcp/command/execution/contract"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/service/orchestration"
)

func assignWork(svc contract.Service, sctx contract.Context) command.Operation {
	const operationName = "assign_work"
	return command.Operation{
		Name: operationName,
		Description: "Create and dispatch one Assignment for a ready Work Item to exactly one responsible Agent. " +
			"Only the current coordinator may assign. In an unbound Room conversation round, first call nexus.command with domain=execution and action=inspect, then use its latest allowed_actions; no UI mode switch or new user message is required. Assign other ready members before assigning self, because Room self-assignment enters the exact work lane. " +
			"Use strategy=room_member for a tracked Room handoff and strategy=self for the current Agent. This records ownership; a later subagent remains internal to that owner. " +
			"Assigning sibling Work Items to the same Agent creates a serial queue, not another concurrent Agent slot. Use different Room members for independent managed parallel work, or let one owner's current Work Item use native subagents for local parallelism.",
		SearchHint:  "assign work room handoff responsibility agent",
		InputSchema: assignWorkSchema(),
		Annotations: &command.OperationAnnotations{IdempotentHint: true},
		ContextHandler: func(ctx context.Context, input map[string]any, callContext *command.CallContext) (command.Result, error) {
			var parsed assignWorkInput
			if err := decodeInput(input, &parsed); err != nil {
				return transportErrorResult(err), nil
			}
			actor := sctx.Actor()
			snapshot, command, result := mutationEnvelope(ctx, svc, sctx, actor, parsed.ExecutionID, operationName, input, callContext)
			if result != nil {
				return *result, nil
			}
			response, err := svc.AssignWork(ctx, actor, orchestration.AssignWorkInput{
				ExecutionID:      snapshot.Execution.ID,
				SnapshotRevision: snapshot.Execution.Version,
				CommandID:        command,
				WorkItemID:       parsed.WorkItemID,
				LogicalKey:       parsed.LogicalKey,
				TargetAgentID:    parsed.TargetAgentID,
				ReturnToAgentID:  parsed.ReturnToAgentID,
				Strategy:         parsed.Strategy,
				Reason:           parsed.Reason,
				Instruction:      parsed.Instruction,
				DispatchKind:     parsed.DispatchKind,
			})
			if err == nil && applyMutationResponsibilityAuthority(sctx, response) {
				actor = sctx.Actor()
			}
			return serviceMutation(ctx, svc, actor, response, err), nil
		},
	}
}

func assignWorkBatch(svc contract.Service, sctx contract.Context) command.Operation {
	const operationName = "assign_work_batch"
	return command.Operation{
		Name: operationName,
		Description: "Assign several ready Work Items in one atomic coordinator command. Reuses assign_work authority, target and readiness rules. " +
			"In an unbound Room conversation, enter coordination with execution action=inspect first. Supply each owner and optional reviewer explicitly. " +
			"At most one self assignment, last in the list; after commit the Room actor enters that exact work lane. " +
			"An invalid item rejects the entire batch. Reuse the same request_id only for the exact same input after reconciling an unknown result. " +
			"Same-Agent Room assignments remain a serial queue; future dependency transitions are not automatically scheduled.",
		SearchHint:  "assign batch ready work room dispatch responsibility",
		InputSchema: assignWorkBatchSchema(),
		Annotations: &command.OperationAnnotations{IdempotentHint: true},
		ContextHandler: func(ctx context.Context, input map[string]any, callContext *command.CallContext) (command.Result, error) {
			var parsed assignWorkBatchInput
			if err := decodeInput(input, &parsed); err != nil {
				return transportErrorResult(err), nil
			}
			actor := sctx.Actor()
			snapshot, commandID, rejected := mutationEnvelope(ctx, svc, sctx, actor, parsed.ExecutionID, operationName, input, callContext)
			if rejected != nil {
				return *rejected, nil
			}
			response, err := svc.AssignWorkBatch(ctx, actor, orchestration.AssignWorkBatchInput{
				ExecutionID: snapshot.Execution.ID, SnapshotRevision: snapshot.Execution.Version,
				CommandID: commandID, Assignments: parsed.Assignments,
			})
			if err == nil && applyMutationResponsibilityAuthority(sctx, response) {
				actor = sctx.Actor()
			}
			return serviceMutation(ctx, svc, actor, response, err), nil
		},
	}
}

func submitWork(svc contract.Service, sctx contract.Context) command.Operation {
	const operationName = "submit_work"
	return command.Operation{
		Name: operationName,
		Description: "Append the current Assignment owner's concrete result and evidence as an immutable Submission for the selected reviewer. " +
			"Tool availability, assigned_work, and current_actor are state projections, not proof that this call carries a trusted WorkBinding. " +
			"Only an exact host-issued WorkBinding permits omitting work_item_id, logical_key, and assignment_id; explicit values must match it. In an unbound DM round, provide work_item_id or logical_key; assignment_id remains optional. " +
			"An unbound Room conversational round does not gain mutation authority from explicit identifiers: the verified coordinator must call execution action=inspect (get_execution) first, while another Room actor requires an exact host-issued WorkBinding. " +
			"The backend correlates the Attempt and routes review; downstream hard dependencies remain locked until Acceptance.",
		SearchHint:  "submit work deliverable evidence assignment",
		InputSchema: SubmitWorkInputSchema(),
		Annotations: &command.OperationAnnotations{IdempotentHint: true},
		ContextHandler: func(ctx context.Context, input map[string]any, callContext *command.CallContext) (command.Result, error) {
			var parsed submitWorkInput
			if err := decodeInput(input, &parsed); err != nil {
				return transportErrorResult(err), nil
			}
			actor := sctx.Actor()
			snapshot, command, result := mutationEnvelope(ctx, svc, sctx, actor, parsed.ExecutionID, operationName, input, callContext)
			if result != nil {
				return *result, nil
			}
			sdkSessionID := ""
			toolUseID := ""
			if callContext != nil {
				sdkSessionID = callContext.SessionID
				toolUseID = callContext.RequestID
			}
			response, err := svc.SubmitWork(ctx, actor, orchestration.SubmitWorkInput{
				ExecutionID:       snapshot.Execution.ID,
				SnapshotRevision:  snapshot.Execution.Version,
				CommandID:         command,
				WorkItemID:        parsed.WorkItemID,
				LogicalKey:        parsed.LogicalKey,
				AssignmentID:      parsed.AssignmentID,
				ResultSummary:     parsed.ResultSummary,
				ResultRefs:        parsed.ResultRefs,
				Evidence:          parsed.Evidence,
				RuntimeSessionKey: sctx.RuntimeSessionKey,
				RoomSessionID:     sctx.RoomSessionID,
				SDKSessionID:      sdkSessionID,
				ToolUseID:         toolUseID,
			})
			return serviceMutation(ctx, svc, actor, response, err), nil
		},
	}
}

func reviewWork(svc contract.Service, sctx contract.Context) command.Operation {
	const operationName = "review_work"
	return command.Operation{
		Name: operationName,
		Description: "Append the Assignment-selected reviewer's immutable decision for one Submission. " +
			"Tool availability, assigned_work, and current_actor are state projections, not proof that this call carries a trusted ReviewBinding or WorkBinding. " +
			"Only an exact host-issued ReviewBinding, or a permitted self-review exact WorkBinding, permits omitting submission_id, work_item_id, and logical_key; explicit values must match the bound target. In an unbound DM round, provide at least one of submission_id, work_item_id, or logical_key. " +
			"An unbound Room conversational round does not gain mutation authority from explicit identifiers: the verified coordinator must call execution action=inspect (get_execution) first, while another Room actor requires an exact host-issued ReviewBinding or permitted self-review WorkBinding. " +
			"Accepted requires a passing result for every acceptance criterion and is the only decision that unlocks downstream hard dependencies.",
		SearchHint:  "review accept reject changes requested criteria",
		InputSchema: ReviewWorkInputSchema(),
		Annotations: &command.OperationAnnotations{IdempotentHint: true},
		ContextHandler: func(ctx context.Context, input map[string]any, callContext *command.CallContext) (command.Result, error) {
			var parsed reviewWorkInput
			if err := decodeInput(input, &parsed); err != nil {
				return transportErrorResult(err), nil
			}
			actor := sctx.Actor()
			snapshot, command, result := mutationEnvelope(ctx, svc, sctx, actor, parsed.ExecutionID, operationName, input, callContext)
			if result != nil {
				return *result, nil
			}
			response, err := svc.ReviewWork(ctx, actor, orchestration.ReviewWorkInput{
				ExecutionID:      snapshot.Execution.ID,
				SnapshotRevision: snapshot.Execution.Version,
				CommandID:        command,
				SubmissionID:     parsed.SubmissionID,
				WorkItemID:       parsed.WorkItemID,
				LogicalKey:       parsed.LogicalKey,
				Decision:         parsed.Decision,
				CriteriaResults:  parsed.CriteriaResults,
				Feedback:         parsed.Feedback,
			})
			if err == nil && applyMutationResponsibilityAuthority(sctx, response) {
				actor = sctx.Actor()
			}
			return serviceMutation(ctx, svc, actor, response, err), nil
		},
	}
}

func blockWork(svc contract.Service, sctx contract.Context) command.Operation {
	const operationName = "block_work"
	return command.Operation{
		Name:        operationName,
		Description: "Put one Work Item into waiting_input because a specific external input or authority is missing. Inside an exact trusted WorkBinding, omit work_item_id and logical_key; explicit values must match it. Ordinary Plan dependencies are derived automatically and are not blockers.",
		SearchHint:  "block work external input authority dependency",
		InputSchema: blockWorkSchema(),
		Annotations: &command.OperationAnnotations{IdempotentHint: true},
		ContextHandler: func(ctx context.Context, input map[string]any, callContext *command.CallContext) (command.Result, error) {
			var parsed blockWorkInput
			if err := decodeInput(input, &parsed); err != nil {
				return transportErrorResult(err), nil
			}
			actor := sctx.Actor()
			snapshot, command, result := mutationEnvelope(ctx, svc, sctx, actor, parsed.ExecutionID, operationName, input, callContext)
			if result != nil {
				return *result, nil
			}
			response, err := svc.BlockWork(ctx, actor, orchestration.BlockWorkInput{
				ExecutionID:      snapshot.Execution.ID,
				SnapshotRevision: snapshot.Execution.Version,
				CommandID:        command,
				WorkItemID:       parsed.WorkItemID,
				LogicalKey:       parsed.LogicalKey,
				Reason:           parsed.Reason,
				NeededInput:      parsed.NeededInput,
			})
			return serviceMutation(ctx, svc, actor, response, err), nil
		},
	}
}

func resumeWork(svc contract.Service, sctx contract.Context) command.Operation {
	const operationName = "resume_work"
	return command.Operation{
		Name:        operationName,
		Description: "Reopen one waiting_input Work Item after its exact external blocker is resolved. Inside an exact trusted WorkBinding, omit work_item_id and logical_key; explicit values must match it. Provide resolution evidence; this creates no Assignment and never revives an old Attempt.",
		SearchHint:  "resume unblock work resolved input evidence",
		InputSchema: resumeWorkSchema(),
		Annotations: &command.OperationAnnotations{IdempotentHint: true},
		ContextHandler: func(ctx context.Context, input map[string]any, callContext *command.CallContext) (command.Result, error) {
			var parsed resumeWorkInput
			if err := decodeInput(input, &parsed); err != nil {
				return transportErrorResult(err), nil
			}
			actor := sctx.Actor()
			snapshot, command, result := mutationEnvelope(ctx, svc, sctx, actor, parsed.ExecutionID, operationName, input, callContext)
			if result != nil {
				return *result, nil
			}
			response, err := svc.ResumeWork(ctx, actor, orchestration.ResumeWorkInput{
				ExecutionID:      snapshot.Execution.ID,
				SnapshotRevision: snapshot.Execution.Version,
				CommandID:        command,
				WorkItemID:       parsed.WorkItemID,
				LogicalKey:       parsed.LogicalKey,
				Resolution:       parsed.Resolution,
				Evidence:         parsed.Evidence,
			})
			return serviceMutation(ctx, svc, actor, response, err), nil
		},
	}
}

func takeOverWork(svc contract.Service, sctx contract.Context) command.Operation {
	const operationName = "take_over_work"
	return command.Operation{
		Name: operationName,
		Description: "Coordinator-only atomic replacement of the current responsible Agent after a concrete failure, timeout, conflict, or explicit reassignment need. " +
			"It releases the old Assignment and creates one replacement; never create parallel owners for the same deliverable.",
		SearchHint:  "take over reassign work owner failure timeout",
		InputSchema: takeOverWorkSchema(),
		Annotations: &command.OperationAnnotations{IdempotentHint: true},
		ContextHandler: func(ctx context.Context, input map[string]any, callContext *command.CallContext) (command.Result, error) {
			var parsed takeOverWorkInput
			if err := decodeInput(input, &parsed); err != nil {
				return transportErrorResult(err), nil
			}
			actor := sctx.Actor()
			snapshot, command, result := mutationEnvelope(ctx, svc, sctx, actor, parsed.ExecutionID, operationName, input, callContext)
			if result != nil {
				return *result, nil
			}
			response, err := svc.TakeOverWork(ctx, actor, orchestration.TakeOverWorkInput{
				ExecutionID:      snapshot.Execution.ID,
				SnapshotRevision: snapshot.Execution.Version,
				CommandID:        command,
				WorkItemID:       parsed.WorkItemID,
				LogicalKey:       parsed.LogicalKey,
				TargetAgentID:    parsed.TargetAgentID,
				ReturnToAgentID:  parsed.ReturnToAgentID,
				Strategy:         parsed.Strategy,
				Reason:           parsed.Reason,
				Instruction:      parsed.Instruction,
				DispatchKind:     parsed.DispatchKind,
			})
			if err == nil && applyMutationResponsibilityAuthority(sctx, response) {
				actor = sctx.Actor()
			}
			return serviceMutation(ctx, svc, actor, response, err), nil
		},
	}
}

func bindMutationWorkBinding(
	sctx contract.Context,
	result orchestration.MutationResult,
) bool {
	if result.Outcome != orchestration.MutationApplied &&
		result.Outcome != orchestration.MutationNoOp ||
		sctx.ScopeKind != protocol.ExecutionScopeRoom ||
		result.WorkBinding == nil ||
		result.WorkBinding.Clear ||
		result.WorkBinding.Binding == nil {
		return false
	}
	if sctx.ResponsibilityAuthority != nil {
		return sctx.ResponsibilityAuthority.BindWork(result.WorkBinding.Binding)
	}
	if sctx.WorkBindingState == nil {
		return false
	}
	return sctx.WorkBindingState.Bind(result.WorkBinding.Binding)
}

func applyMutationWorkBindingTransition(
	sctx contract.Context,
	result orchestration.MutationResult,
) bool {
	if bindMutationWorkBinding(sctx, result) {
		return true
	}
	if result.Outcome != orchestration.MutationApplied &&
		result.Outcome != orchestration.MutationNoOp ||
		result.WorkBinding == nil ||
		!result.WorkBinding.Clear {
		return false
	}
	if sctx.ResponsibilityAuthority != nil {
		return sctx.ResponsibilityAuthority.BindCoordination(result.ExecutionID)
	}
	if sctx.WorkBindingState == nil {
		return false
	}
	sctx.WorkBindingState.Clear()
	return true
}

// applyMutationResponsibilityAuthority consumes only host-issued, in-process
// receipts. It advances the complete lane in one generation so the next tool
// call cannot observe a new ExecutionID beside an old ReviewBinding.
func applyMutationResponsibilityAuthority(
	sctx contract.Context,
	result orchestration.MutationResult,
) bool {
	if result.Outcome != orchestration.MutationApplied &&
		result.Outcome != orchestration.MutationNoOp &&
		result.Outcome != orchestration.MutationSuperseded {
		return false
	}
	changed := false
	if sctx.ResponsibilityAuthority != nil && result.ResponsibilityAuthority != nil {
		changed = sctx.ResponsibilityAuthority.BindCoordination(
			result.ResponsibilityAuthority.ExecutionID,
		) || changed
	}
	if result.WorkBinding != nil {
		changed = applyMutationWorkBindingTransition(sctx, result) || changed
	}
	if sctx.ResponsibilityAuthority != nil && result.Snapshot != nil {
		if result.Snapshot.Execution.Status.Terminal() {
			changed = sctx.ResponsibilityAuthority.RevokeExecution(
				result.Snapshot.Execution.ID,
			) || changed
		}
	}
	return changed
}

func mutationEnvelope(
	ctx context.Context,
	svc contract.Service,
	sctx contract.Context,
	actor orchestration.ActorContext,
	executionID string,
	operationName string,
	input map[string]any,
	callContext *command.CallContext,
) (*orchestrationSnapshot, string, *command.Result) {
	snapshot, err := loadSnapshot(ctx, svc, actor, executionID)
	if err != nil {
		if result, ok := recoverableMutationRejection(err); ok {
			return nil, "", &result
		}
		result := transportErrorResult(err)
		return nil, "", &result
	}
	if snapshot == nil {
		result := rejectedResult("no current Execution exists; use prepare_plan_execution with one complete Nexus Plan Document, then commit its sealed proposal")
		return nil, "", &result
	}
	command, err := commandID(sctx, callContext, operationName, input, snapshot.Execution.Version)
	if err != nil {
		result := transportErrorResult(err)
		return nil, "", &result
	}
	return (*orchestrationSnapshot)(snapshot), command, nil
}

// orchestrationSnapshot is a local alias that keeps the helper signature
// readable without introducing another model-facing type.
type orchestrationSnapshot = protocol.ExecutionSnapshot

func serviceMutation(
	ctx context.Context,
	svc contract.Service,
	actor orchestration.ActorContext,
	result orchestration.MutationResult,
	err error,
) command.Result {
	if err != nil {
		return transportErrorResult(err)
	}
	return mutationResult(withFreshExecutionContext(ctx, svc, actor, result))
}

func recordCheckpoint(svc contract.Service, sctx contract.Context) command.Operation {
	const name = "record_checkpoint"
	properties := workReferenceProperties()
	properties["summary"] = stringProperty("Concrete progress observed so far; never a completion claim.")
	properties["next_step"] = stringProperty("Next step after reconciling these artifacts and receipts.")
	properties["artifact_refs"] = map[string]any{"type": "array", "maxItems": 32, "items": stringProperty("Existing artifact reference.")}
	properties["evidence"] = map[string]any{"type": "array", "maxItems": 32, "items": stringProperty("Concrete progress evidence.")}
	properties["effects"] = map[string]any{"type": "array", "maxItems": 32, "items": objectSchema(map[string]any{"operation": stringProperty("External effect needing reconciliation."), "outcome": enumProperty("Unknown outcomes must be reconciled before retry.", "confirmed", "unknown"), "receipt_ref": stringProperty("Durable receipt reference, required for confirmed effects.")}, "operation", "outcome")}
	return command.Operation{Name: name, Description: "Record a meaningful progress checkpoint for your current root Work Item, at most 32 per Attempt. It does not submit, accept, unlock dependencies, or automatically retry anything. Record external effects as unknown when confirmation is missing, and reconcile artifacts/receipts before resuming. The latest checkpoint of the current spec survives takeover as read-only context.", SearchHint: "checkpoint resume progress evidence", InputSchema: objectSchema(properties, "summary", "next_step"), Annotations: &command.OperationAnnotations{IdempotentHint: true}, ContextHandler: func(ctx context.Context, input map[string]any, call *command.CallContext) (command.Result, error) {
		var parsed struct {
			ExecutionID string `json:"execution_id"`
			WorkItemID  string `json:"work_item_id"`
			LogicalKey  string `json:"logical_key"`
			protocol.WorkCheckpointData
		}
		if err := decodeInput(input, &parsed); err != nil {
			return transportErrorResult(err), nil
		}
		actor := sctx.Actor()
		snapshot, id, rejected := mutationEnvelope(ctx, svc, sctx, actor, parsed.ExecutionID, name, input, call)
		if rejected != nil {
			return *rejected, nil
		}
		provider, ok := svc.(interface {
			RecordCheckpoint(context.Context, orchestration.ActorContext, orchestration.RecordCheckpointInput) (orchestration.MutationResult, error)
		})
		if !ok {
			return transportErrorResult(errors.New("checkpoint service unavailable")), nil
		}
		result, err := provider.RecordCheckpoint(ctx, actor, orchestration.RecordCheckpointInput{ExecutionID: snapshot.Execution.ID, SnapshotRevision: snapshot.Execution.Version, CommandID: id, WorkItemID: parsed.WorkItemID, LogicalKey: parsed.LogicalKey, Data: parsed.WorkCheckpointData})
		return serviceMutation(ctx, svc, actor, result, err), nil
	}}
}

func abandonExecution(svc contract.Service, sctx contract.Context) command.Operation {
	const operationName = "abandon_execution"
	return command.Operation{
		Name: operationName,
		Description: "Atomically cancel the explicitly referenced current transient Execution without a successor while preserving immutable submissions, acceptances and audit history. " +
			"Use only for explicit abandonment, never for a Goal-bound Execution or a route change within the same objective.",
		SearchHint:  "abandon cancel stop transient execution objective no successor",
		InputSchema: abandonExecutionSchema(),
		Annotations: &command.OperationAnnotations{
			DestructiveHint: true,
			IdempotentHint:  true,
		},
		ContextHandler: func(
			ctx context.Context,
			input map[string]any,
			callContext *command.CallContext,
		) (command.Result, error) {
			var parsed abandonExecutionInput
			if err := decodeInput(input, &parsed); err != nil {
				return transportErrorResult(err), nil
			}
			actor := sctx.Actor()
			snapshot, err := loadSnapshot(ctx, svc, actor, parsed.ExecutionID)
			if err != nil {
				return transportErrorResult(err), nil
			}
			if snapshot == nil {
				return rejectedResult("explicit execution was not found"), nil
			}
			command, commandErr := commandID(sctx, callContext, operationName, input, 0)
			if commandErr != nil {
				return transportErrorResult(commandErr), nil
			}
			result, serviceErr := svc.AbandonExecution(
				ctx,
				actor,
				orchestration.AbandonExecutionInput{
					ExecutionID:      snapshot.Execution.ID,
					SnapshotRevision: snapshot.Execution.Version,
					CommandID:        command,
					Reason:           parsed.Reason,
				},
			)
			if serviceErr != nil {
				return transportErrorResult(serviceErr), nil
			}
			applyMutationResponsibilityAuthority(sctx, result)
			contextActor := actor
			if result.Outcome != orchestration.MutationRejected {
				contextActor.ExecutionID = ""
				contextActor.WorkBinding = nil
				contextActor.ReviewBinding = nil
			}
			return mutationResult(withFreshExecutionContext(ctx, svc, contextActor, result)), nil
		},
	}
}
