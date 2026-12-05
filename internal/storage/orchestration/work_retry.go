// INPUT: Owner-confirmed snapshot revision, exact root and affected work routing.
// OUTPUT: Atomic result supersession, cancellation outbox and durable retry policies.
// POS: User retry transaction preserves immutable history and fences late workers/reviewers.
package orchestration

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func activeSubmissionSQL(alias string) string {
	return "NOT EXISTS (SELECT 1 FROM execution_submission_supersessions superseded WHERE superseded.submission_id = " + alias + ".submission_id)"
}

type RetryWorkCommand struct {
	OwnerUserID string
	Preview     protocol.WorkRetryPreview
	Policies    []protocol.ExecutionDispatchPolicy
	Meta        CommandMeta
}

func (r *Repository) RetryWork(ctx context.Context, command RetryWorkCommand) (*protocol.ExecutionSnapshot, error) {
	preview := command.Preview
	return r.runMutation(ctx, preview.ExecutionID, preview.SnapshotRevision, command.Meta, protocol.ExecutionEventWorkRetried,
		func(tx *sql.Tx) (protocol.ExecutionEvent, error) {
			snapshot, err := r.getSnapshot(ctx, tx, preview.ExecutionID)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if snapshot == nil || snapshot.Plan == nil || snapshot.Execution.OwnerUserID != command.OwnerUserID {
				return protocol.ExecutionEvent{}, ErrInvariant
			}
			latest, err := r.listManaged(ctx, tx, command.OwnerUserID, snapshot.Execution.SessionKey, 1)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if len(latest) != 1 || latest[0].ID != preview.ExecutionID {
				return protocol.ExecutionEvent{}, ErrVersionConflict
			}
			var competing int
			if err = r.queryRow(ctx, tx, `SELECT COUNT(*) FROM executions WHERE owner_user_id = ? AND session_key = ? AND execution_id <> ? AND status IN ('active','waiting','paused')`, command.OwnerUserID, snapshot.Execution.SessionKey, preview.ExecutionID).Scan(&competing); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if competing != 0 {
				return protocol.ExecutionEvent{}, ErrVersionConflict
			}
			if len(preview.Affected) == 0 || len(preview.Affected) > protocol.ExecutionProjectionCollectionLimit {
				return protocol.ExecutionEvent{}, ErrInvariant
			}
			now := r.timestamp(r.currentTime())
			if snapshot.Execution.Status == protocol.ExecutionStatusPaused {
				if _, err = r.exec(ctx, tx, `UPDATE execution_dispatch_policies SET reason = 'user_paused' WHERE execution_id = ? AND state = 'pending'`, preview.ExecutionID); err != nil {
					return protocol.ExecutionEvent{}, err
				}
			}
			for _, work := range preview.Affected {
				var member int
				if err = r.queryRow(ctx, tx, `SELECT COUNT(*) FROM execution_plan_items WHERE plan_id = ? AND work_item_id = ?`, snapshot.Plan.ID, work.WorkItemID).Scan(&member); err != nil {
					return protocol.ExecutionEvent{}, err
				}
				if member != 1 {
					return protocol.ExecutionEvent{}, ErrInvariant
				}
				if err = r.enqueueAttemptCancellations(ctx, tx, cancellationAttemptScope{ExecutionID: preview.ExecutionID, WorkItemID: work.WorkItemID}, command.Meta.CommandID, "user requested task retry", r.currentTime()); err != nil {
					return protocol.ExecutionEvent{}, err
				}
				statements := []struct {
					query string
					args  []any
				}{
					{`INSERT INTO execution_submission_supersessions (submission_id,command_id,created_at) SELECT submission.submission_id,?,? FROM execution_submissions submission WHERE submission.execution_id = ? AND submission.work_item_id = ? AND ` + activeSubmissionSQL("submission"), []any{command.Meta.CommandID, now, preview.ExecutionID, work.WorkItemID}},
					{`UPDATE execution_attempts SET status = 'interrupted', failure_reason = 'user requested task retry', version = version + 1, finished_at = ? WHERE execution_id = ? AND work_item_id = ? AND status IN ('pending','running')`, []any{now, preview.ExecutionID, work.WorkItemID}},
					{`UPDATE execution_work_assignments SET status = 'revoked', version = version + 1, released_at = ? WHERE execution_id = ? AND work_item_id = ? AND status IN ('assigned','active','completed')`, []any{now, preview.ExecutionID, work.WorkItemID}},
					{`UPDATE execution_dispatches SET status = 'cancelled', version = version + 1, lease_owner = NULL, lease_expires_at = NULL, last_error = 'user requested task retry' WHERE execution_id = ? AND work_item_id = ? AND status IN ('pending','claimed','failed')`, []any{preview.ExecutionID, work.WorkItemID}},
					{`UPDATE execution_review_dispatches SET status = 'cancelled', version = version + 1, lease_owner = NULL, lease_expires_at = NULL, last_error = 'submission superseded by retry' WHERE execution_id = ? AND work_item_id = ? AND status IN ('pending','claimed','failed','delivered')`, []any{preview.ExecutionID, work.WorkItemID}},
					{`UPDATE execution_dispatch_policies SET state = 'cancelled', reason = 'user_retry' WHERE execution_id = ? AND work_item_id = ? AND state != 'cancelled'`, []any{preview.ExecutionID, work.WorkItemID}},
					{`UPDATE execution_work_item_states SET status = 'open', block_reason = NULL, needed_input = NULL, version = version + 1, updated_at = ? WHERE execution_id = ? AND work_item_id = ?`, []any{now, preview.ExecutionID, work.WorkItemID}},
				}
				for _, stmt := range statements {
					if _, err = r.exec(ctx, tx, stmt.query, stmt.args...); err != nil {
						return protocol.ExecutionEvent{}, fmt.Errorf("reset retry work: %w", err)
					}
				}
			}
			if _, err = r.exec(ctx, tx, `UPDATE execution_completion_audits SET state = 'pending', version = version + 1, settled_at = NULL, next_attempt_at = ?, updated_at = ? WHERE execution_id = ?`, now, now, preview.ExecutionID); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			for _, policy := range command.Policies {
				raw, encodeErr := json.Marshal(policy)
				if encodeErr != nil {
					return protocol.ExecutionEvent{}, encodeErr
				}
				if _, err = r.exec(ctx, tx, `INSERT INTO execution_dispatch_policies (policy_id,execution_id,plan_id,work_item_id,spec_id,intent_json,state,next_attempt_at,created_at) VALUES (?,?,?,?,?,?,'pending',?,?)`,
					policy.ID, preview.ExecutionID, snapshot.Plan.ID, policy.WorkItemID, policy.SpecID, string(raw), now, now); err != nil {
					return protocol.ExecutionEvent{}, err
				}
			}
			if _, err = r.exec(ctx, tx, `UPDATE executions SET status = 'active', completed_at = NULL WHERE execution_id = ?`, preview.ExecutionID); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			return protocol.ExecutionEvent{
				EntityType: protocol.ExecutionEntityExecution, EntityID: preview.ExecutionID,
				EntityVersion: preview.SnapshotRevision + 1, WorkItemID: preview.WorkItemID,
				PlanID: snapshot.Plan.ID, AttemptID: preview.AttemptID,
			}, nil
		}, true,
	)
}
