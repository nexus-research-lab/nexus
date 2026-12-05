// INPUT: accepted Review transaction、durable completion retry deadline 与 receipt CAS。
// OUTPUT: 与 Acceptance 原子建立的 pending receipt、与 Complete 原子关闭的 terminal receipt，以及跨进程到期扫描。
// POS: Review acceptance 到 Execution completion 之间的 durable recovery boundary；模型不直接持有此能力。
package orchestration

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/storage"
)

type CompletionAuditState string

const (
	CompletionAuditPending   CompletionAuditState = "pending"
	CompletionAuditCompleted CompletionAuditState = "completed"
	CompletionAuditDiscarded CompletionAuditState = "discarded"
)

type CompletionAuditReceipt struct {
	ExecutionID         string
	TriggerAcceptanceID string
	State               CompletionAuditState
	Version             int64
	AttemptCount        int
	NextAttemptAt       *time.Time
	LastError           string
	CreatedAt           time.Time
	UpdatedAt           time.Time
	SettledAt           *time.Time
}

type ListRecoverableCompletionAuditsQuery struct {
	Now   time.Time
	Limit int
}

type TransitionCompletionAuditCommand struct {
	ExecutionID         string
	TriggerAcceptanceID string
	ExpectedVersion     int64
	NextAttemptAt       *time.Time
	LastError           string
}

func (r *Repository) GetCompletionAuditReceipt(ctx context.Context, executionID string) (*CompletionAuditReceipt, error) {
	return storage.QueryOne(ctx, r.db, r.dialect, r.completionAuditSelect()+`WHERE execution_id = ?`, scanCompletionAudit, strings.TrimSpace(executionID))
}

func (r *Repository) ListRecoverableCompletionAudits(ctx context.Context, query ListRecoverableCompletionAuditsQuery) ([]CompletionAuditReceipt, error) {
	if query.Limit <= 0 {
		return nil, fmt.Errorf("%w: positive completion audit recovery limit is required", ErrInvariant)
	}
	now := timeOr(query.Now, r.currentTime())
	return storage.QueryAll(ctx, r.db, r.dialect, r.completionAuditSelect()+`
WHERE state = 'pending' AND next_attempt_at <= ?
ORDER BY next_attempt_at, updated_at, execution_id LIMIT ?`, scanCompletionAudit, r.timestamp(now), query.Limit)
}

func (r *Repository) ScheduleCompletionAuditRetry(ctx context.Context, command TransitionCompletionAuditCommand) (*CompletionAuditReceipt, error) {
	command.LastError = strings.TrimSpace(command.LastError)
	if command.LastError == "" || command.NextAttemptAt == nil || command.NextAttemptAt.IsZero() {
		return nil, fmt.Errorf("%w: completion audit retry requires error and deadline", ErrInvariant)
	}
	current, err := r.requireCompletionAuditReceipt(ctx, command)
	if err != nil {
		return nil, err
	}
	if current.State != CompletionAuditPending {
		return current, nil
	}
	nextAttemptAt := command.NextAttemptAt.UTC()
	now := r.currentTime()
	if !nextAttemptAt.After(now) {
		return nil, fmt.Errorf("%w: completion audit retry deadline must be in the future", ErrInvariant)
	}
	affected, err := r.execAffected(ctx, r.db, `
UPDATE execution_completion_audits
SET version = version + 1, attempt_count = attempt_count + 1,
    next_attempt_at = ?, last_error = ?, updated_at = ?
WHERE execution_id = ? AND trigger_acceptance_id = ? AND state = 'pending' AND version = ?`,
		r.timestamp(nextAttemptAt), command.LastError, r.timestamp(now),
		current.ExecutionID, current.TriggerAcceptanceID, current.Version,
	)
	if err != nil {
		return nil, err
	}
	return r.finishCompletionAuditCAS(ctx, current.ExecutionID, affected)
}

func (r *Repository) MarkCompletionAuditCompleted(ctx context.Context, command TransitionCompletionAuditCommand) (*CompletionAuditReceipt, error) {
	return r.settleCompletionAudit(ctx, command, CompletionAuditCompleted)
}

func (r *Repository) MarkCompletionAuditDiscarded(ctx context.Context, command TransitionCompletionAuditCommand) (*CompletionAuditReceipt, error) {
	command.LastError = strings.TrimSpace(command.LastError)
	if command.LastError == "" {
		return nil, fmt.Errorf("%w: discarded completion audit requires a reason", ErrInvariant)
	}
	return r.settleCompletionAudit(ctx, command, CompletionAuditDiscarded)
}

func (r *Repository) settleCompletionAudit(ctx context.Context, command TransitionCompletionAuditCommand, state CompletionAuditState) (*CompletionAuditReceipt, error) {
	current, err := r.requireCompletionAuditReceipt(ctx, command)
	if err != nil {
		return nil, err
	}
	if current.State != CompletionAuditPending {
		return current, nil
	}
	now := r.currentTime()
	var lastError any
	if state == CompletionAuditDiscarded {
		lastError = strings.TrimSpace(command.LastError)
	}
	affected, err := r.execAffected(ctx, r.db, `
UPDATE execution_completion_audits
SET state = ?, version = version + 1, attempt_count = attempt_count + 1,
    next_attempt_at = NULL, last_error = ?, updated_at = ?, settled_at = ?
WHERE execution_id = ? AND trigger_acceptance_id = ? AND state = 'pending' AND version = ?`,
		state, lastError, r.timestamp(now), r.timestamp(now),
		current.ExecutionID, current.TriggerAcceptanceID, current.Version,
	)
	if err != nil {
		return nil, err
	}
	return r.finishCompletionAuditCAS(ctx, current.ExecutionID, affected)
}

func (r *Repository) finishCompletionAuditCAS(ctx context.Context, executionID string, affected int64) (*CompletionAuditReceipt, error) {
	updated, err := r.GetCompletionAuditReceipt(ctx, executionID)
	if err != nil {
		return nil, err
	}
	if affected == 1 || (updated != nil && updated.State != CompletionAuditPending) {
		return updated, nil
	}
	return nil, ErrVersionConflict
}

func (r *Repository) ensureCompletionAuditTx(ctx context.Context, tx *sql.Tx, executionID, acceptanceID string, createdAt time.Time) error {
	executionID = strings.TrimSpace(executionID)
	acceptanceID = strings.TrimSpace(acceptanceID)
	if executionID == "" || acceptanceID == "" {
		return fmt.Errorf("%w: completion audit identity is incomplete", ErrInvariant)
	}
	now := r.currentTime()
	createdAt = timeOr(createdAt, now)
	if _, err := r.exec(ctx, tx, `
INSERT INTO execution_completion_audits (
    execution_id, trigger_acceptance_id, state, version, attempt_count,
    next_attempt_at, last_error, created_at, updated_at, settled_at
) VALUES (?,?,'pending',1,0,?,NULL,?,?,NULL)
ON CONFLICT (execution_id) DO UPDATE SET
    trigger_acceptance_id = excluded.trigger_acceptance_id,
    version = execution_completion_audits.version + 1,
    attempt_count = 0, next_attempt_at = excluded.next_attempt_at,
    last_error = NULL, updated_at = excluded.updated_at
WHERE execution_completion_audits.state = 'pending'`,
		executionID, acceptanceID, r.timestamp(now), r.timestamp(createdAt), r.timestamp(now),
	); err != nil {
		return err
	}
	stored, err := scanCompletionAudit(r.queryRow(ctx, tx, r.completionAuditSelect()+`WHERE execution_id = ?`, executionID))
	if err != nil {
		return err
	}
	if stored.State != CompletionAuditPending || stored.TriggerAcceptanceID != acceptanceID {
		return fmt.Errorf("%w: completion audit receipt is already terminal", ErrInvariant)
	}
	return nil
}

func (r *Repository) completeCompletionAuditTx(ctx context.Context, tx *sql.Tx, executionID string, completedAt time.Time) error {
	_, err := r.exec(ctx, tx, `
UPDATE execution_completion_audits
SET state = 'completed', version = version + 1, attempt_count = attempt_count + 1,
    next_attempt_at = NULL, last_error = NULL, updated_at = ?, settled_at = ?
WHERE execution_id = ? AND state = 'pending'`,
		r.timestamp(completedAt), r.timestamp(completedAt), strings.TrimSpace(executionID),
	)
	return err
}

func (r *Repository) requireCompletionAuditReceipt(ctx context.Context, command TransitionCompletionAuditCommand) (*CompletionAuditReceipt, error) {
	command.ExecutionID = strings.TrimSpace(command.ExecutionID)
	command.TriggerAcceptanceID = strings.TrimSpace(command.TriggerAcceptanceID)
	if command.ExecutionID == "" || command.TriggerAcceptanceID == "" || command.ExpectedVersion <= 0 {
		return nil, fmt.Errorf("%w: complete completion audit receipt identity is required", ErrInvariant)
	}
	current, err := r.GetCompletionAuditReceipt(ctx, command.ExecutionID)
	if err != nil {
		return nil, err
	}
	if current == nil {
		return nil, fmt.Errorf("%w: completion audit receipt is missing", ErrInvariant)
	}
	if current.TriggerAcceptanceID != command.TriggerAcceptanceID {
		return nil, ErrVersionConflict
	}
	if current.State == CompletionAuditPending && current.Version != command.ExpectedVersion {
		return nil, ErrVersionConflict
	}
	return current, nil
}

func (r *Repository) completionAuditSelect() string {
	return `SELECT execution_id, trigger_acceptance_id, state, version, attempt_count,
    next_attempt_at, last_error, created_at, updated_at, settled_at
FROM execution_completion_audits `
}

func scanCompletionAudit(scanner storage.RowScanner) (CompletionAuditReceipt, error) {
	var item CompletionAuditReceipt
	var state string
	var nextAttemptAt, settledAt sql.NullTime
	var lastError sql.NullString
	err := scanner.Scan(
		&item.ExecutionID, &item.TriggerAcceptanceID, &state,
		&item.Version, &item.AttemptCount, &nextAttemptAt, &lastError,
		&item.CreatedAt, &item.UpdatedAt, &settledAt,
	)
	if err != nil {
		return CompletionAuditReceipt{}, err
	}
	item.State = CompletionAuditState(state)
	item.NextAttemptAt = nullTimePointer(nextAttemptAt)
	item.LastError = nullStringValue(lastError)
	item.SettledAt = nullTimePointer(settledAt)
	return item, nil
}
