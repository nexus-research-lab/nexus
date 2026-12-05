// INPUT: coordinator-authorized transient Execution abandon/replace commands and complete initial Plan graphs.
// OUTPUT: atomic Execution+Plan creation, graph terminalization, successor linkage, and idempotent audit events.
// POS: objective-boundary lifecycle transitions that cannot be expressed as an in-Execution Plan revision.
package orchestration

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

const successorExecutionPayloadKey = "successor_execution_id"

// CreateWithPlan 原子创建 Execution 及其首个 active Plan。
func (r *Repository) CreateWithPlan(ctx context.Context, command CreateWithPlanCommand) (*protocol.ExecutionSnapshot, error) {
	if err := validateMeta(command.Meta); err != nil {
		return nil, err
	}
	if err := validateMeta(command.Plan.Meta); err != nil {
		return nil, err
	}
	now := r.currentTime()
	command.Meta.CreatedAt = timeOr(command.Meta.CreatedAt, now)
	command.Plan.Meta.CreatedAt = timeOr(command.Plan.Meta.CreatedAt, now)
	execution, criteriaJSON, metadataJSON, err := prepareExecutionInsert(command.Execution, now)
	if err != nil {
		return nil, err
	}
	if execution.ReplacesExecutionID != "" && execution.GoalID == "" {
		return nil, fmt.Errorf("%w: only a Goal revision successor may replace a predecessor during initial Plan creation", ErrInvariant)
	}
	plan, workItems, dependencies, err := prepareInitialPlan(command.Plan, execution.ID, now)
	if err != nil {
		return nil, err
	}
	if existing, findErr := r.findEventByCommand(ctx, r.db, execution.ID, command.Meta.CommandID); findErr != nil {
		return nil, findErr
	} else if existing != nil {
		if existing.Type != protocol.ExecutionEventCreated {
			return nil, ErrCommandConflict
		}
		return r.GetSnapshot(ctx, execution.ID)
	}

	err = storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		if execution.GoalID != "" && execution.GoalObjectiveRevision > 1 && execution.ReplacesExecutionID == "" {
			if err := r.validateFencedGoalRevisionSuccessor(ctx, tx, execution); err != nil {
				return err
			}
		}
		if err := r.claimGoalExecutionMaterialization(ctx, tx, execution, command.Meta.CommandID, command.Meta.CreatedAt); err != nil {
			return err
		}
		if execution.ReplacesExecutionID != "" {
			if err := r.validateGoalRevisionSuccessor(ctx, tx, execution); err != nil {
				return err
			}
		}
		if err := r.insertExecutionRow(ctx, tx, execution, criteriaJSON, metadataJSON); err != nil {
			return err
		}
		if err := r.ensureGoalConfirmationReceiptTx(ctx, tx, execution); err != nil {
			return err
		}
		if err := r.persistPlanGraph(ctx, tx, plan, workItems, dependencies, true); err != nil {
			return err
		}
		createdMeta := command.Meta
		createdMeta.Payload = nil
		if err := r.insertEvent(ctx, tx, r.commandEvent(execution.ID, protocol.ExecutionEventCreated, createdMeta, protocol.ExecutionEvent{
			EntityType: protocol.ExecutionEntityExecution, EntityID: execution.ID, EntityVersion: execution.Version,
		})); err != nil {
			return err
		}
		return r.insertEvent(ctx, tx, r.commandEvent(execution.ID, protocol.ExecutionEventPlanActivated, command.Plan.Meta, protocol.ExecutionEvent{
			EntityType: protocol.ExecutionEntityPlan, EntityID: plan.ID, EntityVersion: plan.Version, PlanID: plan.ID,
		}))
	})
	if err != nil {
		return nil, err
	}
	return r.GetSnapshot(ctx, execution.ID)
}

// ReplaceWithPlan 原子替代当前 transient Execution 并创建带首个 active Plan 的后继 Execution。
func (r *Repository) ReplaceWithPlan(ctx context.Context, command ReplaceWithPlanCommand) (*protocol.ExecutionSnapshot, error) {
	command.ExecutionID = strings.TrimSpace(command.ExecutionID)
	if command.ExecutionID == "" || command.Reason == "" {
		return nil, fmt.Errorf("%w: replacement requires current Execution and reason", ErrInvariant)
	}
	if err := validateExpectedVersion(command.ExpectedExecutionVersion, "expected execution version"); err != nil {
		return nil, err
	}
	for _, meta := range []CommandMeta{command.Meta, command.SuccessorMeta, command.Plan.Meta} {
		if err := validateMeta(meta); err != nil {
			return nil, err
		}
	}
	if replay, err := r.replayedSuccessor(ctx, r.db, command.ExecutionID, command.Meta.CommandID); err != nil {
		return nil, err
	} else if replay != "" {
		return r.GetSnapshot(ctx, replay)
	}

	now := r.currentTime()
	command.Meta.CreatedAt = timeOr(command.Meta.CreatedAt, now)
	command.SuccessorMeta.CreatedAt = timeOr(command.SuccessorMeta.CreatedAt, now)
	command.Plan.Meta.CreatedAt = timeOr(command.Plan.Meta.CreatedAt, now)
	successor, criteriaJSON, metadataJSON, err := prepareExecutionInsert(command.Successor, now)
	if err != nil {
		return nil, err
	}
	if successor.ReplacesExecutionID != command.ExecutionID {
		return nil, fmt.Errorf("%w: successor predecessor link is invalid", ErrInvariant)
	}
	plan, workItems, dependencies, err := prepareInitialPlan(command.Plan, successor.ID, now)
	if err != nil {
		return nil, err
	}

	replayedID, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (string, error) {
		if replay, replayErr := r.replayedSuccessor(ctx, tx, command.ExecutionID, command.Meta.CommandID); replayErr != nil || replay != "" {
			return replay, replayErr
		}
		current, err := r.getExecution(ctx, tx, command.ExecutionID)
		if err != nil {
			return "", err
		}
		if current == nil {
			return "", sql.ErrNoRows
		}
		if current.Version != command.ExpectedExecutionVersion || !current.Status.Current() {
			return "", ErrVersionConflict
		}
		if strings.TrimSpace(current.GoalID) != "" {
			return "", fmt.Errorf("%w: Goal-bound Execution cannot use transient replacement", ErrInvariant)
		}
		if err = validateSuccessorScope(*current, successor); err != nil {
			return "", err
		}
		result, err := r.exec(ctx, tx, `
UPDATE executions SET status = 'superseded', version = version + 1, updated_at = ?
WHERE execution_id = ? AND version = ? AND goal_id IS NULL AND status IN ('active', 'waiting', 'paused')`,
			r.timestamp(now), current.ID, command.ExpectedExecutionVersion,
		)
		if err != nil {
			return "", err
		}
		if err = requireOne(result); err != nil {
			return "", err
		}
		if err = r.terminalizeExecutionGraph(ctx, tx, current.ID, protocol.ExecutionStatusSuperseded, command.Meta.CommandID, command.Reason, now); err != nil {
			return "", err
		}
		if err = r.insertExecutionRow(ctx, tx, successor, criteriaJSON, metadataJSON); err != nil {
			return "", err
		}
		if err = r.ensureGoalConfirmationReceiptTx(ctx, tx, successor); err != nil {
			return "", err
		}
		if err = r.persistPlanGraph(ctx, tx, plan, workItems, dependencies, true); err != nil {
			return "", err
		}
		oldMeta := command.Meta
		oldMeta.Payload = map[string]any{"reason": command.Reason, successorExecutionPayloadKey: successor.ID}
		if err = r.insertEvent(ctx, tx, r.commandEvent(current.ID, protocol.ExecutionEventSuperseded, oldMeta, protocol.ExecutionEvent{
			EntityType: protocol.ExecutionEntityExecution, EntityID: current.ID, EntityVersion: command.ExpectedExecutionVersion + 1,
		})); err != nil {
			return "", err
		}
		newMeta := command.SuccessorMeta
		newMeta.Payload = map[string]any{"reason": command.Reason, "replaces_execution_id": current.ID}
		if err = r.insertEvent(ctx, tx, r.commandEvent(successor.ID, protocol.ExecutionEventCreated, newMeta, protocol.ExecutionEvent{
			EntityType: protocol.ExecutionEntityExecution, EntityID: successor.ID, EntityVersion: successor.Version,
		})); err != nil {
			return "", err
		}
		return "", r.insertEvent(ctx, tx, r.commandEvent(successor.ID, protocol.ExecutionEventPlanActivated, command.Plan.Meta, protocol.ExecutionEvent{
			EntityType: protocol.ExecutionEntityPlan, EntityID: plan.ID, EntityVersion: plan.Version, PlanID: plan.ID,
		}))
	})
	if err != nil {
		return nil, err
	}
	if replayedID != "" {
		return r.GetSnapshot(ctx, replayedID)
	}
	return r.GetSnapshot(ctx, successor.ID)
}

// Abandon 原子取消当前 transient Execution，不创建后继。
func (r *Repository) Abandon(ctx context.Context, command AbandonCommand) (*protocol.ExecutionSnapshot, error) {
	command.ExecutionID = strings.TrimSpace(command.ExecutionID)
	command.Reason = strings.TrimSpace(command.Reason)
	if command.ExecutionID == "" || command.Reason == "" {
		return nil, fmt.Errorf("%w: abandon requires current Execution and reason", ErrInvariant)
	}
	command.Meta.Payload = mergeStateEventPayload(command.Meta.Payload, map[string]any{"reason": command.Reason})
	return r.runMutation(ctx, command.ExecutionID, command.ExpectedExecutionVersion, command.Meta, protocol.ExecutionEventCancelled,
		func(tx *sql.Tx) (protocol.ExecutionEvent, error) {
			current, err := r.getExecution(ctx, tx, command.ExecutionID)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if current == nil {
				return protocol.ExecutionEvent{}, sql.ErrNoRows
			}
			if strings.TrimSpace(current.GoalID) != "" {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: Goal-bound Execution cannot be abandoned", ErrInvariant)
			}
			result, err := r.exec(ctx, tx, `
UPDATE executions SET status = 'cancelled'
WHERE execution_id = ? AND version = ? AND goal_id IS NULL AND status IN ('active', 'waiting', 'paused')`,
				command.ExecutionID, command.ExpectedExecutionVersion+1,
			)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if err = requireOne(result); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if err = r.terminalizeExecutionGraph(ctx, tx, command.ExecutionID, protocol.ExecutionStatusCancelled, command.Meta.CommandID, command.Reason, r.currentTime()); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			return protocol.ExecutionEvent{
				EntityType:    protocol.ExecutionEntityExecution,
				EntityID:      command.ExecutionID,
				EntityVersion: command.ExpectedExecutionVersion + 1,
			}, nil
		},
	)
}

func prepareExecutionInsert(item protocol.Execution, now time.Time) (protocol.Execution, string, string, error) {
	item.ID = strings.TrimSpace(item.ID)
	item.OwnerUserID = strings.TrimSpace(item.OwnerUserID)
	item.SessionKey = strings.TrimSpace(item.SessionKey)
	item.RoomID = strings.TrimSpace(item.RoomID)
	item.ConversationID = strings.TrimSpace(item.ConversationID)
	item.CoordinatorAgentID = strings.TrimSpace(item.CoordinatorAgentID)
	item.Objective = strings.TrimSpace(item.Objective)
	item.GoalID = strings.TrimSpace(item.GoalID)
	item.RecoveryOfExecutionID = strings.TrimSpace(item.RecoveryOfExecutionID)
	item.ReplacesExecutionID = strings.TrimSpace(item.ReplacesExecutionID)
	item.RootRoundID = strings.TrimSpace(item.RootRoundID)
	item.TriggerMessageID = strings.TrimSpace(item.TriggerMessageID)
	if err := protocol.ValidateExecutionProjectionLimit("completion_criteria", len(item.CompletionCriteria)); err != nil {
		return protocol.Execution{}, "", "", err
	}
	criteria := make([]string, 0, len(item.CompletionCriteria))
	for _, criterion := range item.CompletionCriteria {
		if criterion = strings.TrimSpace(criterion); criterion != "" {
			criteria = append(criteria, criterion)
		}
	}
	item.CompletionCriteria = criteria
	if item.ID == "" || item.OwnerUserID == "" || item.SessionKey == "" ||
		item.CoordinatorAgentID == "" || item.Objective == "" || len(item.CompletionCriteria) == 0 {
		return protocol.Execution{}, "", "", fmt.Errorf("%w: execution identity, owner, session, coordinator, objective and completion criteria are required", ErrInvariant)
	}
	if item.ID == item.ReplacesExecutionID {
		return protocol.Execution{}, "", "", fmt.Errorf("%w: Execution cannot replace itself", ErrInvariant)
	}
	switch item.ScopeKind {
	case protocol.ExecutionScopeDM:
		if item.RoomID != "" || item.ConversationID != "" {
			return protocol.Execution{}, "", "", fmt.Errorf("%w: DM execution cannot carry Room identity", ErrInvariant)
		}
	case protocol.ExecutionScopeRoom:
		if item.RoomID == "" || item.ConversationID == "" {
			return protocol.Execution{}, "", "", fmt.Errorf("%w: Room execution requires room and conversation identity", ErrInvariant)
		}
	default:
		return protocol.Execution{}, "", "", fmt.Errorf("%w: execution scope %q is invalid", ErrInvariant, item.ScopeKind)
	}
	if item.Status == "" {
		item.Status = protocol.ExecutionStatusActive
	}
	if item.Status != protocol.ExecutionStatusActive {
		return protocol.Execution{}, "", "", fmt.Errorf("%w: new Execution must be active", ErrInvariant)
	}
	if item.Version != 0 && item.Version != 1 {
		return protocol.Execution{}, "", "", fmt.Errorf("%w: new execution version must be 1", ErrInvariant)
	}
	item.Version = 1
	item.CreatedAt = timeOr(item.CreatedAt, now)
	item.UpdatedAt = timeOr(item.UpdatedAt, item.CreatedAt)
	criteriaJSON, err := marshalSlice(item.CompletionCriteria)
	if err != nil {
		return protocol.Execution{}, "", "", err
	}
	metadataJSON, err := marshalMap(item.Metadata)
	if err != nil {
		return protocol.Execution{}, "", "", err
	}
	return item, criteriaJSON, metadataJSON, nil
}

func (r *Repository) insertExecutionRow(ctx context.Context, tx *sql.Tx, item protocol.Execution, criteriaJSON, metadataJSON string) error {
	_, err := r.exec(ctx, tx, `
INSERT INTO executions (
    execution_id, owner_user_id, session_key, scope_kind,
    room_id, conversation_id, coordinator_agent_id, origin, objective,
    completion_criteria_json, goal_id, goal_objective_revision,
    goal_activation_origin, goal_activation_reason, recovery_of_execution_id,
    replaces_execution_id, root_round_id, trigger_message_id, status, version,
    created_at, updated_at, completed_at, metadata_json
) VALUES (`+storage.Placeholders(9)+`,`+r.jsonPlaceholder()+`,`+storage.Placeholders(13)+`,`+r.jsonPlaceholder()+`)`,
		item.ID, item.OwnerUserID, item.SessionKey, item.ScopeKind,
		nullString(item.RoomID), nullString(item.ConversationID), nullString(item.CoordinatorAgentID),
		item.Origin, item.Objective, criteriaJSON, nullString(item.GoalID),
		item.GoalObjectiveRevision, nullString(string(item.GoalActivationOrigin)),
		nullString(string(item.GoalActivationReason)), nullString(item.RecoveryOfExecutionID),
		nullString(item.ReplacesExecutionID), nullString(item.RootRoundID),
		nullString(item.TriggerMessageID), item.Status, item.Version,
		r.timestamp(item.CreatedAt), r.timestamp(item.UpdatedAt), nullTime(item.CompletedAt), metadataJSON,
	)
	return err
}

func prepareInitialPlan(
	command WritePlanCommand,
	executionID string,
	now time.Time,
) (protocol.ExecutionPlanRevision, []PlanWorkItem, []protocol.ExecutionPlanDependency, error) {
	plan := command.Plan
	plan.ID = strings.TrimSpace(plan.ID)
	plan.ExecutionID = strings.TrimSpace(plan.ExecutionID)
	if plan.ID == "" || plan.ExecutionID != executionID || plan.Revision != 1 ||
		plan.Status != protocol.PlanRevisionStatusActive || strings.TrimSpace(plan.BasePlanID) != "" ||
		command.ExpectedPlanVersion != 0 || command.SupersedeActiveWork {
		return protocol.ExecutionPlanRevision{}, nil, nil, fmt.Errorf("%w: first Plan must be a new active revision 1 without a base", ErrInvariant)
	}
	normalized, dependencies, err := normalizeAndValidatePlan(plan, command.WorkItems, command.Dependencies, now)
	if err != nil {
		return protocol.ExecutionPlanRevision{}, nil, nil, err
	}
	plan.Version = 1
	plan.CreatedAt = timeOr(plan.CreatedAt, now)
	activatedAt := now
	plan.ActivatedAt = &activatedAt
	return plan, normalized, dependencies, nil
}

func validateSuccessorScope(current protocol.Execution, successor protocol.Execution) error {
	if successor.ID == current.ID ||
		successor.OwnerUserID != current.OwnerUserID ||
		successor.SessionKey != current.SessionKey ||
		successor.ScopeKind != current.ScopeKind ||
		successor.RoomID != current.RoomID ||
		successor.ConversationID != current.ConversationID ||
		successor.CoordinatorAgentID != current.CoordinatorAgentID ||
		successor.GoalID != "" ||
		successor.GoalObjectiveRevision != 0 ||
		successor.GoalActivationOrigin != "" ||
		successor.GoalActivationReason != "" {
		return fmt.Errorf("%w: successor must preserve transient execution scope and coordinator", ErrInvariant)
	}
	return nil
}

func (r *Repository) terminalizeExecutionGraph(
	ctx context.Context,
	tx *sql.Tx,
	executionID string,
	executionStatus protocol.ExecutionStatus,
	commandID string,
	reason string,
	now time.Time,
) error {
	planStatus := protocol.PlanRevisionStatusCancelled
	workStatus := protocol.WorkItemStatusCancelled
	attemptStatus := protocol.WorkAttemptStatusCancelled
	if executionStatus == protocol.ExecutionStatusSuperseded {
		planStatus = protocol.PlanRevisionStatusSuperseded
		workStatus = protocol.WorkItemStatusSuperseded
		attemptStatus = protocol.WorkAttemptStatusInterrupted
	}
	terminalReason := "execution " + string(executionStatus) + ": " + strings.TrimSpace(reason)
	activePlanUpdate := `UPDATE execution_plan_revisions SET status = ?, version = version + 1`
	activePlanArgs := []any{planStatus}
	if planStatus == protocol.PlanRevisionStatusSuperseded {
		activePlanUpdate += `, superseded_at = ?`
		activePlanArgs = append(activePlanArgs, r.timestamp(now))
	}
	activePlanUpdate += ` WHERE execution_id = ? AND status = 'active'`
	activePlanArgs = append(activePlanArgs, executionID)
	if _, err := r.exec(ctx, tx, activePlanUpdate, activePlanArgs...); err != nil {
		return err
	}
	if _, err := r.exec(ctx, tx, `UPDATE execution_plan_revisions SET status = 'cancelled', version = version + 1 WHERE execution_id = ? AND status = 'proposed'`, executionID); err != nil {
		return err
	}
	if _, err := r.exec(ctx, tx, `UPDATE execution_work_item_states SET status = ?, block_reason = NULL, needed_input = NULL, version = version + 1, updated_at = ? WHERE execution_id = ? AND status IN ('open', 'waiting_input')`, workStatus, r.timestamp(now), executionID); err != nil {
		return err
	}
	if err := r.enqueueAttemptCancellations(ctx, tx, cancellationAttemptScope{ExecutionID: executionID}, commandID, terminalReason, now); err != nil {
		return err
	}
	if _, err := r.exec(ctx, tx, `UPDATE execution_attempts SET status = ?, failure_reason = ?, version = version + 1, finished_at = ? WHERE execution_id = ? AND status IN ('pending', 'running')`, attemptStatus, terminalReason, r.timestamp(now), executionID); err != nil {
		return err
	}
	for _, table := range []string{"execution_dispatches", "execution_review_dispatches"} {
		if _, err := r.exec(ctx, tx, `UPDATE `+table+` SET status = 'cancelled', last_error = ?, version = version + 1, updated_at = ?, lease_owner = NULL, lease_expires_at = NULL WHERE execution_id = ? AND status IN ('pending', 'claimed', 'failed')`, terminalReason, r.timestamp(now), executionID); err != nil {
			return err
		}
	}
	_, err := r.exec(ctx, tx, `UPDATE execution_work_assignments SET status = 'released', version = version + 1, released_at = ? WHERE execution_id = ? AND status IN ('assigned', 'active')`, r.timestamp(now), executionID)
	return err
}

func (r *Repository) replayedSuccessor(ctx context.Context, queryer sqlQueryer, executionID, commandID string) (string, error) {
	event, err := r.findEventByCommand(ctx, queryer, executionID, commandID)
	if err != nil || event == nil {
		return "", err
	}
	if event.Type != protocol.ExecutionEventSuperseded {
		return "", ErrCommandConflict
	}
	successor, _ := event.Payload[successorExecutionPayloadKey].(string)
	successor = strings.TrimSpace(successor)
	if successor == "" {
		return "", fmt.Errorf("%w: replacement event has no successor", ErrInvariant)
	}
	return successor, nil
}
