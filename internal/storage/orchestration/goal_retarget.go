// INPUT: durable Goal objective transition and exact old Goal-bound Execution revision.
// OUTPUT: replay-safe predecessor fence with a reserved successor identity；transient graph 被 supersede，既有 terminal graph 保持原终态。
// POS: SQL half of the Goal objective revision rebase saga; successor Plan creation remains a later atomic command.
package orchestration

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// SupersedeGoalRevision 为旧 Goal objective revision 设栅栏，阻止迟到作业；已终结历史保持原状。
func (r *Repository) SupersedeGoalRevision(ctx context.Context, command SupersedeGoalRevisionCommand) (*protocol.ExecutionSnapshot, error) {
	command.ExecutionID = strings.TrimSpace(command.ExecutionID)
	command.GoalID = strings.TrimSpace(command.GoalID)
	command.SuccessorExecutionID = strings.TrimSpace(command.SuccessorExecutionID)
	if command.ExecutionID == "" || command.GoalID == "" ||
		command.SuccessorExecutionID == "" || command.SuccessorExecutionID == command.ExecutionID ||
		command.OldGoalObjectiveRevision <= 0 ||
		command.NewGoalObjectiveRevision != command.OldGoalObjectiveRevision+1 ||
		command.Reason == "" {
		return nil, fmt.Errorf("%w: complete Goal revision supersede identity is required", ErrInvariant)
	}
	if err := validateExpectedVersion(command.ExpectedExecutionVersion, "expected execution version"); err != nil {
		return nil, err
	}
	if err := validateMeta(command.Meta); err != nil {
		return nil, err
	}
	if existing, err := r.findEventByCommand(ctx, r.db, command.ExecutionID, command.Meta.CommandID); err != nil {
		return nil, err
	} else if existing != nil {
		if !goalRevisionSupersedeEventMatches(*existing, command) {
			return nil, ErrCommandConflict
		}
		return r.GetSnapshot(ctx, command.ExecutionID)
	}

	err := storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		if existing, err := r.findEventByCommand(ctx, tx, command.ExecutionID, command.Meta.CommandID); err != nil {
			return err
		} else if existing != nil {
			if !goalRevisionSupersedeEventMatches(*existing, command) {
				return ErrCommandConflict
			}
			return nil
		}
		current, err := r.getExecution(ctx, tx, command.ExecutionID)
		if err != nil {
			return err
		}
		if current == nil {
			return sql.ErrNoRows
		}
		if strings.TrimSpace(current.GoalID) != command.GoalID || current.GoalObjectiveRevision != command.OldGoalObjectiveRevision {
			return fmt.Errorf("%w: old Execution is outside the requested Goal objective revision", ErrInvariant)
		}
		if command.ExpectedOwnerUserID != "" && strings.TrimSpace(current.OwnerUserID) != command.ExpectedOwnerUserID {
			return fmt.Errorf("%w: old Execution belongs to another owner", ErrInvariant)
		}
		now := r.currentTime()
		payload := goalRevisionSupersedePayload(command)
		if !current.Status.Current() {
			if !current.Status.Terminal() {
				return fmt.Errorf("%w: Goal revision predecessor status is invalid", ErrInvariant)
			}
			if existingReservation, err := r.findGoalRevisionSupersedeEvent(ctx, tx, command.ExecutionID, command.GoalID); err != nil {
				return err
			} else if existingReservation != nil {
				return fmt.Errorf("%w: terminal Goal revision already reserved another successor", ErrInvariant)
			}
			if current.Version != command.ExpectedExecutionVersion {
				return ErrVersionConflict
			}
			// 已终结 Execution 保持原终态与图历史，仅推进版本并追加 supersede 预留事件。
			result, err := r.exec(ctx, tx, `
UPDATE executions SET version = version + 1, updated_at = ?
WHERE execution_id = ? AND version = ? AND goal_id = ? AND goal_objective_revision = ?
  AND status IN ('completed', 'failed', 'cancelled', 'superseded')`,
				r.timestamp(now), command.ExecutionID, command.ExpectedExecutionVersion,
				command.GoalID, command.OldGoalObjectiveRevision,
			)
			if err != nil {
				return err
			}
			if err = requireOne(result); err != nil {
				return err
			}
			payload["predecessor_status"] = string(current.Status)
			payload["predecessor_preserved"] = true
		} else {
			if current.Version != command.ExpectedExecutionVersion {
				return ErrVersionConflict
			}
			result, err := r.exec(ctx, tx, `
UPDATE executions SET status = 'superseded', version = version + 1, updated_at = ?
WHERE execution_id = ? AND version = ? AND goal_id = ? AND goal_objective_revision = ?
  AND status IN ('active', 'waiting', 'paused')`,
				r.timestamp(now), command.ExecutionID, command.ExpectedExecutionVersion,
				command.GoalID, command.OldGoalObjectiveRevision,
			)
			if err != nil {
				return err
			}
			if err = requireOne(result); err != nil {
				return err
			}
			if err = r.terminalizeExecutionGraph(ctx, tx, command.ExecutionID, protocol.ExecutionStatusSuperseded, command.Meta.CommandID, command.Reason, now); err != nil {
				return err
			}
		}
		meta := command.Meta
		meta.Payload = payload
		return r.insertEvent(ctx, tx, r.commandEvent(command.ExecutionID, protocol.ExecutionEventSuperseded, meta, protocol.ExecutionEvent{
			EntityType:    protocol.ExecutionEntityExecution,
			EntityID:      command.ExecutionID,
			EntityVersion: command.ExpectedExecutionVersion + 1,
			GoalID:        command.GoalID,
		}))
	})
	if err != nil {
		if errors.Is(err, ErrVersionConflict) {
			if existing, findErr := r.findEventByCommand(ctx, r.db, command.ExecutionID, command.Meta.CommandID); findErr != nil {
				return nil, findErr
			} else if existing != nil && goalRevisionSupersedeEventMatches(*existing, command) {
				return r.GetSnapshot(ctx, command.ExecutionID)
			}
		}
		return nil, err
	}
	return r.GetSnapshot(ctx, command.ExecutionID)
}

func goalRevisionSupersedePayload(command SupersedeGoalRevisionCommand) map[string]any {
	return map[string]any{
		"reason":                      command.Reason,
		"owner_user_id":               command.ExpectedOwnerUserID,
		successorExecutionPayloadKey:  command.SuccessorExecutionID,
		"old_goal_objective_revision": command.OldGoalObjectiveRevision,
		"new_goal_objective_revision": command.NewGoalObjectiveRevision,
	}
}

func metadataStringValue(metadata map[string]any, key string) string {
	value, _ := metadata[key].(string)
	return strings.TrimSpace(value)
}

func goalRevisionSupersedeEventMatches(event protocol.ExecutionEvent, command SupersedeGoalRevisionCommand) bool {
	return event.Type == protocol.ExecutionEventSuperseded &&
		strings.TrimSpace(event.GoalID) == command.GoalID &&
		metadataStringValue(event.Payload, successorExecutionPayloadKey) == command.SuccessorExecutionID &&
		protocol.GoalMetadataInt64(event.Payload, "old_goal_objective_revision") == command.OldGoalObjectiveRevision &&
		protocol.GoalMetadataInt64(event.Payload, "new_goal_objective_revision") == command.NewGoalObjectiveRevision &&
		(command.ExpectedOwnerUserID == "" || metadataStringValue(event.Payload, "owner_user_id") == command.ExpectedOwnerUserID)
}

func (r *Repository) validateGoalRevisionSuccessor(ctx context.Context, queryer sqlQueryer, successor protocol.Execution) error {
	predecessor, err := r.getExecution(ctx, queryer, successor.ReplacesExecutionID)
	if err != nil {
		return err
	}
	if predecessor == nil {
		return fmt.Errorf("%w: Goal revision predecessor does not exist", ErrInvariant)
	}
	if !predecessor.Status.Terminal() ||
		predecessor.GoalID != successor.GoalID ||
		predecessor.GoalObjectiveRevision <= 0 ||
		successor.GoalObjectiveRevision != predecessor.GoalObjectiveRevision+1 ||
		predecessor.OwnerUserID != successor.OwnerUserID ||
		predecessor.SessionKey != successor.SessionKey ||
		predecessor.ScopeKind != successor.ScopeKind ||
		predecessor.RoomID != successor.RoomID ||
		predecessor.ConversationID != successor.ConversationID {
		return fmt.Errorf("%w: Goal revision successor does not match its terminal predecessor", ErrInvariant)
	}
	event, err := r.findGoalRevisionSupersedeEvent(ctx, queryer, predecessor.ID, successor.GoalID)
	if err != nil {
		return err
	}
	if event == nil ||
		metadataStringValue(event.Payload, successorExecutionPayloadKey) != successor.ID ||
		protocol.GoalMetadataInt64(event.Payload, "old_goal_objective_revision") != predecessor.GoalObjectiveRevision ||
		protocol.GoalMetadataInt64(event.Payload, "new_goal_objective_revision") != successor.GoalObjectiveRevision {
		return fmt.Errorf("%w: Goal revision successor was not reserved by its predecessor supersede event", ErrInvariant)
	}
	return nil
}

func (r *Repository) findGoalRevisionSupersedeEvent(ctx context.Context, queryer sqlQueryer, executionID, goalID string) (*protocol.ExecutionEvent, error) {
	return storage.QueryOne(ctx, queryer, r.dialect,
		eventSelect(r.dialect.JSONText("payload_json"))+` WHERE execution_id = ? AND goal_id = ? AND event_type = ? ORDER BY sequence DESC LIMIT 1`,
		scanEvent, strings.TrimSpace(executionID), strings.TrimSpace(goalID), protocol.ExecutionEventSuperseded,
	)
}
