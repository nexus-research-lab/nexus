// INPUT: 已持久化的 Goal-bound Execution、exact Goal/revision/criteria fence 与 background retry deadline。
// OUTPUT: 与 Execution mutation 同事务建立的 pending receipt、幂等 confirmed receipt 和跨进程到期扫描。
// POS: Execution 正向绑定提交后到 Goal 反向绑定确认之间的通用 durable recovery 边界；不依赖 Plan proposal。
package orchestration

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

type GoalConfirmationState string

const (
	GoalConfirmationPending   GoalConfirmationState = "pending"
	GoalConfirmationConfirmed GoalConfirmationState = "confirmed"
)

type GoalConfirmationReceipt struct {
	ExecutionID           string
	GoalID                string
	GoalObjectiveRevision int64
	CompletionCriteria    []string
	State                 GoalConfirmationState
	Version               int64
	AttemptCount          int
	NextAttemptAt         *time.Time
	LastError             string
	CreatedAt             time.Time
	UpdatedAt             time.Time
	ConfirmedAt           *time.Time
}

type ListRecoverableGoalConfirmationsQuery struct {
	Now   time.Time
	Limit int
}

type MarkGoalConfirmationCommand struct {
	ExecutionID           string
	GoalID                string
	GoalObjectiveRevision int64
	NextAttemptAt         *time.Time
	LastError             string
}

// EnsureGoalConfirmationReceipt 从规范 Execution 真相补建缺失的历史确认回执。
func (r *Repository) EnsureGoalConfirmationReceipt(ctx context.Context, executionID string) (*GoalConfirmationReceipt, error) {
	executionID = strings.TrimSpace(executionID)
	if executionID == "" {
		return nil, fmt.Errorf("%w: execution id is required", ErrInvariant)
	}
	if err := storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		execution, err := r.getExecution(ctx, tx, executionID)
		if err != nil {
			return err
		}
		if execution == nil {
			return sql.ErrNoRows
		}
		return r.ensureGoalConfirmationReceiptTx(ctx, tx, *execution)
	}); err != nil {
		return nil, err
	}
	return r.GetGoalConfirmationReceipt(ctx, executionID)
}

func (r *Repository) GetGoalConfirmationReceipt(ctx context.Context, executionID string) (*GoalConfirmationReceipt, error) {
	return storage.QueryOne(ctx, r.db, r.dialect, r.goalConfirmationSelect()+`WHERE execution_id = ?`, scanGoalConfirmation, strings.TrimSpace(executionID))
}

func (r *Repository) ListRecoverableGoalConfirmations(ctx context.Context, query ListRecoverableGoalConfirmationsQuery) ([]GoalConfirmationReceipt, error) {
	if query.Limit <= 0 {
		return nil, fmt.Errorf("%w: positive Goal confirmation recovery limit is required", ErrInvariant)
	}
	now := timeOr(query.Now, r.currentTime())
	return storage.QueryAll(ctx, r.db, r.dialect, r.goalConfirmationSelect()+`
WHERE state = 'pending' AND next_attempt_at <= ?
ORDER BY next_attempt_at, updated_at, execution_id LIMIT ?`, scanGoalConfirmation, r.timestamp(now), query.Limit)
}

func (r *Repository) MarkGoalConfirmationConfirmed(ctx context.Context, command MarkGoalConfirmationCommand) (*GoalConfirmationReceipt, error) {
	current, err := r.requireGoalConfirmationReceipt(ctx, command)
	if err != nil {
		return nil, err
	}
	if current.State == GoalConfirmationConfirmed {
		return current, nil
	}
	now := r.currentTime()
	affected, err := r.execAffected(ctx, r.db, `
UPDATE execution_goal_confirmations
SET state = 'confirmed', version = version + 1, attempt_count = attempt_count + 1,
    next_attempt_at = NULL, last_error = NULL, updated_at = ?, confirmed_at = ?
WHERE execution_id = ? AND goal_id = ? AND goal_objective_revision = ? AND state = 'pending' AND version = ?`,
		r.timestamp(now), r.timestamp(now), current.ExecutionID, current.GoalID, current.GoalObjectiveRevision, current.Version,
	)
	if err != nil {
		return nil, err
	}
	updated, err := r.GetGoalConfirmationReceipt(ctx, current.ExecutionID)
	if err != nil {
		return nil, err
	}
	if updated != nil && updated.State == GoalConfirmationConfirmed {
		return updated, nil
	}
	if affected != 1 {
		return nil, ErrVersionConflict
	}
	return nil, fmt.Errorf("%w: confirmed Goal receipt disappeared", ErrInvariant)
}

func (r *Repository) ScheduleGoalConfirmationRetry(ctx context.Context, command MarkGoalConfirmationCommand) (*GoalConfirmationReceipt, error) {
	command.LastError = strings.TrimSpace(command.LastError)
	if command.LastError == "" || command.NextAttemptAt == nil || command.NextAttemptAt.IsZero() {
		return nil, fmt.Errorf("%w: Goal confirmation retry requires error and deadline", ErrInvariant)
	}
	current, err := r.requireGoalConfirmationReceipt(ctx, command)
	if err != nil {
		return nil, err
	}
	if current.State == GoalConfirmationConfirmed {
		return current, nil
	}
	nextAttemptAt := command.NextAttemptAt.UTC()
	now := r.currentTime()
	if !nextAttemptAt.After(now) {
		return nil, fmt.Errorf("%w: Goal confirmation retry deadline must be in the future", ErrInvariant)
	}
	affected, err := r.execAffected(ctx, r.db, `
UPDATE execution_goal_confirmations
SET version = version + 1, attempt_count = attempt_count + 1,
    next_attempt_at = ?, last_error = ?, updated_at = ?
WHERE execution_id = ? AND goal_id = ? AND goal_objective_revision = ? AND state = 'pending' AND version = ?`,
		r.timestamp(nextAttemptAt), command.LastError, r.timestamp(now),
		current.ExecutionID, current.GoalID, current.GoalObjectiveRevision, current.Version,
	)
	if err != nil {
		return nil, err
	}
	updated, err := r.GetGoalConfirmationReceipt(ctx, current.ExecutionID)
	if err != nil {
		return nil, err
	}
	if updated != nil && (affected == 1 || updated.State == GoalConfirmationConfirmed) {
		return updated, nil
	}
	return nil, ErrVersionConflict
}

func (r *Repository) ensureGoalConfirmationReceiptTx(ctx context.Context, tx *sql.Tx, execution protocol.Execution) error {
	execution.ID = strings.TrimSpace(execution.ID)
	execution.GoalID = strings.TrimSpace(execution.GoalID)
	if execution.GoalID == "" {
		return nil
	}
	if execution.ID == "" || execution.GoalObjectiveRevision <= 0 {
		return fmt.Errorf("%w: complete Goal confirmation identity is required", ErrInvariant)
	}
	criteriaJSON, err := marshalSlice(execution.CompletionCriteria)
	if err != nil {
		return err
	}
	now := r.currentTime()
	createdAt := timeOr(execution.UpdatedAt, now)
	if _, err = r.exec(ctx, tx, `
INSERT INTO execution_goal_confirmations (
    execution_id, goal_id, goal_objective_revision,
    completion_criteria_json, state, version, attempt_count,
    next_attempt_at, last_error, created_at, updated_at, confirmed_at
) VALUES (?,?,?,`+r.jsonPlaceholder()+`,'pending',1,0,?,NULL,?,?,NULL)
ON CONFLICT (execution_id) DO NOTHING`,
		execution.ID, execution.GoalID, execution.GoalObjectiveRevision, criteriaJSON,
		r.timestamp(now), r.timestamp(createdAt), r.timestamp(now),
	); err != nil {
		return err
	}
	stored, err := scanGoalConfirmation(r.queryRow(ctx, tx, r.goalConfirmationSelect()+`WHERE execution_id = ?`, execution.ID))
	if err != nil {
		return err
	}
	if stored.GoalID != execution.GoalID || stored.GoalObjectiveRevision != execution.GoalObjectiveRevision ||
		!slices.Equal(stored.CompletionCriteria, execution.CompletionCriteria) {
		return fmt.Errorf("%w: Execution Goal confirmation receipt fence changed", ErrInvariant)
	}
	return nil
}

func (r *Repository) requireGoalConfirmationReceipt(ctx context.Context, command MarkGoalConfirmationCommand) (*GoalConfirmationReceipt, error) {
	command.ExecutionID = strings.TrimSpace(command.ExecutionID)
	command.GoalID = strings.TrimSpace(command.GoalID)
	if command.ExecutionID == "" || command.GoalID == "" || command.GoalObjectiveRevision <= 0 {
		return nil, fmt.Errorf("%w: complete Goal confirmation receipt identity is required", ErrInvariant)
	}
	current, err := r.GetGoalConfirmationReceipt(ctx, command.ExecutionID)
	if err != nil {
		return nil, err
	}
	if current == nil {
		return nil, fmt.Errorf("%w: Goal confirmation receipt is missing", ErrInvariant)
	}
	if current.GoalID != command.GoalID || current.GoalObjectiveRevision != command.GoalObjectiveRevision {
		return nil, fmt.Errorf("%w: Goal confirmation receipt identity changed", ErrInvariant)
	}
	return current, nil
}

func (r *Repository) goalConfirmationSelect() string {
	return `SELECT execution_id, goal_id, goal_objective_revision, ` + r.dialect.JSONText("completion_criteria_json") + `,
    state, version, attempt_count, next_attempt_at, last_error, created_at, updated_at, confirmed_at
FROM execution_goal_confirmations `
}

func scanGoalConfirmation(scanner storage.RowScanner) (GoalConfirmationReceipt, error) {
	var item GoalConfirmationReceipt
	var criteriaJSON, state string
	var nextAttemptAt, confirmedAt sql.NullTime
	var lastError sql.NullString
	err := scanner.Scan(
		&item.ExecutionID, &item.GoalID, &item.GoalObjectiveRevision,
		&criteriaJSON, &state, &item.Version, &item.AttemptCount,
		&nextAttemptAt, &lastError, &item.CreatedAt, &item.UpdatedAt, &confirmedAt,
	)
	if err != nil {
		return GoalConfirmationReceipt{}, err
	}
	item.CompletionCriteria, err = parseSlice[string](criteriaJSON)
	if err != nil {
		return GoalConfirmationReceipt{}, err
	}
	item.State = GoalConfirmationState(state)
	item.NextAttemptAt = nullTimePointer(nextAttemptAt)
	item.LastError = nullStringValue(lastError)
	item.ConfirmedAt = nullTimePointer(confirmedAt)
	return item, nil
}
