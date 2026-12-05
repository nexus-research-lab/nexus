// INPUT: owner/task/version、durable deletion token、可选 review/version CAS 与删除审计快照。
// OUTPUT: 先 claim 删除意图，再以 exact token 和可选 fence 原子收尾 run、权限、投递、事件和任务定义。
// POS: Automation 删除的数据库真相；外部中断只能发生在 claim 提交之后。
package automation

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	automationdomain "github.com/nexus-research-lab/nexus/internal/automation/types"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

type TaskDeletionClaimInput struct {
	OwnerUserID     string
	JobID           string
	ExpectedVersion *int64
	DeletionToken   string
	ClaimedAt       time.Time
}

type TaskDeletionClaimResult struct {
	Task    automationdomain.ScheduledTask
	Token   string
	Claimed bool
}

type TaskDeleteFinalizationInput struct {
	OwnerUserID                  string
	JobID                        string
	DeletionToken                string
	ExpectedDeletionState        string
	ExpectedConfigurationVersion *int64
	FinishedAt                   time.Time
	ActiveRunMessage             string
	DeliveryDeadLetter           time.Time
	DeliveryError                string
	UnconfirmedDeliveryError     string
	PendingDeliveryError         string
	DeleteEvent                  TaskEventInput
}

type TaskDeleteFinalizationResult struct {
	CancelledRuns                []automationdomain.ScheduledTaskRun
	SupersededPermissionRequests []automationdomain.AutomationPermissionRequest
	DeadLetteredDeliveryRunIDs   []string
	UnconfirmedDeliveryRunIDs    []string
	NotAttemptedDeliveryRunIDs   []string
}

// ClaimScheduledTaskDeletion 在任何外部清理前持久化删除意图。
func (r *Repository) ClaimScheduledTaskDeletion(ctx context.Context, input TaskDeletionClaimInput) (TaskDeletionClaimResult, error) {
	if input.ExpectedVersion != nil && *input.ExpectedVersion < 1 {
		return TaskDeletionClaimResult{}, automationdomain.ErrConfigurationVersionConflict
	}
	ownerUserID := strings.TrimSpace(input.OwnerUserID)
	jobID := strings.TrimSpace(input.JobID)
	token := strings.TrimSpace(input.DeletionToken)
	if ownerUserID == "" || jobID == "" || token == "" {
		return TaskDeletionClaimResult{}, errors.New("task deletion claim identity is required")
	}
	query := `UPDATE automation_scheduled_tasks
SET enabled = ?, next_run_at = NULL, deletion_state = ?, deletion_token = ?,
    deletion_claimed_at = ?, configuration_version = configuration_version + 1, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND deletion_state = ''`
	args := []any{false, automationdomain.TaskDeletionStateDeleting, token, input.ClaimedAt.UTC(), ownerUserID, jobID}
	if input.ExpectedVersion != nil {
		args = append(args, *input.ExpectedVersion)
		query += " AND configuration_version = ?"
	}
	count, err := r.execAffectedWithRetry(ctx, query, args...)
	if err != nil {
		return TaskDeletionClaimResult{}, err
	}
	current, err := r.GetScheduledTask(ctx, ownerUserID, jobID)
	if err != nil {
		return TaskDeletionClaimResult{}, err
	}
	if current == nil {
		return TaskDeletionClaimResult{}, automationdomain.ErrJobNotFound
	}
	if count == 1 {
		return TaskDeletionClaimResult{Task: *current, Token: token, Claimed: true}, nil
	}
	if strings.TrimSpace(current.DeletionState) != "" && strings.TrimSpace(current.DeletionToken) != "" {
		return TaskDeletionClaimResult{Task: *current, Token: strings.TrimSpace(current.DeletionToken)}, nil
	}
	if input.ExpectedVersion != nil {
		return TaskDeletionClaimResult{}, automationdomain.ErrConfigurationVersionConflict
	}
	return TaskDeletionClaimResult{}, automationdomain.ErrTaskDeleting
}

// MarkTaskDeletionReviewRequired 只按 exact token 持久化人工处理状态；它不撤销 claim。
func (r *Repository) MarkTaskDeletionReviewRequired(ctx context.Context, ownerUserID, jobID, token string) error {
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_scheduled_tasks
SET deletion_state = ?, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND deletion_state <> '' AND deletion_token = ?`,
		automationdomain.TaskDeletionStateReviewRequired,
		strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), strings.TrimSpace(token),
	)
	if err != nil {
		return err
	}
	if count != 1 {
		return automationdomain.ErrTaskDeleting
	}
	return nil
}

// ListTaskDeletionCleanupRuns 只读取删除清理需要的非终态 run，不扫描历史。
func (r *Repository) ListTaskDeletionCleanupRuns(ctx context.Context, ownerUserID, jobID string) ([]automationdomain.ScheduledTaskRun, error) {
	return r.listTaskDeletionCleanupRuns(ctx, r.db, ownerUserID, jobID)
}

func (r *Repository) listTaskDeletionCleanupRuns(ctx context.Context, q storage.Queryer, ownerUserID, jobID string) ([]automationdomain.ScheduledTaskRun, error) {
	return storage.QueryAll(ctx, q, r.dialect, `SELECT`+scheduledTaskRunSelectColumns+`
FROM automation_task_runs
WHERE owner_user_id = ? AND job_id = ? AND status IN (?, ?)
ORDER BY created_at ASC, run_id ASC`,
		scanScheduledTaskRun,
		strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID),
		automationdomain.RunStatusPending, automationdomain.RunStatusRunning,
	)
}

// ListReviewRequiredTaskDeletionCleanupRuns 批量读取所有 review_required 任务的活跃 run。
func (r *Repository) ListReviewRequiredTaskDeletionCleanupRuns(ctx context.Context) ([]automationdomain.ScheduledTaskRun, error) {
	return storage.QueryAll(ctx, r.db, r.dialect, `SELECT`+scheduledTaskRunSelectColumns+`
FROM automation_task_runs AS run
WHERE run.status IN (?, ?)
  AND EXISTS (
      SELECT 1 FROM automation_scheduled_tasks AS task
      WHERE task.owner_user_id = run.owner_user_id AND task.job_id = run.job_id AND task.deletion_state = ?
  )
ORDER BY run.owner_user_id ASC, run.job_id ASC, run.created_at ASC, run.run_id ASC`,
		scanScheduledTaskRun,
		automationdomain.RunStatusPending, automationdomain.RunStatusRunning, automationdomain.TaskDeletionStateReviewRequired,
	)
}

// FinalizeScheduledTaskDeletion 以 exact token 原子收尾所有关联事实并删除任务。
func (r *Repository) FinalizeScheduledTaskDeletion(ctx context.Context, input TaskDeleteFinalizationInput) (TaskDeleteFinalizationResult, error) {
	return retrySQLite(ctx, r, func() (TaskDeleteFinalizationResult, error) {
		return r.finalizeScheduledTaskDeletionOnce(ctx, input)
	})
}

func (r *Repository) finalizeScheduledTaskDeletionOnce(ctx context.Context, input TaskDeleteFinalizationInput) (TaskDeleteFinalizationResult, error) {
	ownerUserID := strings.TrimSpace(input.OwnerUserID)
	jobID := strings.TrimSpace(input.JobID)
	token := strings.TrimSpace(input.DeletionToken)
	if ownerUserID == "" || jobID == "" || token == "" {
		return TaskDeleteFinalizationResult{}, errors.New("task deletion finalization identity is required")
	}
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (TaskDeleteFinalizationResult, error) {
		if err := r.requireExactDeletionClaimTx(ctx, tx, ownerUserID, jobID, token, input.ExpectedDeletionState, input.ExpectedConfigurationVersion); err != nil {
			return TaskDeleteFinalizationResult{}, err
		}
		var err error
		result := TaskDeleteFinalizationResult{}
		if result.CancelledRuns, err = r.listTaskDeletionCleanupRuns(ctx, tx, ownerUserID, jobID); err != nil {
			return TaskDeleteFinalizationResult{}, err
		}
		if result.SupersededPermissionRequests, err = r.listPendingPermissionRequestsForTaskTx(ctx, tx, ownerUserID, jobID); err != nil {
			return TaskDeleteFinalizationResult{}, err
		}
		if result.DeadLetteredDeliveryRunIDs, result.UnconfirmedDeliveryRunIDs, result.NotAttemptedDeliveryRunIDs, err = r.listDeletionDeliveryRunIDsTx(ctx, tx, ownerUserID, jobID); err != nil {
			return TaskDeleteFinalizationResult{}, err
		}
		if err = r.cancelDeletionRunsTx(ctx, tx, input); err != nil {
			return TaskDeleteFinalizationResult{}, err
		}
		if err = r.supersedeDeletionPermissionsTx(ctx, tx, ownerUserID, jobID); err != nil {
			return TaskDeleteFinalizationResult{}, err
		}
		if err = r.deadLetterDeletionDeliveriesTx(ctx, tx, input); err != nil {
			return TaskDeleteFinalizationResult{}, err
		}
		if input.DeleteEvent.Detail == nil {
			input.DeleteEvent.Detail = map[string]any{}
		}
		if len(result.CancelledRuns) > 0 {
			cancelledRunIDs := make([]string, 0, len(result.CancelledRuns))
			for _, run := range result.CancelledRuns {
				cancelledRunIDs = append(cancelledRunIDs, strings.TrimSpace(run.RunID))
			}
			input.DeleteEvent.Detail["cancelled_run_ids"] = cancelledRunIDs
			input.DeleteEvent.Detail["cancelled_active_run"] = true
		}
		if len(result.DeadLetteredDeliveryRunIDs) > 0 {
			input.DeleteEvent.Detail["dead_lettered_delivery_run_ids"] = result.DeadLetteredDeliveryRunIDs
		}
		if len(result.UnconfirmedDeliveryRunIDs) > 0 {
			input.DeleteEvent.Detail["unconfirmed_delivery_run_ids"] = result.UnconfirmedDeliveryRunIDs
			input.DeleteEvent.Detail["delivery_outcome_unconfirmed"] = true
		}
		if len(result.NotAttemptedDeliveryRunIDs) > 0 {
			input.DeleteEvent.Detail["not_attempted_delivery_run_ids"] = result.NotAttemptedDeliveryRunIDs
		}
		if err = r.insertTaskEventTx(ctx, tx, input.DeleteEvent); err != nil {
			return TaskDeleteFinalizationResult{}, err
		}
		deleteQuery := `DELETE FROM automation_scheduled_tasks WHERE owner_user_id = ? AND job_id = ? AND deletion_state <> '' AND deletion_token = ?`
		deleteArgs := []any{ownerUserID, jobID, token}
		if input.ExpectedDeletionState != "" {
			deleteArgs = append(deleteArgs, input.ExpectedDeletionState)
			deleteQuery += ` AND deletion_state = ?`
		}
		if input.ExpectedConfigurationVersion != nil {
			deleteArgs = append(deleteArgs, *input.ExpectedConfigurationVersion)
			deleteQuery += ` AND configuration_version = ?`
		}
		count, err := r.execAffected(ctx, tx, deleteQuery, deleteArgs...)
		if err != nil {
			return TaskDeleteFinalizationResult{}, err
		}
		if count != 1 {
			return TaskDeleteFinalizationResult{}, automationdomain.ErrTaskDeleting
		}
		return result, nil
	})
}

func (r *Repository) requireExactDeletionClaimTx(ctx context.Context, tx *sql.Tx, ownerUserID, jobID, token, expectedState string, expectedVersion *int64) error {
	var storedToken, storedState string
	var storedVersion int64
	query := `SELECT COALESCE(deletion_token, ''), COALESCE(deletion_state, ''), configuration_version
FROM automation_scheduled_tasks WHERE owner_user_id = ? AND job_id = ? AND deletion_state <> ''`
	if r.isPostgres {
		query += ` FOR UPDATE`
	}
	err := r.queryRow(ctx, tx, query, ownerUserID, jobID).Scan(&storedToken, &storedState, &storedVersion)
	if errors.Is(err, sql.ErrNoRows) {
		return automationdomain.ErrJobNotFound
	}
	if err != nil {
		return err
	}
	if strings.TrimSpace(storedToken) != token {
		return automationdomain.ErrTaskDeleting
	}
	if expectedState != "" && strings.TrimSpace(storedState) != expectedState {
		return automationdomain.ErrTaskDeletionReviewConflict
	}
	if expectedVersion != nil && (*expectedVersion < 1 || storedVersion != *expectedVersion) {
		return automationdomain.ErrConfigurationVersionConflict
	}
	return nil
}

func (r *Repository) listDeletionDeliveryRunIDsTx(ctx context.Context, tx *sql.Tx, ownerUserID, jobID string) ([]string, []string, []string, error) {
	type pair struct{ runID, status string }
	rows, err := storage.QueryAll(ctx, tx, r.dialect, `SELECT run_id, delivery_status FROM automation_task_runs
WHERE owner_user_id = ? AND job_id = ? AND delivery_dead_letter_at IS NULL
  AND (delivery_status IN ('failed', 'retrying') OR (delivery_status = 'pending' AND status NOT IN ('pending', 'running')))`,
		func(row storage.RowScanner) (pair, error) {
			var p pair
			return p, row.Scan(&p.runID, &p.status)
		}, ownerUserID, jobID,
	)
	if err != nil {
		return nil, nil, nil, err
	}
	failed, unconfirmed, notAttempted := make([]string, 0), make([]string, 0), make([]string, 0)
	for _, row := range rows {
		id := strings.TrimSpace(row.runID)
		switch strings.TrimSpace(row.status) {
		case automationdomain.DeliveryStatusRetrying:
			unconfirmed = append(unconfirmed, id)
		case automationdomain.DeliveryStatusPending:
			notAttempted = append(notAttempted, id)
		default:
			failed = append(failed, id)
		}
	}
	return failed, unconfirmed, notAttempted, nil
}

func (r *Repository) cancelDeletionRunsTx(ctx context.Context, tx *sql.Tx, input TaskDeleteFinalizationInput) error {
	_, err := r.exec(ctx, tx, `UPDATE automation_task_runs
SET status = CASE WHEN status IN ('pending', 'running') THEN ? ELSE status END,
    finished_at = CASE WHEN status IN ('pending', 'running') THEN ? ELSE finished_at END,
    error_message = CASE WHEN status IN ('pending', 'running') THEN ? ELSE error_message END,
    delivery_status = CASE WHEN status IN ('pending', 'running') AND delivery_status = 'pending' THEN ? ELSE delivery_status END,
    delivery_error = CASE WHEN status IN ('pending', 'running') AND delivery_status = 'pending' THEN ? ELSE delivery_error END,
    delivery_next_attempt_at = CASE WHEN status IN ('pending', 'running') AND delivery_status = 'pending' THEN NULL ELSE delivery_next_attempt_at END,
    delivery_dead_letter_at = CASE WHEN status IN ('pending', 'running') AND delivery_status = 'pending' THEN ? ELSE delivery_dead_letter_at END,
    delivery_attempt_id = CASE WHEN status IN ('pending', 'running') AND delivery_status = 'pending' THEN NULL ELSE delivery_attempt_id END,
    delivery_attempt_started_at = CASE WHEN status IN ('pending', 'running') AND delivery_status = 'pending' THEN NULL ELSE delivery_attempt_started_at END,
    block_state = '', blocked_request_id = NULL, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND (status IN ('pending', 'running') OR block_state <> '')`,
		automationdomain.RunStatusCancelled, input.FinishedAt.UTC(), nullString(input.ActiveRunMessage),
		automationdomain.DeliveryStatusNotAttempted, nullString(input.PendingDeliveryError), input.DeliveryDeadLetter.UTC(),
		strings.TrimSpace(input.OwnerUserID), strings.TrimSpace(input.JobID),
	)
	return err
}

func (r *Repository) supersedeDeletionPermissionsTx(ctx context.Context, tx *sql.Tx, ownerUserID, jobID string) error {
	_, err := r.exec(ctx, tx, `UPDATE automation_permission_requests
SET status = ?, decision = NULL, resolved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND status = ?`,
		automationdomain.PermissionRequestStatusSuperseded, ownerUserID, jobID, automationdomain.PermissionRequestStatusPending,
	)
	return err
}

func (r *Repository) deadLetterDeletionDeliveriesTx(ctx context.Context, tx *sql.Tx, input TaskDeleteFinalizationInput) error {
	ownerUserID, jobID, deadLetter := strings.TrimSpace(input.OwnerUserID), strings.TrimSpace(input.JobID), input.DeliveryDeadLetter.UTC()
	if _, err := r.exec(ctx, tx, `UPDATE automation_task_runs
SET delivery_status = ?, delivery_error = ?, delivered_at = NULL, delivery_next_attempt_at = NULL,
    delivery_dead_letter_at = ?, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND delivery_dead_letter_at IS NULL AND delivery_status = 'failed'`,
		automationdomain.DeliveryStatusFailed, nullString(input.DeliveryError), deadLetter, ownerUserID, jobID,
	); err != nil {
		return err
	}
	if _, err := r.exec(ctx, tx, `UPDATE automation_task_runs
SET delivery_error = ?, delivery_next_attempt_at = NULL, delivery_dead_letter_at = ?,
    delivery_attempt_id = NULL, delivery_attempt_started_at = NULL, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND delivery_dead_letter_at IS NULL AND delivery_status = 'retrying'`,
		nullString(input.UnconfirmedDeliveryError), deadLetter, ownerUserID, jobID,
	); err != nil {
		return err
	}
	_, err := r.exec(ctx, tx, `UPDATE automation_task_runs
SET delivery_status = ?, delivery_error = ?, delivered_at = NULL, delivery_next_attempt_at = NULL,
    delivery_dead_letter_at = ?, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND delivery_dead_letter_at IS NULL AND delivery_status = 'pending' AND status NOT IN ('pending', 'running')`,
		automationdomain.DeliveryStatusNotAttempted, nullString(input.PendingDeliveryError), deadLetter, ownerUserID, jobID,
	)
	return err
}

func (r *Repository) insertTaskEventTx(ctx context.Context, tx *sql.Tx, input TaskEventInput) error {
	detail := input.Detail
	if detail == nil {
		detail = map[string]any{}
	}
	body, err := json.Marshal(detail)
	if err != nil {
		return err
	}
	_, err = r.exec(ctx, tx, `INSERT INTO automation_task_events (
    event_id, job_id, owner_user_id, agent_id, action, actor_user_id,
    actor_agent_id, run_id, detail_json, created_at
) VALUES (`+storage.Placeholders(9)+`, CURRENT_TIMESTAMP)`,
		strings.TrimSpace(input.EventID), strings.TrimSpace(input.JobID), strings.TrimSpace(input.OwnerUserID),
		strings.TrimSpace(input.AgentID), strings.TrimSpace(input.Action), nullString(input.ActorUserID),
		nullString(input.ActorAgentID), nullString(input.RunID), string(body),
	)
	return err
}
