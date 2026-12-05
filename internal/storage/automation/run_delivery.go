// INPUT: Automation run 的投递结果、retry/dead-letter 状态与 due 查询边界。
// OUTPUT: CAS-safe 投递观测写入、最新完成 run 的 task 摘要投影、到期 retry rows 与最早 deadline。
// POS: Automation delivery durable state；service timer 只消费其 deadline，不复制状态机。
package automation

import (
	"context"
	"database/sql"
	"strings"
	"time"

	automationdomain "github.com/nexus-research-lab/nexus/internal/automation/types"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// NextDeliveryRetryAt 返回最早可领取的 terminal pending 首投或 failed retry。
func (r *Repository) NextDeliveryRetryAt(ctx context.Context, maxAttempts int) (*time.Time, error) {
	if maxAttempts <= 0 {
		maxAttempts = 1
	}
	var deadline any
	err := r.queryRow(ctx, r.db, `
SELECT MIN(CASE WHEN delivery_status = ? THEN updated_at ELSE COALESCE(delivery_next_attempt_at, updated_at) END)
FROM automation_task_runs
WHERE delivery_dead_letter_at IS NULL
  AND ((delivery_status = ? AND status = ? AND delivery_attempts = 0) OR (delivery_status = ? AND delivery_attempts < ?))`,
		automationdomain.DeliveryStatusPending, automationdomain.DeliveryStatusPending,
		automationdomain.RunStatusSucceeded, automationdomain.DeliveryStatusFailed, maxAttempts,
	).Scan(&deadline)
	if err != nil {
		return nil, err
	}
	return storage.NullableTime(deadline)
}

type RunDeliveryAttemptClaimInput struct {
	OwnerUserID                  string
	JobID                        string
	RunID                        string
	ExpectedDeliveryAttempts     int
	ExpectedConfigurationVersion *int64
	ExpectedStatus               string
	AttemptID                    string
	RequireEnabled               bool
	RequireNoDeadLetter          bool
	ConfirmUnverifiedAttempt     bool
}

// ClaimRunDeliveryAttempt 在外投前唯一领取一次 retry。
func (r *Repository) ClaimRunDeliveryAttempt(ctx context.Context, input RunDeliveryAttemptClaimInput) error {
	ownerUserID := strings.TrimSpace(input.OwnerUserID)
	jobID := strings.TrimSpace(input.JobID)
	runID := strings.TrimSpace(input.RunID)
	attemptID := strings.TrimSpace(input.AttemptID)
	if ownerUserID == "" || jobID == "" || runID == "" || attemptID == "" ||
		input.ExpectedDeliveryAttempts < 0 ||
		(input.ExpectedConfigurationVersion != nil && *input.ExpectedConfigurationVersion < 1) {
		return automationdomain.ErrDeliveryRetryConflict
	}
	expectedStatus := input.ExpectedStatus
	if expectedStatus == "" {
		expectedStatus = automationdomain.DeliveryStatusFailed
	}
	if input.ConfirmUnverifiedAttempt {
		expectedStatus = automationdomain.DeliveryStatusRetrying
	}
	deadLetterClause := ""
	if input.RequireNoDeadLetter {
		deadLetterClause = " AND delivery_dead_letter_at IS NULL"
	}
	args := []any{
		automationdomain.DeliveryStatusRetrying, attemptID, ownerUserID, jobID, runID,
		expectedStatus, input.ExpectedDeliveryAttempts, ownerUserID, jobID,
	}
	extraTask := ""
	if input.ExpectedConfigurationVersion != nil {
		args = append(args, *input.ExpectedConfigurationVersion)
		extraTask += " AND task.configuration_version = ?"
	}
	if input.RequireEnabled {
		args = append(args, true)
		extraTask += " AND task.enabled = ?"
	}
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_task_runs
SET delivery_status = ?, delivery_attempts = delivery_attempts + 1, delivery_attempt_id = ?,
    delivery_attempt_started_at = CURRENT_TIMESTAMP, delivery_next_attempt_at = NULL,
    delivery_dead_letter_at = NULL, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND delivery_status = ? AND delivery_attempts = ?`+deadLetterClause+`
  AND EXISTS (
      SELECT 1 FROM automation_scheduled_tasks task
      WHERE task.owner_user_id = ? AND task.job_id = ? AND COALESCE(task.deletion_state, '') = ''`+extraTask+`
  )`, args...)
	if err != nil {
		return err
	}
	if count != 1 {
		return automationdomain.ErrDeliveryRetryConflict
	}
	return nil
}

type RunDeliveryAttemptCompletionInput struct {
	OwnerUserID           string
	JobID                 string
	RunID                 string
	AttemptID             string
	DeliveryMode          string
	DeliveryTo            string
	DeliveryStatus        string
	DeliveryError         *string
	DeliveredAt           *time.Time
	DeliveryNextAttemptAt *time.Time
	DeliveryDeadLetterAt  *time.Time
}

// CompleteRunDeliveryAttempt 只完成仍由 exact attempt token 持有的 retry。
func (r *Repository) CompleteRunDeliveryAttempt(ctx context.Context, input RunDeliveryAttemptCompletionInput) error {
	return storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		count, err := r.execAffected(ctx, tx, `UPDATE automation_task_runs
SET delivery_mode = COALESCE(?, delivery_mode), delivery_to = COALESCE(?, delivery_to),
    delivery_status = ?, delivery_error = ?, delivered_at = ?, delivery_next_attempt_at = ?,
    delivery_dead_letter_at = ?, delivery_attempt_id = NULL, delivery_attempt_started_at = NULL,
    updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND delivery_status = ? AND delivery_attempt_id = ?`,
			nullString(input.DeliveryMode), nullString(input.DeliveryTo), nullString(input.DeliveryStatus),
			nullableString(input.DeliveryError), nullableTime(input.DeliveredAt),
			nullableTime(input.DeliveryNextAttemptAt), nullableTime(input.DeliveryDeadLetterAt),
			strings.TrimSpace(input.OwnerUserID), strings.TrimSpace(input.JobID), strings.TrimSpace(input.RunID),
			automationdomain.DeliveryStatusRetrying, strings.TrimSpace(input.AttemptID),
		)
		if err != nil {
			return err
		}
		if count != 1 {
			return automationdomain.ErrDeliveryRetryCompletionUnconfirmed
		}
		return r.updateExactTaskLastDeliveryStatus(ctx, tx, input.OwnerUserID, input.JobID, input.RunID, input.DeliveryStatus)
	})
}

// MarkRunDeliveryAttemptUnconfirmed 保存 router 已被调用但结果未知的诊断。
func (r *Repository) MarkRunDeliveryAttemptUnconfirmed(
	ctx context.Context,
	ownerUserID, jobID, runID, attemptID, deliveryMode, deliveryTo string,
	deliveryError *string,
) error {
	return storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		count, err := r.execAffected(ctx, tx, `UPDATE automation_task_runs
SET delivery_mode = COALESCE(?, delivery_mode), delivery_to = COALESCE(?, delivery_to),
    delivery_error = ?, delivery_next_attempt_at = NULL, delivery_dead_letter_at = NULL,
    updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND delivery_status = ? AND delivery_attempt_id = ?`,
			nullString(deliveryMode), nullString(deliveryTo), nullableString(deliveryError),
			strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), strings.TrimSpace(runID),
			automationdomain.DeliveryStatusRetrying, strings.TrimSpace(attemptID),
		)
		if err != nil {
			return err
		}
		if count != 1 {
			return automationdomain.ErrDeliveryRetryCompletionUnconfirmed
		}
		return r.updateExactTaskLastDeliveryStatus(ctx, tx, ownerUserID, jobID, runID, automationdomain.DeliveryStatusRetrying)
	})
}

func (r *Repository) updateExactTaskLastDeliveryStatus(ctx context.Context, tx *sql.Tx, ownerUserID, jobID, runID, deliveryStatus string) error {
	_, err := r.exec(ctx, tx, `UPDATE automation_scheduled_tasks
SET last_delivery_status = ?, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND last_completed_run_id = ? AND deletion_state = ''`,
		nullString(deliveryStatus), strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), strings.TrimSpace(runID),
	)
	return err
}

// DeadLetterFailedRunDelivery 只把调用方读取到的 exact failed attempt 标记为 dead-letter。
func (r *Repository) DeadLetterFailedRunDelivery(ctx context.Context, ownerUserID, jobID, runID string, expectedDeliveryAttempts int, deliveryError *string, deadLetterAt time.Time) error {
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_task_runs
SET delivery_status = ?, delivery_error = ?, delivery_next_attempt_at = NULL,
    delivery_dead_letter_at = ?, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND delivery_status = ?
  AND delivery_attempts = ? AND delivery_dead_letter_at IS NULL`,
		automationdomain.DeliveryStatusFailed, nullableString(deliveryError), deadLetterAt.UTC(),
		strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), strings.TrimSpace(runID),
		automationdomain.DeliveryStatusFailed, expectedDeliveryAttempts,
	)
	if err != nil {
		return err
	}
	if count != 1 {
		return automationdomain.ErrDeliveryRetryConflict
	}
	return nil
}

// DeadLetterOrphanedPendingRunDelivery 关闭所属任务已不存在的 terminal pending 投递行。
func (r *Repository) DeadLetterOrphanedPendingRunDelivery(ctx context.Context, ownerUserID, jobID, runID string, expectedDeliveryAttempts int, deliveryError *string, deadLetterAt time.Time) error {
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_task_runs
SET delivery_status = ?, delivery_error = ?, delivery_next_attempt_at = NULL,
    delivery_dead_letter_at = ?, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND status = ?
  AND delivery_status = ? AND delivery_attempts = ? AND delivery_dead_letter_at IS NULL`,
		automationdomain.DeliveryStatusNotAttempted, nullableString(deliveryError), deadLetterAt.UTC(),
		strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), strings.TrimSpace(runID),
		automationdomain.RunStatusSucceeded, automationdomain.DeliveryStatusPending, expectedDeliveryAttempts,
	)
	if err != nil {
		return err
	}
	if count != 1 {
		return automationdomain.ErrDeliveryRetryConflict
	}
	return nil
}

// ListDueDeliveryRetries 列出到期的 terminal pending 首投与 failed retry run。
func (r *Repository) ListDueDeliveryRetries(ctx context.Context, now time.Time, maxAttempts, limit int) ([]automationdomain.ScheduledTaskRun, error) {
	if maxAttempts <= 0 {
		maxAttempts = 1
	}
	if limit <= 0 {
		limit = 20
	}
	return storage.QueryAll(ctx, r.db, r.dialect, `SELECT`+scheduledTaskRunSelectColumns+`
FROM automation_task_runs
WHERE delivery_dead_letter_at IS NULL
  AND (
      (delivery_status = ? AND status = ? AND delivery_attempts = 0 AND updated_at <= ?)
      OR (delivery_status = ? AND delivery_attempts < ? AND (delivery_next_attempt_at IS NULL OR delivery_next_attempt_at <= ?))
  )
ORDER BY COALESCE(delivery_next_attempt_at, updated_at), updated_at, run_id LIMIT ?`,
		scanScheduledTaskRun,
		automationdomain.DeliveryStatusPending, automationdomain.RunStatusSucceeded, now.UTC(),
		automationdomain.DeliveryStatusFailed, maxAttempts, now.UTC(), limit,
	)
}

func initialRunDeliveryStatus(input RunPendingInput) string {
	if input.DeliveryStatus != "" {
		return input.DeliveryStatus
	}
	switch strings.TrimSpace(input.DeliveryMode) {
	case "", automationdomain.DeliveryModeNone:
		return automationdomain.DeliveryStatusNotRequired
	default:
		return automationdomain.DeliveryStatusPending
	}
}

func finishedRunDeliveryStatus(input RunFinishInput) string {
	if input.DeliveryStatus != "" {
		return input.DeliveryStatus
	}
	switch strings.TrimSpace(input.Status) {
	case automationdomain.RunStatusPending, automationdomain.RunStatusRunning:
		return automationdomain.DeliveryStatusPending
	case automationdomain.RunStatusSucceeded:
		return automationdomain.DeliveryStatusNotRequired
	default:
		return automationdomain.DeliveryStatusNotAttempted
	}
}
