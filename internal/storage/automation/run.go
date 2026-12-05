// INPUT: task-owned run 身份、初始 attempt/request 身份、状态转换、投递快照与 exact permission retry request。
// OUTPUT: owner-scoped run ledger 查询和带条件领取、幂等重放、恢复、完成写入。
// POS: Automation run 持久状态机；首条 run 可与 task claim 同事务写入，只有 exact request 领取成功后才清理 retry 绑定。
package automation

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"time"

	automationdomain "github.com/nexus-research-lab/nexus/internal/automation/types"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

type RunPendingInput struct {
	RunID                    string
	JobID                    string
	OwnerUserID              string
	ScheduledFor             *time.Time
	TriggerKind              string
	SessionKey               string
	RoundID                  string
	DeliveryMode             string
	DeliveryTo               string
	DeliveryTarget           *automationdomain.DeliveryTarget
	DeliveryStatus           string
	Status                   string
	StartedAt                *time.Time
	FinishedAt               *time.Time
	Attempts                 int
	ErrorMessage             *string
	PermissionPolicyRevision int
	ClientRequestID          string
	IntentDigest             string
}

const scheduledTaskRunSelectColumns = `
    run_id, job_id, owner_user_id, client_request_id, status, trigger_kind,
    session_key, round_id, session_id, message_count, delivery_mode, delivery_to,
    delivery_target_json, delivery_status, delivery_error, delivered_at,
    delivery_attempts, delivery_next_attempt_at, delivery_dead_letter_at,
    scheduled_for, started_at, finished_at, attempts, error_message,
    result_summary, assistant_text, result_text, artifact_path,
    permission_policy_revision, block_state, blocked_request_id,
    effect_started, created_at, updated_at`

type RunFinishInput struct {
	RunID                 string
	Status                string
	FinishedAt            time.Time
	ErrorMessage          *string
	SessionID             *string
	MessageCount          int
	ResultSummary         *string
	AssistantText         *string
	ResultText            *string
	ArtifactPath          *string
	DeliveryTo            string
	DeliveryStatus        string
	DeliveryError         *string
	DeliveredAt           *time.Time
	DeliveryAttempted     bool
	DeliveryNextAttemptAt *time.Time
	DeliveryDeadLetterAt  *time.Time
}

// ListRunsByJob 列出任务运行历史。ownerUserID 为空时表示全局作用域。
func (r *Repository) ListRunsByJob(ctx context.Context, ownerUserID string, jobID string) ([]automationdomain.ScheduledTaskRun, error) {
	query := `SELECT` + scheduledTaskRunSelectColumns + ` FROM automation_task_runs WHERE job_id = ?`
	args := []any{strings.TrimSpace(jobID)}
	if owner := strings.TrimSpace(ownerUserID); owner != "" {
		args = append(args, owner)
		query += ` AND owner_user_id = ?`
	}
	query += ` ORDER BY created_at DESC, run_id DESC`
	return storage.QueryAll(ctx, r.db, r.dialect, query, scanScheduledTaskRun, args...)
}

// GetRun 读取一条任务运行历史。ownerUserID 为空时表示全局作用域。
func (r *Repository) GetRun(ctx context.Context, ownerUserID string, jobID string, runID string) (*automationdomain.ScheduledTaskRun, error) {
	query := `SELECT` + scheduledTaskRunSelectColumns + ` FROM automation_task_runs WHERE job_id = ? AND run_id = ?`
	args := []any{strings.TrimSpace(jobID), strings.TrimSpace(runID)}
	if owner := strings.TrimSpace(ownerUserID); owner != "" {
		args = append(args, owner)
		query += ` AND owner_user_id = ?`
	}
	item, err := scanScheduledTaskRun(r.queryRow(ctx, r.db, query, args...))
	if err != nil {
		return nil, err
	}
	return &item, nil
}

// GetRunByClientRequest 按人工命令身份读取 exact run；同一 request 被复用于
// 其他任务或意图时返回 typed conflict。未找到不是错误。
func (r *Repository) GetRunByClientRequest(ctx context.Context, ownerUserID, jobID, requestID, intentDigest string) (*automationdomain.ScheduledTaskRun, bool, error) {
	ownerUserID = strings.TrimSpace(ownerUserID)
	jobID = strings.TrimSpace(jobID)
	requestID = strings.TrimSpace(requestID)
	intentDigest = strings.TrimSpace(intentDigest)
	if requestID == "" {
		return nil, false, nil
	}
	var storedJobID, runID, storedIntentDigest string
	err := r.queryRow(ctx, r.db, `SELECT job_id, run_id, client_intent_digest FROM automation_task_runs WHERE owner_user_id = ? AND client_request_id = ?`, ownerUserID, requestID).
		Scan(&storedJobID, &runID, &storedIntentDigest)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, false, nil
		}
		return nil, false, err
	}
	if (jobID != "" && strings.TrimSpace(storedJobID) != jobID) || strings.TrimSpace(storedIntentDigest) != intentDigest {
		return nil, true, automationdomain.ErrRuntimeCommandConflict
	}
	run, err := r.GetRun(ctx, ownerUserID, strings.TrimSpace(storedJobID), strings.TrimSpace(runID))
	return run, true, err
}

// InsertRunPending 新建一条待执行 run。
func (r *Repository) InsertRunPending(ctx context.Context, input RunPendingInput) error {
	args, err := r.initialRunInsertArgs(input)
	if err != nil {
		return err
	}
	count, err := r.execAffectedWithRetry(ctx, r.insertRunPendingQuery, args...)
	if err != nil {
		return err
	}
	if count == 1 {
		return nil
	}
	task, err := r.GetScheduledTask(ctx, strings.TrimSpace(input.OwnerUserID), strings.TrimSpace(input.JobID))
	if err != nil {
		return err
	}
	if task == nil {
		return automationdomain.ErrJobNotFound
	}
	return automationdomain.ErrTaskDeleting
}

func (r *Repository) initialRunInsertArgs(input RunPendingInput) ([]any, error) {
	values, err := r.initialRunValueArgs(input)
	if err != nil {
		return nil, err
	}
	return append(values, strings.TrimSpace(input.JobID), strings.TrimSpace(input.OwnerUserID)), nil
}

func (r *Repository) initialRunValueArgs(input RunPendingInput) ([]any, error) {
	status := strings.TrimSpace(input.Status)
	if status == "" {
		status = automationdomain.RunStatusPending
	}
	deliveryTargetJSON, err := marshalRunDeliveryTarget(input.DeliveryTarget)
	if err != nil {
		return nil, err
	}
	return []any{
		strings.TrimSpace(input.RunID), strings.TrimSpace(input.JobID), strings.TrimSpace(input.OwnerUserID),
		status, strings.TrimSpace(input.TriggerKind),
		nullString(input.SessionKey), nullString(input.RoundID),
		nullString(input.DeliveryMode), nullString(input.DeliveryTo),
		nullString(deliveryTargetJSON), nullString(initialRunDeliveryStatus(input)),
		input.ScheduledFor, nullableTime(input.StartedAt), nullableTime(input.FinishedAt),
		input.Attempts, nullableString(input.ErrorMessage), input.PermissionPolicyRevision,
		nullString(input.ClientRequestID), nullString(input.IntentDigest),
	}, nil
}

func marshalRunDeliveryTarget(target *automationdomain.DeliveryTarget) (string, error) {
	if target == nil {
		return "", nil
	}
	encoded, err := json.Marshal(target.Normalized())
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

// MarkRunRunning 标记 run 开始执行。
func (r *Repository) MarkRunRunning(ctx context.Context, runID string, startedAt time.Time) error {
	count, err := r.execAffectedWithRetry(ctx, r.markRunRunningQuery, automationdomain.RunStatusRunning, startedAt.UTC(), runID)
	if err != nil {
		return err
	}
	if count != 1 {
		return automationdomain.ErrTaskDeleting
	}
	return nil
}

func runFinishArgs(input RunFinishInput) []any {
	return []any{
		strings.TrimSpace(input.Status), input.FinishedAt.UTC(),
		nullableString(input.ErrorMessage), nullableString(input.SessionID), input.MessageCount,
		nullableString(input.ResultSummary), nullableString(input.AssistantText),
		nullableString(input.ResultText), nullableString(input.ArtifactPath),
		nullString(input.DeliveryTo), nullString(finishedRunDeliveryStatus(input)),
		nullableString(input.DeliveryError), nullableTime(input.DeliveredAt),
		input.DeliveryAttempted, nullableTime(input.DeliveryNextAttemptAt),
		nullableTime(input.DeliveryDeadLetterAt), strings.TrimSpace(input.RunID),
	}
}

// MarkRunFinished 标记 run 结束状态。
func (r *Repository) MarkRunFinished(ctx context.Context, input RunFinishInput) error {
	_, err := r.execWithRetry(ctx, r.markRunFinishedQuery, runFinishArgs(input)...)
	return err
}

// MarkRunFinishedIfActive 仅在 run 仍处于未完成状态时写入结束结果。
func (r *Repository) MarkRunFinishedIfActive(ctx context.Context, input RunFinishInput) (bool, error) {
	args := append(runFinishArgs(input), automationdomain.RunStatusPending, automationdomain.RunStatusRunning)
	count, err := r.execAffectedWithRetry(ctx, `UPDATE automation_task_runs
SET status = ?, finished_at = ?, error_message = ?, session_id = ?, message_count = ?,
    result_summary = ?, assistant_text = ?, result_text = ?, artifact_path = ?,
    delivery_to = COALESCE(?, delivery_to), delivery_status = ?, delivery_error = ?,
    delivered_at = ?, delivery_attempts = delivery_attempts + CASE WHEN ? THEN 1 ELSE 0 END,
    delivery_next_attempt_at = ?, delivery_dead_letter_at = ?,
    block_state = '', blocked_request_id = NULL, updated_at = CURRENT_TIMESTAMP
WHERE run_id = ? AND status IN (?, ?)`, args...)
	return count > 0, err
}
