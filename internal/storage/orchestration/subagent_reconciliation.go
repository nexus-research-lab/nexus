// INPUT: parent round exit 的 immutable child Attempt identity 与 grace deadline。
// OUTPUT: durable reconciliation schedule、最近 deadline，以及跨进程可恢复的 expired child 查询。
// POS: runtime hook 的进程内关联与 Attempt 终态事务之间的持久化恢复边界。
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

// ScheduleSubagentReconciliation 持久化 child Attempt 的 parent-exit deadline。
func (r *Repository) ScheduleSubagentReconciliation(
	ctx context.Context,
	command ScheduleSubagentReconciliationCommand,
) (*protocol.ExecutionSnapshot, error) {
	command.ExecutionID = strings.TrimSpace(command.ExecutionID)
	command.AttemptID = strings.TrimSpace(command.AttemptID)
	exitedAt := command.ParentRoundExitedAt.UTC()
	reconcileAfter := command.ReconcileAfter.UTC()
	if command.ExecutionID == "" || command.AttemptID == "" ||
		!protocol.ValidSubagentReconciliationDeadline(exitedAt, reconcileAfter) {
		return nil, fmt.Errorf("%w: child Attempt identity and an exact 30 second reconciliation deadline are required", ErrInvariant)
	}
	return r.runMutation(ctx, command.ExecutionID, command.ExpectedExecutionVersion, command.Meta, protocol.ExecutionEventAttemptReconcile,
		func(tx *sql.Tx) (protocol.ExecutionEvent, error) {
			attempt, err := r.getAttempt(ctx, tx, command.AttemptID)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if attempt == nil || attempt.ExecutorKind != protocol.AttemptExecutorSubagent ||
				strings.TrimSpace(attempt.ParentAttemptID) == "" || attempt.Status != protocol.WorkAttemptStatusRunning {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: only a running child Attempt can schedule reconciliation", ErrInvariant)
			}
			if err = validateExpectedVersion(command.ExpectedAttemptVersion, "expected Attempt version"); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			result, err := r.exec(ctx, tx, `
UPDATE execution_attempts
SET parent_round_exited_at = ?, reconcile_after = ?, version = version + 1
WHERE attempt_id = ? AND execution_id = ? AND version = ?
  AND executor_kind = 'subagent' AND parent_attempt_id IS NOT NULL AND status = 'running'`,
				r.timestamp(exitedAt), r.timestamp(reconcileAfter),
				attempt.ID, attempt.ExecutionID, command.ExpectedAttemptVersion,
			)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if err = requireOne(result); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			return protocol.ExecutionEvent{
				EntityType:    protocol.ExecutionEntityAttempt,
				EntityID:      attempt.ID,
				EntityVersion: attempt.Version + 1,
				PlanID:        attempt.PlanID,
				WorkItemID:    attempt.WorkItemID,
				SpecID:        attempt.SpecID,
				AssignmentID:  attempt.AssignmentID,
				AttemptID:     attempt.ID,
			}, nil
		},
	)
}

// ListExpiredSubagentAttempts 返回已经越过 durable grace deadline 的 running child。
func (r *Repository) ListExpiredSubagentAttempts(ctx context.Context, now time.Time, limit int) ([]protocol.WorkAttempt, error) {
	if limit <= 0 {
		return nil, fmt.Errorf("%w: positive reconciliation limit is required", ErrInvariant)
	}
	return storage.QueryAll(ctx, r.db, r.dialect, r.attemptSelect("attempt.")+`
FROM execution_attempts attempt
JOIN executions execution ON execution.execution_id = attempt.execution_id
WHERE attempt.executor_kind = 'subagent' AND attempt.parent_attempt_id IS NOT NULL
  AND attempt.status = 'running' AND attempt.reconcile_after IS NOT NULL AND attempt.reconcile_after <= ?
  AND execution.status IN ('active', 'waiting', 'paused')
ORDER BY attempt.reconcile_after, attempt.attempt_id LIMIT ?`,
		scanAttempt, r.timestamp(now.UTC()), limit,
	)
}

// NextSubagentReconciliationDeadline 返回当前最近的 running child deadline。
func (r *Repository) NextSubagentReconciliationDeadline(ctx context.Context) (*time.Time, error) {
	return r.NextSubagentReconciliationAt(ctx)
}

// ListOrphanedSubagentAttempts 返回上一进程未及调度 parent-exit 的 running child，
// 调用方必须传入固定进程启动时间并在宽限期后再收口。
func (r *Repository) ListOrphanedSubagentAttempts(ctx context.Context, createdBefore time.Time, limit int) ([]protocol.WorkAttempt, error) {
	if createdBefore.IsZero() || limit <= 0 {
		return nil, fmt.Errorf("%w: process-start cutoff and positive reconciliation limit are required", ErrInvariant)
	}
	return storage.QueryAll(ctx, r.db, r.dialect, r.attemptSelect("attempt.")+`
FROM execution_attempts attempt
JOIN executions execution ON execution.execution_id = attempt.execution_id
WHERE attempt.executor_kind = 'subagent' AND attempt.parent_attempt_id IS NOT NULL
  AND attempt.status = 'running' AND attempt.reconcile_after IS NULL AND attempt.created_at < ?
  AND execution.status IN ('active', 'waiting', 'paused')
ORDER BY attempt.created_at, attempt.attempt_id LIMIT ?`,
		scanAttempt, r.timestamp(createdBefore.UTC()), limit,
	)
}
