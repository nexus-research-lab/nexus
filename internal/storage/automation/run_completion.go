// INPUT: exact owner/job/run terminal observation 与完成前计算出的 runtime 快照。
// OUTPUT: 同事务 terminal run、exact active task runtime 释放与最后完成 run 身份。
// POS: Automation execution→delivery 两阶段边界；提交失败时外部投递不得开始。
package automation

import (
	"context"
	"database/sql"
	"strings"
	"time"

	automationdomain "github.com/nexus-research-lab/nexus/internal/automation/types"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

type RunTerminalCommitInput struct {
	OwnerUserID                  string
	JobID                        string
	ExpectedConfigurationVersion int64
	Finish                       RunFinishInput
	Runtime                      JobRuntimeUpdateInput
}

type RunTerminalCommitResult struct {
	Committed      bool
	RuntimeUpdated bool
}

type DeletingRunTerminalCommitInput struct {
	OwnerUserID   string
	JobID         string
	DeletionToken string
	Finish        RunFinishInput
}

func isTerminalRunStatus(status string) bool {
	return status == automationdomain.RunStatusSucceeded ||
		status == automationdomain.RunStatusFailed ||
		status == automationdomain.RunStatusCancelled
}

// CommitRunTerminalAndRuntime 先 exact 提交 terminal run；只有 task 仍由同一 run 持有时才释放 runtime。
func (r *Repository) CommitRunTerminalAndRuntime(ctx context.Context, input RunTerminalCommitInput) (RunTerminalCommitResult, error) {
	ownerUserID := strings.TrimSpace(input.OwnerUserID)
	jobID := strings.TrimSpace(input.JobID)
	runID := strings.TrimSpace(input.Finish.RunID)
	if ownerUserID == "" || jobID == "" || runID == "" || !isTerminalRunStatus(strings.TrimSpace(input.Finish.Status)) {
		return RunTerminalCommitResult{}, automationdomain.ErrRunCompletionConflict
	}
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (RunTerminalCommitResult, error) {
		committed, err := r.commitTerminalRun(ctx, tx, ownerUserID, jobID, input.Finish)
		if err != nil {
			return RunTerminalCommitResult{}, err
		}
		if !committed {
			return RunTerminalCommitResult{}, automationdomain.ErrRunCompletionConflict
		}
		var runningRunID, deletionState string
		if err = r.queryRow(ctx, tx, `SELECT COALESCE(running_run_id, ''), COALESCE(deletion_state, '') FROM automation_scheduled_tasks WHERE owner_user_id = ? AND job_id = ?`, ownerUserID, jobID).Scan(&runningRunID, &deletionState); err != nil {
			if err == sql.ErrNoRows {
				return RunTerminalCommitResult{}, automationdomain.ErrTaskDeleting
			}
			return RunTerminalCommitResult{}, err
		}
		if strings.TrimSpace(deletionState) != "" {
			return RunTerminalCommitResult{}, automationdomain.ErrTaskDeleting
		}
		runtimeUpdated := false
		if strings.TrimSpace(runningRunID) == runID {
			nextRunningRunID, nextRunningStartedAt, err := r.latestActiveRunIdentity(ctx, tx, ownerUserID, jobID)
			if err != nil {
				return RunTerminalCommitResult{}, err
			}
			runtimeUpdated, err = r.releaseCompletedTaskRuntime(ctx, tx, input, nextRunningRunID, nextRunningStartedAt)
			if err != nil {
				return RunTerminalCommitResult{}, err
			}
			if !runtimeUpdated {
				return RunTerminalCommitResult{}, automationdomain.ErrRunCompletionConflict
			}
		} else if err = r.updateCompletedTaskFacts(ctx, tx, input); err != nil {
			return RunTerminalCommitResult{}, err
		}
		return RunTerminalCommitResult{Committed: true, RuntimeUpdated: runtimeUpdated}, nil
	})
}

// CommitDeletingRunTerminal 保存任务已进入 deleting 后到达的精确执行终态，不修改 task runtime/summary 且抑制外投。
func (r *Repository) CommitDeletingRunTerminal(ctx context.Context, input DeletingRunTerminalCommitInput) error {
	ownerUserID := strings.TrimSpace(input.OwnerUserID)
	jobID := strings.TrimSpace(input.JobID)
	runID := strings.TrimSpace(input.Finish.RunID)
	token := strings.TrimSpace(input.DeletionToken)
	terminalStatus := strings.TrimSpace(input.Finish.Status)
	if ownerUserID == "" || jobID == "" || runID == "" || token == "" || !isTerminalRunStatus(terminalStatus) {
		return automationdomain.ErrRunCompletionConflict
	}
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_task_runs
SET status = ?, finished_at = ?, error_message = ?, session_id = ?, message_count = ?,
    result_summary = ?, assistant_text = ?, result_text = ?, artifact_path = ?,
    delivery_status = ?, delivery_error = ?, delivered_at = NULL, delivery_attempts = 0,
    delivery_attempt_id = NULL, delivery_attempt_started_at = NULL,
    delivery_next_attempt_at = NULL, delivery_dead_letter_at = ?,
    block_state = '', blocked_request_id = NULL, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND status IN (?, ?)
  AND EXISTS (
      SELECT 1 FROM automation_scheduled_tasks task
      WHERE task.owner_user_id = ? AND task.job_id = ? AND COALESCE(task.deletion_state, '') <> '' AND task.deletion_token = ?
  )`,
		terminalStatus, input.Finish.FinishedAt.UTC(), nullableString(input.Finish.ErrorMessage),
		nullableString(input.Finish.SessionID), input.Finish.MessageCount,
		nullableString(input.Finish.ResultSummary), nullableString(input.Finish.AssistantText),
		nullableString(input.Finish.ResultText), nullableString(input.Finish.ArtifactPath),
		automationdomain.DeliveryStatusNotAttempted, "result delivery was not attempted because task deletion is in progress",
		input.Finish.FinishedAt.UTC(), ownerUserID, jobID, runID,
		automationdomain.RunStatusPending, automationdomain.RunStatusRunning, ownerUserID, jobID, token,
	)
	if err != nil {
		return err
	}
	if count != 1 {
		return automationdomain.ErrRunCompletionConflict
	}
	return nil
}

func (r *Repository) updateCompletedTaskFacts(ctx context.Context, tx *sql.Tx, input RunTerminalCommitInput) error {
	runtime := input.Runtime
	_, err := r.exec(ctx, tx, `UPDATE automation_scheduled_tasks
SET last_run_at = ?, last_run_status = ?, failure_streak = ?, last_error = ?,
    last_delivery_status = ?, last_completed_run_id = ?, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND deletion_state = '' AND (last_run_at IS NULL OR last_run_at <= ?)`,
		nullableTime(runtime.LastRunAt), nullString(runtime.LastRunStatus), runtime.FailureStreak,
		nullableString(runtime.LastError), nullString(runtime.LastDeliveryStatus),
		strings.TrimSpace(input.Finish.RunID), strings.TrimSpace(input.OwnerUserID), strings.TrimSpace(input.JobID),
		input.Finish.FinishedAt.UTC(),
	)
	return err
}

func (r *Repository) latestActiveRunIdentity(ctx context.Context, tx *sql.Tx, ownerUserID, jobID string) (string, *time.Time, error) {
	var runID string
	var startedAt sql.NullTime
	err := r.queryRow(ctx, tx, `SELECT run_id, started_at FROM automation_task_runs
WHERE owner_user_id = ? AND job_id = ? AND status IN (?, ?) AND finished_at IS NULL
ORDER BY started_at DESC, run_id DESC LIMIT 1`,
		ownerUserID, jobID, automationdomain.RunStatusPending, automationdomain.RunStatusRunning,
	).Scan(&runID, &startedAt)
	if err == sql.ErrNoRows {
		return "", nil, nil
	}
	if err != nil {
		return "", nil, err
	}
	return strings.TrimSpace(runID), nullTimePointer(startedAt), nil
}

func (r *Repository) commitTerminalRun(ctx context.Context, tx *sql.Tx, ownerUserID, jobID string, input RunFinishInput) (bool, error) {
	count, err := r.execAffected(ctx, tx, `UPDATE automation_task_runs
SET status = ?, finished_at = ?, error_message = ?, session_id = ?, message_count = ?,
    result_summary = ?, assistant_text = ?, result_text = ?, artifact_path = ?,
    delivery_to = COALESCE(?, delivery_to), delivery_status = ?, delivery_error = ?,
    delivered_at = NULL, delivery_attempts = 0, delivery_attempt_id = NULL,
    delivery_attempt_started_at = NULL, delivery_next_attempt_at = NULL,
    delivery_dead_letter_at = NULL, block_state = '', blocked_request_id = NULL, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND status IN (?, ?)
  AND EXISTS (
      SELECT 1 FROM automation_scheduled_tasks task
      WHERE task.owner_user_id = ? AND task.job_id = ? AND COALESCE(task.deletion_state, '') = ''
  )`,
		strings.TrimSpace(input.Status), input.FinishedAt.UTC(), nullableString(input.ErrorMessage),
		nullableString(input.SessionID), input.MessageCount,
		nullableString(input.ResultSummary), nullableString(input.AssistantText),
		nullableString(input.ResultText), nullableString(input.ArtifactPath),
		nullString(input.DeliveryTo), nullString(finishedRunDeliveryStatus(input)),
		nullableString(input.DeliveryError), ownerUserID, jobID, strings.TrimSpace(input.RunID),
		automationdomain.RunStatusPending, automationdomain.RunStatusRunning, ownerUserID, jobID,
	)
	return count == 1, err
}

func (r *Repository) releaseCompletedTaskRuntime(ctx context.Context, tx *sql.Tx, input RunTerminalCommitInput, nextRunningRunID string, nextRunningStartedAt *time.Time) (bool, error) {
	runtime := input.Runtime
	commonTail := `running_run_id = ?, running_started_at = ?, last_run_at = ?, last_run_status = ?,
    failure_streak = ?, last_error = ?, last_delivery_status = ?, last_completed_run_id = ?, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND COALESCE(running_run_id, '') = ? AND deletion_state = ''`
	commonArgs := []any{
		nullString(nextRunningRunID), nullableTime(nextRunningStartedAt),
		nullableTime(runtime.LastRunAt), nullString(runtime.LastRunStatus),
		runtime.FailureStreak, nullableString(runtime.LastError), nullString(runtime.LastDeliveryStatus),
		strings.TrimSpace(input.Finish.RunID), strings.TrimSpace(input.OwnerUserID),
		strings.TrimSpace(input.JobID), strings.TrimSpace(input.Finish.RunID),
	}
	if input.ExpectedConfigurationVersion > 0 {
		args := append([]any{nullableTime(runtime.NextRunAt)}, commonArgs...)
		args = append(args, input.ExpectedConfigurationVersion)
		count, err := r.execAffected(ctx, tx, `UPDATE automation_scheduled_tasks SET next_run_at = ?, `+commonTail+` AND configuration_version = ?`, args...)
		if err != nil || count == 1 {
			return count == 1, err
		}
	}
	// 配置在执行期间变化时保留新 schedule/next_run_at，只释放 exact run 并写入完成事实。
	count, err := r.execAffected(ctx, tx, `UPDATE automation_scheduled_tasks SET `+commonTail, commonArgs...)
	return count == 1, err
}
