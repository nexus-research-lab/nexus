// INPUT: owner-scoped automation capability requests, task policy CAS 与 run 阻塞/恢复状态。
// OUTPUT: 持久审批请求、原子决策结果、无结果终态投递收口和绑定 exact request 的同一 logical run 重试状态。
// POS: automation 权限事实的 SQL 仓储；不解释具体工具或 connector 语义。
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

type PermissionRequestCreateInput struct {
	Request    automationdomain.AutomationPermissionRequest
	TaskState  string
	BlockState string
}

type PermissionRequestDecisionStoreInput struct {
	OwnerUserID       string
	RequestID         string
	Decision          string
	ResolvedByUserID  string
	ResolvedAt        time.Time
	ExpectedRevision  int
	NextPolicy        *automationdomain.TaskPermissionPolicy
	TaskState         string
	RunBlockState     string
	FinishRunAsDenied bool
	DeniedMessage     string
}

type RunResumeInput struct {
	RunID                    string
	OwnerUserID              string
	RequestID                string
	RoundID                  string
	SessionKey               string
	StartedAt                time.Time
	PermissionPolicyRevision int
}

type TaskPermissionBoundaryUpdateInput struct {
	Job                  automationdomain.ScheduledTask
	ExpectedVersion      *int64
	ExpectedRunningRunID *string
	CancellationMessage  string
}

const permissionRequestSelectSQL = `SELECT
    request_id, owner_user_id, job_id, run_id, policy_revision, kind, status,
    decision, capability_json, input_summary_json, title, description, reason,
    session_key, delivery_session_key, round_id, tool_use_id, resume_safe, resolved_by_user_id,
    created_at, updated_at, resolved_at
FROM automation_permission_requests`

// UpdateTaskAndInvalidatePermissionBoundary 原子提交任务新定义，并使旧 revision
// 的 pending request 与 blocked run 失效。返回值只用于事务成功后的通知。
func (r *Repository) UpdateTaskAndInvalidatePermissionBoundary(
	ctx context.Context,
	input TaskPermissionBoundaryUpdateInput,
) (*automationdomain.ScheduledTask, []automationdomain.AutomationPermissionRequest, error) {
	type res struct {
		task     *automationdomain.ScheduledTask
		requests []automationdomain.AutomationPermissionRequest
	}
	out, err := retrySQLite(ctx, r, func() (res, error) {
		task, requests, err := r.updateTaskAndInvalidatePermissionBoundaryOnce(ctx, input)
		return res{task: task, requests: requests}, err
	})
	return out.task, out.requests, err
}

func (r *Repository) updateTaskAndInvalidatePermissionBoundaryOnce(
	ctx context.Context,
	input TaskPermissionBoundaryUpdateInput,
) (*automationdomain.ScheduledTask, []automationdomain.AutomationPermissionRequest, error) {
	var (
		definitionQuery string
		definitionArgs  []any
		err             error
	)
	if input.ExpectedVersion != nil {
		definitionQuery, definitionArgs, err = r.scheduledTaskVersionUpdateStatement(input.Job, *input.ExpectedVersion, input.ExpectedRunningRunID)
	} else {
		definitionQuery = r.upsertScheduledTaskQuery
		definitionArgs, err = scheduledTaskUpsertArgs(input.Job)
	}
	if err != nil {
		return nil, nil, err
	}
	ownerUserID := strings.TrimSpace(input.Job.OwnerUserID)
	jobID := strings.TrimSpace(input.Job.JobID)
	pending, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) ([]automationdomain.AutomationPermissionRequest, error) {
		pending, err := r.listPendingPermissionRequestsForTaskTx(ctx, tx, ownerUserID, jobID)
		if err != nil {
			return nil, err
		}
		result, err := tx.ExecContext(ctx, definitionQuery, definitionArgs...)
		if err != nil {
			return nil, err
		}
		count, err := result.RowsAffected()
		if err != nil {
			return nil, err
		}
		if count != 1 {
			if input.ExpectedVersion != nil {
				return nil, automationdomain.ErrConfigurationVersionConflict
			}
			return nil, automationdomain.ErrTaskDeleting
		}
		if _, err = r.exec(ctx, tx, `UPDATE automation_permission_requests
SET status = ?, decision = NULL, resolved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND status = ?`,
			automationdomain.PermissionRequestStatusSuperseded, ownerUserID, jobID, automationdomain.PermissionRequestStatusPending,
		); err != nil {
			return nil, err
		}
		invalidatedRunID, err := r.latestBlockedRunForPermissionInvalidationTx(ctx, tx, ownerUserID, jobID, input.Job.PermissionPolicy.Revision)
		if err != nil {
			return nil, err
		}
		invalidatedCount, err := r.execAffected(ctx, tx, `UPDATE automation_task_runs
SET status = ?, finished_at = CURRENT_TIMESTAMP, error_message = ?, delivery_status = ?,
    delivery_error = NULL, delivered_at = NULL, delivery_attempts = 0,
    delivery_attempt_id = NULL, delivery_attempt_started_at = NULL,
    delivery_next_attempt_at = NULL, delivery_dead_letter_at = NULL,
    block_state = '', blocked_request_id = NULL, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND block_state <> '' AND permission_policy_revision <> ?`,
			automationdomain.RunStatusCancelled, nullString(input.CancellationMessage),
			automationdomain.DeliveryStatusNotAttempted, ownerUserID, jobID, input.Job.PermissionPolicy.Revision,
		)
		if err != nil {
			return nil, err
		}
		if invalidatedCount > 0 && invalidatedRunID != "" {
			if err = r.projectPermissionTerminalRunSummaryTx(ctx, tx, ownerUserID, jobID, invalidatedRunID); err != nil {
				return nil, err
			}
		}
		return pending, nil
	})
	if err != nil {
		return nil, nil, err
	}
	updated, err := r.GetScheduledTask(ctx, ownerUserID, jobID)
	if err != nil {
		return nil, nil, err
	}
	if updated == nil {
		return nil, nil, automationdomain.ErrJobNotFound
	}
	return updated, pending, nil
}

func (r *Repository) latestBlockedRunForPermissionInvalidationTx(ctx context.Context, tx *sql.Tx, ownerUserID, jobID string, nextPolicyRevision int) (string, error) {
	var runID string
	err := r.queryRow(ctx, tx, `SELECT run_id FROM automation_task_runs
WHERE owner_user_id = ? AND job_id = ? AND block_state <> '' AND permission_policy_revision <> ?
ORDER BY run_id DESC LIMIT 1`, strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), nextPolicyRevision).Scan(&runID)
	if err == sql.ErrNoRows {
		return "", nil
	}
	return strings.TrimSpace(runID), err
}

func (r *Repository) projectPermissionTerminalRunSummaryTx(ctx context.Context, tx *sql.Tx, ownerUserID, jobID, runID string) error {
	ownerUserID, jobID, runID = strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), strings.TrimSpace(runID)
	var status, deliveryStatus string
	var finishedAt time.Time
	var errorMessage sql.NullString
	if err := r.queryRow(ctx, tx, `SELECT status, finished_at, error_message, delivery_status
FROM automation_task_runs
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND status IN (?, ?, ?) AND finished_at IS NOT NULL`,
		ownerUserID, jobID, runID,
		automationdomain.RunStatusSucceeded, automationdomain.RunStatusFailed, automationdomain.RunStatusCancelled,
	).Scan(&status, &finishedAt, &errorMessage, &deliveryStatus); err != nil {
		return err
	}
	_, err := r.exec(ctx, tx, `UPDATE automation_scheduled_tasks
SET last_run_at = ?, last_run_status = ?, failure_streak = failure_streak + 1,
    last_error = ?, last_delivery_status = ?, last_completed_run_id = ?, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND deletion_state = ''
  AND NOT EXISTS (
      SELECT 1 FROM automation_task_runs newer
      WHERE newer.owner_user_id = ? AND newer.job_id = ? AND newer.status IN (?, ?, ?)
        AND newer.finished_at IS NOT NULL
        AND (newer.finished_at > ? OR (newer.finished_at = ? AND newer.run_id > ?))
  )`,
		finishedAt.UTC(), strings.TrimSpace(status), nullString(errorMessage.String),
		strings.TrimSpace(deliveryStatus), runID, ownerUserID, jobID, ownerUserID, jobID,
		automationdomain.RunStatusSucceeded, automationdomain.RunStatusFailed, automationdomain.RunStatusCancelled,
		finishedAt.UTC(), finishedAt.UTC(), runID,
	)
	return err
}

func (r *Repository) listPendingPermissionRequestsForTaskTx(ctx context.Context, tx *sql.Tx, ownerUserID, jobID string) ([]automationdomain.AutomationPermissionRequest, error) {
	return storage.QueryAll(ctx, tx, r.dialect,
		permissionRequestSelectSQL+` WHERE owner_user_id = ? AND job_id = ? AND status = ? ORDER BY created_at DESC, request_id DESC`,
		scanAutomationPermissionRequestValue,
		strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), automationdomain.PermissionRequestStatusPending,
	)
}

// UpdateTaskPermissionPolicyIfRevision 只在修订仍匹配时写入任务授权快照。
func (r *Repository) UpdateTaskPermissionPolicyIfRevision(ctx context.Context, ownerUserID, jobID string, expectedRevision int, policy automationdomain.TaskPermissionPolicy, state string) (bool, error) {
	body, err := json.Marshal(policy)
	if err != nil {
		return false, err
	}
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_scheduled_tasks
SET permission_policy_json = ?, permission_policy_revision = ?, permission_state = ?,
    pending_permission_request_id = NULL, updated_at = CURRENT_TIMESTAMP
WHERE job_id = ? AND owner_user_id = ? AND permission_policy_revision = ? AND deletion_state = ''`,
		string(body), policy.Revision, strings.TrimSpace(state),
		strings.TrimSpace(jobID), strings.TrimSpace(ownerUserID), expectedRevision,
	)
	return count > 0, err
}

// SetTaskPermissionState 更新任务交互状态，不改授权修订。
func (r *Repository) SetTaskPermissionState(ctx context.Context, ownerUserID, jobID, state, pendingRequestID string) error {
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_scheduled_tasks
SET permission_state = ?, pending_permission_request_id = ?, updated_at = CURRENT_TIMESTAMP
WHERE job_id = ? AND owner_user_id = ? AND deletion_state = ''`,
		strings.TrimSpace(state), nullString(pendingRequestID), strings.TrimSpace(jobID), strings.TrimSpace(ownerUserID),
	)
	if err != nil {
		return err
	}
	if count != 1 {
		return automationdomain.ErrTaskDeleting
	}
	return nil
}

// ClearTaskPermissionRetryState 只清理调用方持有的 exact retry request。
func (r *Repository) ClearTaskPermissionRetryState(ctx context.Context, ownerUserID, jobID string, policyRevision int, requestID string) (bool, error) {
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_scheduled_tasks
SET permission_state = ?, pending_permission_request_id = NULL, updated_at = CURRENT_TIMESTAMP
WHERE job_id = ? AND owner_user_id = ? AND permission_policy_revision = ? AND pending_permission_request_id = ? AND deletion_state = ''`,
		automationdomain.TaskPermissionStateReady, strings.TrimSpace(jobID), strings.TrimSpace(ownerUserID), policyRevision, strings.TrimSpace(requestID),
	)
	return count == 1, err
}

// RestoreTaskPermissionRetryState 在 task 尚未绑定请求或仍绑定同一请求时恢复。
func (r *Repository) RestoreTaskPermissionRetryState(ctx context.Context, ownerUserID, jobID string, policyRevision int, requestID string) (bool, error) {
	ownerUserID, jobID, requestID = strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), strings.TrimSpace(requestID)
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_scheduled_tasks
SET permission_state = ?, pending_permission_request_id = ?, updated_at = CURRENT_TIMESTAMP
WHERE job_id = ? AND owner_user_id = ? AND permission_policy_revision = ? AND deletion_state = ''
  AND (pending_permission_request_id IS NULL OR pending_permission_request_id = '' OR pending_permission_request_id = ?)
  AND EXISTS (
    SELECT 1 FROM automation_task_runs AS run
    WHERE run.owner_user_id = ? AND run.job_id = ? AND run.status = ? AND run.block_state = ? AND run.blocked_request_id = ?
  )`,
		automationdomain.TaskPermissionStateReadyToRetry, nullString(requestID),
		jobID, ownerUserID, policyRevision, requestID,
		ownerUserID, jobID, automationdomain.RunStatusPending, automationdomain.RunBlockStateReadyToRetry, requestID,
	)
	return count == 1, err
}

// SupersedePendingPermissionRequests 使旧任务修订上的未决请求失效。
func (r *Repository) SupersedePendingPermissionRequests(ctx context.Context, ownerUserID, jobID string) error {
	_, err := r.execWithRetry(ctx, `UPDATE automation_permission_requests
SET status = ?, decision = NULL, resolved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND status = ?`,
		automationdomain.PermissionRequestStatusSuperseded, strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), automationdomain.PermissionRequestStatusPending,
	)
	return err
}

// CancelBlockedRunsForTaskRevision 结束已被新任务修订取代的阻塞 run。
func (r *Repository) CancelBlockedRunsForTaskRevision(ctx context.Context, ownerUserID, jobID string, currentRevision int, message string) error {
	_, err := r.execWithRetry(ctx, `UPDATE automation_task_runs
SET status = ?, finished_at = CURRENT_TIMESTAMP, error_message = ?,
    block_state = '', blocked_request_id = NULL, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND block_state <> '' AND permission_policy_revision <> ?`,
		automationdomain.RunStatusCancelled, nullString(message),
		strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), currentRevision,
	)
	return err
}

// CreatePermissionRequestAndBlockRun 原子写入请求、任务卡片状态和 run 阻塞状态。
func (r *Repository) CreatePermissionRequestAndBlockRun(ctx context.Context, input PermissionRequestCreateInput) (*automationdomain.AutomationPermissionRequest, bool, error) {
	request := input.Request
	request.RequestID = strings.TrimSpace(request.RequestID)
	request.OwnerUserID = strings.TrimSpace(request.OwnerUserID)
	request.JobID = strings.TrimSpace(request.JobID)
	request.RunID = strings.TrimSpace(request.RunID)
	request.Kind = strings.TrimSpace(request.Kind)
	request.Capability.ToolName = strings.TrimSpace(request.Capability.ToolName)
	request.Capability.ConnectorID = strings.TrimSpace(request.Capability.ConnectorID)
	request.Capability.Effect = strings.TrimSpace(request.Capability.Effect)
	request.Capability.ResourceScope = strings.TrimSpace(request.Capability.ResourceScope)
	request.Capability.InputFingerprint = strings.TrimSpace(request.Capability.InputFingerprint)
	request.Title = strings.TrimSpace(request.Title)
	request.Description = strings.TrimSpace(request.Description)
	request.Reason = strings.TrimSpace(request.Reason)
	request.SessionKey = strings.TrimSpace(request.SessionKey)
	request.DeliverySessionKey = strings.TrimSpace(request.DeliverySessionKey)
	request.RoundID = strings.TrimSpace(request.RoundID)
	request.ToolUseID = strings.TrimSpace(request.ToolUseID)
	input.TaskState = strings.TrimSpace(input.TaskState)
	input.BlockState = strings.TrimSpace(input.BlockState)
	capabilityJSON, err := json.Marshal(request.Capability)
	if err != nil {
		return nil, false, err
	}
	inputSummaryJSON, err := json.Marshal(request.InputSummary)
	if err != nil {
		return nil, false, err
	}
	created, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (bool, error) {
		createdCount, err := r.execAffected(ctx, tx, `INSERT INTO automation_permission_requests (
    request_id, owner_user_id, job_id, run_id, policy_revision, kind, status,
    tool_name, connector_id, effect, resource_scope, input_fingerprint,
    capability_json, input_summary_json, title, description, reason,
    session_key, delivery_session_key, round_id, tool_use_id, resume_safe, created_at, updated_at
) VALUES (`+storage.Placeholders(22)+`,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING`,
			request.RequestID, request.OwnerUserID, request.JobID, nullString(request.RunID),
			request.PolicyRevision, request.Kind, automationdomain.PermissionRequestStatusPending,
			request.Capability.ToolName, nullString(request.Capability.ConnectorID),
			request.Capability.Effect, nullString(request.Capability.ResourceScope),
			request.Capability.InputFingerprint, string(capabilityJSON), string(inputSummaryJSON),
			nullString(request.Title), nullString(request.Description), nullString(request.Reason),
			nullString(request.SessionKey), nullString(request.DeliverySessionKey),
			nullString(request.RoundID), nullString(request.ToolUseID), request.ResumeSafe,
		)
		if err != nil {
			return false, err
		}
		created := createdCount > 0
		if !created {
			existing, err := r.getPendingPermissionRequestByCapabilityTx(ctx, tx, request)
			if err != nil {
				return false, err
			}
			request = *existing
		}
		taskCount, err := r.execAffected(ctx, tx, `UPDATE automation_scheduled_tasks
SET permission_state = ?, pending_permission_request_id = ?, updated_at = CURRENT_TIMESTAMP
WHERE job_id = ? AND owner_user_id = ? AND permission_policy_revision = ?
  AND (pending_permission_request_id IS NULL OR pending_permission_request_id = ?) AND deletion_state = ''`,
			input.TaskState, request.RequestID, request.JobID, request.OwnerUserID, request.PolicyRevision, request.RequestID,
		)
		if err != nil {
			return false, err
		}
		if taskCount == 0 {
			return false, automationdomain.ErrPermissionRequestStale
		}
		if request.RunID != "" {
			runCount, err := r.execAffected(ctx, tx, `UPDATE automation_task_runs
SET status = ?, block_state = ?, blocked_request_id = ?, error_message = ?, finished_at = NULL, updated_at = CURRENT_TIMESTAMP
WHERE run_id = ? AND owner_user_id = ? AND permission_policy_revision = ? AND status IN (?, ?)`,
				automationdomain.RunStatusPending, input.BlockState, request.RequestID, nullString(request.Reason),
				request.RunID, request.OwnerUserID, request.PolicyRevision,
				automationdomain.RunStatusPending, automationdomain.RunStatusRunning,
			)
			if err != nil {
				return false, err
			}
			if runCount == 0 {
				return false, automationdomain.ErrPermissionRequestStale
			}
		}
		return created, nil
	})
	if err != nil {
		return nil, false, err
	}
	loaded, err := r.GetPermissionRequest(ctx, request.OwnerUserID, request.RequestID)
	return loaded, created, err
}

func (r *Repository) getPendingPermissionRequestByCapabilityTx(ctx context.Context, tx *sql.Tx, request automationdomain.AutomationPermissionRequest) (*automationdomain.AutomationPermissionRequest, error) {
	item, err := scanAutomationPermissionRequest(r.queryRow(ctx, tx, permissionRequestSelectSQL+`
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND kind = ? AND input_fingerprint = ? AND status = ?
ORDER BY created_at DESC, request_id DESC LIMIT 1`,
		request.OwnerUserID, request.JobID, request.RunID, request.Kind, request.Capability.InputFingerprint, automationdomain.PermissionRequestStatusPending,
	))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, automationdomain.ErrPermissionRequestNotFound
	}
	return item, err
}

// ListPermissionRequests 返回 owner 可见的审批请求。
func (r *Repository) ListPermissionRequests(ctx context.Context, ownerUserID, status, jobID string) ([]automationdomain.AutomationPermissionRequest, error) {
	query, args := r.permissionRequestListQuery(ownerUserID, status, jobID)
	return storage.QueryAll(ctx, r.db, r.dialect, query, scanAutomationPermissionRequestValue, args...)
}

func (r *Repository) permissionRequestListQuery(ownerUserID, status, jobID string) (string, []any) {
	args := make([]any, 0, 4)
	conditions := make([]string, 0, 3)
	if value := strings.TrimSpace(ownerUserID); value != "" {
		args = append(args, value)
		conditions = append(conditions, "owner_user_id = ?")
	}
	if value := strings.TrimSpace(status); value != "" {
		if value == "actionable" {
			args = append(args, automationdomain.PermissionRequestStatusPending, automationdomain.PermissionRequestStatusApproved)
			conditions = append(conditions, "status IN (?, ?)", `EXISTS (
    SELECT 1 FROM automation_scheduled_tasks AS task
    JOIN automation_task_runs AS run
      ON run.owner_user_id = automation_permission_requests.owner_user_id
     AND run.job_id = automation_permission_requests.job_id
     AND run.run_id = automation_permission_requests.run_id
    WHERE task.owner_user_id = automation_permission_requests.owner_user_id
      AND task.job_id = automation_permission_requests.job_id
      AND run.status = 'pending'
      AND (
        (
          automation_permission_requests.status = 'pending'
          AND task.pending_permission_request_id = automation_permission_requests.request_id
          AND run.blocked_request_id = automation_permission_requests.request_id
          AND run.block_state IN ('awaiting_approval', 'awaiting_reauth', 'awaiting_input')
        )
        OR (
          automation_permission_requests.status = 'approved'
          AND (
            run.blocked_request_id = automation_permission_requests.request_id
            OR ((run.blocked_request_id IS NULL OR run.blocked_request_id = '') AND task.pending_permission_request_id = automation_permission_requests.request_id)
          )
          AND run.block_state = 'ready_to_retry'
        )
      )
      AND (
        (
          automation_permission_requests.decision = 'allow_task'
          AND task.permission_policy_revision = automation_permission_requests.policy_revision + 1
          AND run.permission_policy_revision = task.permission_policy_revision
        )
        OR (
          (automation_permission_requests.decision IS NULL OR automation_permission_requests.decision <> 'allow_task')
          AND task.permission_policy_revision = automation_permission_requests.policy_revision
          AND run.permission_policy_revision = automation_permission_requests.policy_revision
        )
      )
)`)
		} else {
			args = append(args, value)
			conditions = append(conditions, "status = ?")
		}
	}
	if value := strings.TrimSpace(jobID); value != "" {
		args = append(args, value)
		conditions = append(conditions, "job_id = ?")
	}
	query := permissionRequestSelectSQL
	if len(conditions) > 0 {
		query += " WHERE " + strings.Join(conditions, " AND ")
	}
	query += " ORDER BY created_at DESC, request_id DESC"
	return query, args
}

// BindRunReadyToRetryRequest 修复旧数据只在 task 上保存 retry request 的投影。
func (r *Repository) BindRunReadyToRetryRequest(ctx context.Context, ownerUserID, jobID, runID, requestID string) (bool, error) {
	ownerUserID, jobID, runID, requestID = strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), strings.TrimSpace(runID), strings.TrimSpace(requestID)
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_task_runs
SET blocked_request_id = ?, updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND status = ? AND block_state = ? AND COALESCE(blocked_request_id, '') = ''
  AND EXISTS (SELECT 1 FROM automation_scheduled_tasks AS task WHERE task.owner_user_id = ? AND task.job_id = ? AND task.pending_permission_request_id = ?)`,
		requestID, ownerUserID, jobID, runID, automationdomain.RunStatusPending, automationdomain.RunBlockStateReadyToRetry,
		ownerUserID, jobID, requestID,
	)
	return count == 1, err
}

// GetPermissionRequest 读取 owner-scoped 审批请求。
func (r *Repository) GetPermissionRequest(ctx context.Context, ownerUserID, requestID string) (*automationdomain.AutomationPermissionRequest, error) {
	item, err := scanAutomationPermissionRequest(r.queryRow(ctx, r.db,
		permissionRequestSelectSQL+` WHERE request_id = ? AND owner_user_id = ?`,
		strings.TrimSpace(requestID), strings.TrimSpace(ownerUserID),
	))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, automationdomain.ErrPermissionRequestNotFound
	}
	return item, err
}

// HasApprovedRunPermission 判断同一 run 是否已有完全相同输入的一次授权。
func (r *Repository) HasApprovedRunPermission(ctx context.Context, ownerUserID, jobID, runID string, policyRevision int, inputFingerprint string) (bool, error) {
	var count int
	err := r.queryRow(ctx, r.db, `SELECT COUNT(1) FROM automation_permission_requests
WHERE owner_user_id = ? AND job_id = ? AND run_id = ? AND policy_revision = ? AND input_fingerprint = ? AND status = ? AND decision = ?`,
		strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID), strings.TrimSpace(runID),
		policyRevision, strings.TrimSpace(inputFingerprint),
		automationdomain.PermissionRequestStatusApproved, automationdomain.PermissionDecisionAllowOnce,
	).Scan(&count)
	return count > 0, err
}

// ResolvePermissionRequest 原子提交请求决策、任务策略和 run 后继状态。
func (r *Repository) ResolvePermissionRequest(ctx context.Context, input PermissionRequestDecisionStoreInput) (*automationdomain.AutomationPermissionRequest, error) {
	input.RequestID = strings.TrimSpace(input.RequestID)
	if err := storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		request, err := scanAutomationPermissionRequest(r.queryRow(ctx, tx, permissionRequestSelectSQL+` WHERE request_id = ? AND owner_user_id = ?`, input.RequestID, input.OwnerUserID))
		if errors.Is(err, sql.ErrNoRows) {
			return automationdomain.ErrPermissionRequestNotFound
		}
		if err != nil {
			return err
		}
		if request.Status != automationdomain.PermissionRequestStatusPending {
			return automationdomain.ErrPermissionRequestResolved
		}
		if request.PolicyRevision != input.ExpectedRevision {
			return automationdomain.ErrPermissionRequestStale
		}
		nextRevision := request.PolicyRevision
		pendingRequestID := ""
		if input.TaskState == automationdomain.TaskPermissionStateReadyToRetry {
			pendingRequestID = request.RequestID
		}
		taskArgs := []any{input.TaskState, nullString(pendingRequestID)}
		taskUpdate := `UPDATE automation_scheduled_tasks SET permission_state = ?, pending_permission_request_id = ?`
		if input.NextPolicy != nil {
			nextRevision = input.NextPolicy.Revision
			body, err := json.Marshal(input.NextPolicy)
			if err != nil {
				return err
			}
			taskArgs = append(taskArgs, string(body), nextRevision)
			taskUpdate += `, permission_policy_json = ?, permission_policy_revision = ?`
		}
		taskArgs = append(taskArgs, request.JobID, input.OwnerUserID, input.ExpectedRevision, request.RequestID)
		taskUpdate += `, updated_at = CURRENT_TIMESTAMP WHERE job_id = ? AND owner_user_id = ? AND permission_policy_revision = ? AND pending_permission_request_id = ? AND deletion_state = ''`
		taskCount, err := r.execAffected(ctx, tx, taskUpdate, taskArgs...)
		if err != nil {
			return err
		}
		if taskCount == 0 {
			return automationdomain.ErrPermissionRequestStale
		}
		requestStatus := automationdomain.PermissionRequestStatusApproved
		if input.Decision == automationdomain.PermissionDecisionDeny {
			requestStatus = automationdomain.PermissionRequestStatusDenied
		}
		requestCount, err := r.execAffected(ctx, tx, `UPDATE automation_permission_requests
SET status = ?, decision = ?, resolved_by_user_id = ?, resolved_at = ?, updated_at = CURRENT_TIMESTAMP
WHERE request_id = ? AND owner_user_id = ? AND status = ?`,
			requestStatus, input.Decision, input.ResolvedByUserID, input.ResolvedAt.UTC(),
			request.RequestID, input.OwnerUserID, automationdomain.PermissionRequestStatusPending,
		)
		if err != nil {
			return err
		}
		if requestCount == 0 {
			return automationdomain.ErrPermissionRequestResolved
		}
		if request.RunID != "" {
			if input.FinishRunAsDenied {
				count, err := r.execAffected(ctx, tx, `UPDATE automation_task_runs
SET status = ?, finished_at = ?, error_message = ?, delivery_status = ?,
    delivery_error = NULL, delivered_at = NULL, delivery_attempts = 0,
    delivery_attempt_id = NULL, delivery_attempt_started_at = NULL,
    delivery_next_attempt_at = NULL, delivery_dead_letter_at = NULL,
    block_state = '', blocked_request_id = NULL, updated_at = CURRENT_TIMESTAMP
WHERE run_id = ? AND owner_user_id = ? AND blocked_request_id = ? AND block_state <> ''`,
					automationdomain.RunStatusFailed, input.ResolvedAt.UTC(), nullString(input.DeniedMessage),
					automationdomain.DeliveryStatusNotAttempted, request.RunID, input.OwnerUserID, request.RequestID,
				)
				if err != nil {
					return err
				}
				if count == 0 {
					return automationdomain.ErrPermissionRequestStale
				}
				return r.projectPermissionTerminalRunSummaryTx(ctx, tx, input.OwnerUserID, request.JobID, request.RunID)
			}
			blockedRequestID := ""
			if input.RunBlockState == automationdomain.RunBlockStateReadyToRetry {
				blockedRequestID = request.RequestID
			}
			count, err := r.execAffected(ctx, tx, `UPDATE automation_task_runs
SET status = ?, permission_policy_revision = ?, block_state = ?, blocked_request_id = ?,
    error_message = NULL, finished_at = NULL, updated_at = CURRENT_TIMESTAMP
WHERE run_id = ? AND owner_user_id = ? AND blocked_request_id = ? AND block_state <> ''`,
				automationdomain.RunStatusPending, nextRevision, input.RunBlockState, nullString(blockedRequestID),
				request.RunID, input.OwnerUserID, request.RequestID,
			)
			if err != nil {
				return err
			}
			if count == 0 {
				return automationdomain.ErrPermissionRequestStale
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}
	return r.GetPermissionRequest(ctx, input.OwnerUserID, input.RequestID)
}

// PrepareRunResume 把已授权的 logical run 切到新的 execution attempt。
func (r *Repository) PrepareRunResume(ctx context.Context, input RunResumeInput) (bool, error) {
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_task_runs
SET status = ?, session_key = ?, round_id = ?, started_at = ?, finished_at = NULL,
    attempts = attempts + 1, error_message = NULL, block_state = '', blocked_request_id = NULL,
    permission_policy_revision = ?, updated_at = CURRENT_TIMESTAMP
WHERE run_id = ? AND owner_user_id = ? AND status = ? AND block_state = ? AND blocked_request_id = ?
  AND EXISTS (
    SELECT 1 FROM automation_scheduled_tasks AS task
    WHERE task.job_id = automation_task_runs.job_id AND task.owner_user_id = automation_task_runs.owner_user_id AND task.deletion_state = ''
  )`,
		automationdomain.RunStatusRunning, nullString(input.SessionKey), nullString(input.RoundID),
		input.StartedAt.UTC(), input.PermissionPolicyRevision, strings.TrimSpace(input.RunID),
		strings.TrimSpace(input.OwnerUserID), automationdomain.RunStatusPending,
		automationdomain.RunBlockStateReadyToRetry, strings.TrimSpace(input.RequestID),
	)
	return count > 0, err
}

// RestorePreparedRunReadyToRetry 补偿已 claim 但尚未成功派发的恢复 attempt。
func (r *Repository) RestorePreparedRunReadyToRetry(ctx context.Context, input RunResumeInput, errorMessage *string) error {
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_task_runs
SET status = ?, finished_at = NULL, error_message = ?, block_state = ?, blocked_request_id = ?, updated_at = CURRENT_TIMESTAMP
WHERE run_id = ? AND owner_user_id = ? AND status = ? AND permission_policy_revision = ?
  AND block_state = '' AND COALESCE(blocked_request_id, '') = '' AND COALESCE(round_id, '') = ?`,
		automationdomain.RunStatusPending, nullableString(errorMessage), automationdomain.RunBlockStateReadyToRetry,
		nullString(input.RequestID), strings.TrimSpace(input.RunID), strings.TrimSpace(input.OwnerUserID),
		automationdomain.RunStatusRunning, input.PermissionPolicyRevision, strings.TrimSpace(input.RoundID),
	)
	if err != nil {
		return err
	}
	if count != 1 {
		return automationdomain.ErrPermissionRequestStale
	}
	return nil
}

// MarkRunEffectStarted 记录 run 已执行过非只读能力，后续不能静默重放。
func (r *Repository) MarkRunEffectStarted(ctx context.Context, ownerUserID, runID string) error {
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_task_runs
SET effect_started = ?, updated_at = CURRENT_TIMESTAMP
WHERE run_id = ? AND owner_user_id = ? AND block_state = '' AND status IN (?, ?)
  AND EXISTS (
    SELECT 1 FROM automation_scheduled_tasks AS task
    WHERE task.job_id = automation_task_runs.job_id AND task.owner_user_id = automation_task_runs.owner_user_id AND task.deletion_state = ''
  )`,
		true, strings.TrimSpace(runID), strings.TrimSpace(ownerUserID),
		automationdomain.RunStatusPending, automationdomain.RunStatusRunning,
	)
	if err != nil {
		return err
	}
	if count == 0 {
		return automationdomain.ErrPermissionRequestStale
	}
	return nil
}

func scanAutomationPermissionRequestValue(scanner storage.RowScanner) (automationdomain.AutomationPermissionRequest, error) {
	item, err := scanAutomationPermissionRequest(scanner)
	if err != nil {
		return automationdomain.AutomationPermissionRequest{}, err
	}
	return *item, nil
}

func scanAutomationPermissionRequest(scanner storage.RowScanner) (*automationdomain.AutomationPermissionRequest, error) {
	var (
		item                                                                        automationdomain.AutomationPermissionRequest
		capabilityJSON, inputSummaryJSON                                            string
		runID, decision, title, description, reason, sessionKey, deliverySessionKey sql.NullString
		roundID, toolUseID, resolvedByUserID                                        sql.NullString
		resolvedAt                                                                  sql.NullTime
	)
	if err := scanner.Scan(
		&item.RequestID, &item.OwnerUserID, &item.JobID, &runID,
		&item.PolicyRevision, &item.Kind, &item.Status, &decision,
		&capabilityJSON, &inputSummaryJSON, &title, &description, &reason,
		&sessionKey, &deliverySessionKey, &roundID, &toolUseID,
		&item.ResumeSafe, &resolvedByUserID, &item.CreatedAt, &item.UpdatedAt, &resolvedAt,
	); err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(capabilityJSON), &item.Capability); err != nil {
		return nil, err
	}
	if strings.TrimSpace(inputSummaryJSON) != "" {
		if err := json.Unmarshal([]byte(inputSummaryJSON), &item.InputSummary); err != nil {
			return nil, err
		}
	}
	item.RunID = nullStringValue(runID)
	item.Decision = nullStringValue(decision)
	item.Title = nullStringValue(title)
	item.Description = nullStringValue(description)
	item.Reason = nullStringValue(reason)
	item.SessionKey = nullStringValue(sessionKey)
	item.DeliverySessionKey = nullStringValue(deliverySessionKey)
	item.RoundID = nullStringValue(roundID)
	item.ToolUseID = nullStringValue(toolUseID)
	item.ResolvedByUserID = nullStringValue(resolvedByUserID)
	item.ResolvedAt = nullTimePointer(resolvedAt)
	return &item, nil
}
