// INPUT: owner-scoped Automation 任务查询、创建 request identity、配置版本写入与领域目标字段。
// OUTPUT: 完整 ScheduledTask 快照、幂等创建回执、带 CAS 的配置持久化及不覆盖其他配置的单列停用结果。
// POS: Automation task repository；SELECT/UPDATE 字段顺序与 scan.go 及 migration 同构。
package automation

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	automationdomain "github.com/nexus-research-lab/nexus/internal/automation/types"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// legacyWakeModeColumnValue 填充 wake_mode NOT NULL/CHECK 遗留列；主会话任务一律立即唤醒，列值不再被读取。
const legacyWakeModeColumnValue = "now"

const scheduledTaskSelectSQL = `SELECT
    job_id, owner_user_id, name, agent_id, schedule_kind, run_at, interval_seconds,
    cron_expression, timezone, instruction, execution_kind, permission_mode,
    session_target_kind, bound_session_key, named_session_key, wake_mode,
    delivery_mode, delivery_channel, delivery_to, delivery_account_id,
    delivery_thread_id, delivery_session_key, delivery_agent_id,
    session_binding_state, invalidated_session_keys_json, source_kind,
    source_creator_agent_id, source_context_type, source_context_id,
    source_context_label, source_session_key, source_session_label,
    delivery_grant_json, overlap_policy, expires_at, enabled, next_run_at,
    running_run_id, running_started_at, last_run_at, last_run_status,
    failure_streak, last_error, last_delivery_status, configuration_version,
    deletion_state, deletion_token, deletion_claimed_at, permission_policy_json,
    permission_policy_revision, permission_state, pending_permission_request_id
FROM automation_scheduled_tasks`

// ListScheduledTasks 列出定时任务。ownerUserID 为空时表示全局作用域。
func (r *Repository) ListScheduledTasks(ctx context.Context, ownerUserID string, agentID string) ([]automationdomain.ScheduledTask, error) {
	query := scheduledTaskSelectSQL
	args := []any{}
	conditions := make([]string, 0, 2)
	if owner := strings.TrimSpace(ownerUserID); owner != "" {
		args = append(args, owner)
		conditions = append(conditions, "owner_user_id = ?")
	}
	if agent := strings.TrimSpace(agentID); agent != "" {
		args = append(args, agent)
		conditions = append(conditions, "agent_id = ?")
	}
	if len(conditions) > 0 {
		query += " WHERE " + strings.Join(conditions, " AND ")
	}
	query += " ORDER BY created_at DESC, job_id DESC"
	return storage.QueryAll(ctx, r.db, r.dialect, query, scanScheduledTask, args...)
}

// CountEnabledScheduledTasks 统计启用中的定时任务数量。ownerUserID 为空时表示全局作用域。
func (r *Repository) CountEnabledScheduledTasks(ctx context.Context, ownerUserID string, agentID string) (int, error) {
	query := "SELECT COUNT(1) FROM automation_scheduled_tasks WHERE enabled = ?"
	args := []any{true}
	if owner := strings.TrimSpace(ownerUserID); owner != "" {
		args = append(args, owner)
		query += " AND owner_user_id = ?"
	}
	if agent := strings.TrimSpace(agentID); agent != "" {
		args = append(args, agent)
		query += " AND agent_id = ?"
	}
	var count int
	err := r.queryRow(ctx, r.db, query, args...).Scan(&count)
	return count, err
}

// GetScheduledTask 读取单个任务。ownerUserID 为空时表示全局作用域。
func (r *Repository) GetScheduledTask(ctx context.Context, ownerUserID string, jobID string) (*automationdomain.ScheduledTask, error) {
	query := scheduledTaskSelectSQL + " WHERE job_id = ?"
	args := []any{strings.TrimSpace(jobID)}
	if owner := strings.TrimSpace(ownerUserID); owner != "" {
		args = append(args, owner)
		query += " AND owner_user_id = ?"
	}
	return storage.QueryOne(ctx, r.db, r.dialect, query, scanScheduledTask, args...)
}

// UpsertScheduledTask 创建或更新任务。
func (r *Repository) UpsertScheduledTask(ctx context.Context, job automationdomain.ScheduledTask) (*automationdomain.ScheduledTask, error) {
	args, err := scheduledTaskUpsertArgs(job)
	if err != nil {
		return nil, err
	}
	count, err := r.execAffectedWithRetry(ctx, r.upsertScheduledTaskQuery, args...)
	if err != nil {
		return nil, err
	}
	current, err := r.GetScheduledTask(ctx, "", job.JobID)
	if err != nil {
		return nil, err
	}
	if count == 0 && current != nil && strings.TrimSpace(current.DeletionState) != "" {
		return nil, automationdomain.ErrTaskDeleting
	}
	return current, nil
}

// CreateScheduledTaskIdempotent 以 owner/request_id 原子认领一次创建意图。
func (r *Repository) CreateScheduledTaskIdempotent(
	ctx context.Context,
	job automationdomain.ScheduledTask,
	requestID string,
	intentDigest string,
) (*automationdomain.ScheduledTask, bool, error) {
	type res struct {
		task    *automationdomain.ScheduledTask
		created bool
	}
	out, err := retrySQLite(ctx, r, func() (res, error) {
		task, created, err := r.createScheduledTaskIdempotentOnce(ctx, job, requestID, intentDigest)
		return res{task: task, created: created}, err
	})
	return out.task, out.created, err
}

func (r *Repository) createScheduledTaskIdempotentOnce(
	ctx context.Context,
	job automationdomain.ScheduledTask,
	requestID string,
	intentDigest string,
) (*automationdomain.ScheduledTask, bool, error) {
	requestID = strings.TrimSpace(requestID)
	intentDigest = strings.TrimSpace(intentDigest)
	if requestID == "" || intentDigest == "" {
		return nil, false, errors.New("request_id and intent_digest are required")
	}
	upsertArgs, err := scheduledTaskUpsertArgs(job)
	if err != nil {
		return nil, false, err
	}
	ownerUserID := strings.TrimSpace(job.OwnerUserID)
	agentID := strings.TrimSpace(job.AgentID)
	jobID := strings.TrimSpace(job.JobID)
	claimed := int64(0)
	if err := storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		var err error
		claimed, err = r.execAffected(ctx, tx, `
INSERT INTO automation_task_create_requests (owner_user_id, request_id, job_id, agent_id, intent_digest, created_at)
VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)
ON CONFLICT(owner_user_id, request_id) DO NOTHING`,
			ownerUserID, requestID, jobID, agentID, intentDigest,
		)
		if err != nil {
			return err
		}
		if claimed == 0 {
			var existingAgentID, existingDigest string
			if err = r.queryRow(ctx, tx, `SELECT job_id, agent_id, intent_digest FROM automation_task_create_requests WHERE owner_user_id = ? AND request_id = ?`,
				ownerUserID, requestID).Scan(&jobID, &existingAgentID, &existingDigest); err != nil {
				return err
			}
			if strings.TrimSpace(existingDigest) != intentDigest || strings.TrimSpace(existingAgentID) != agentID {
				return automationdomain.ErrCreateRequestConflict
			}
			return nil
		}
		_, err = tx.ExecContext(ctx, r.upsertScheduledTaskQuery, upsertArgs...)
		return err
	}); err != nil {
		return nil, false, err
	}
	created, err := r.GetScheduledTask(ctx, ownerUserID, jobID)
	if err != nil {
		return nil, false, err
	}
	if created == nil {
		return nil, false, automationdomain.ErrJobNotFound
	}
	return created, claimed == 1, nil
}

// GetScheduledTaskCreateReplay 检查 request_id 是否已经绑定到相同创建意图。
func (r *Repository) GetScheduledTaskCreateReplay(ctx context.Context, ownerUserID, requestID, agentID, intentDigest string) (*automationdomain.ScheduledTask, bool, error) {
	requestID = strings.TrimSpace(requestID)
	if requestID == "" {
		return nil, false, nil
	}
	var jobID, existingAgent, existingDigest string
	err := r.queryRow(ctx, r.db, `SELECT job_id, agent_id, intent_digest FROM automation_task_create_requests WHERE owner_user_id = ? AND request_id = ?`,
		strings.TrimSpace(ownerUserID), requestID).Scan(&jobID, &existingAgent, &existingDigest)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	if strings.TrimSpace(existingAgent) != strings.TrimSpace(agentID) || strings.TrimSpace(existingDigest) != strings.TrimSpace(intentDigest) {
		return nil, true, automationdomain.ErrCreateRequestConflict
	}
	task, err := r.GetScheduledTask(ctx, strings.TrimSpace(ownerUserID), strings.TrimSpace(jobID))
	if err != nil {
		return nil, true, err
	}
	if task == nil {
		return nil, true, automationdomain.ErrCreateRequestResultGone
	}
	return task, true, nil
}

// UpdateScheduledTaskAtVersion 仅在版本仍与读取快照一致时覆盖配置并推进版本。
func (r *Repository) UpdateScheduledTaskAtVersion(ctx context.Context, job automationdomain.ScheduledTask, expectedVersion int64) (*automationdomain.ScheduledTask, error) {
	return r.updateScheduledTaskAtVersion(ctx, job, expectedVersion, nil)
}

// UpdateScheduledTaskAtVersionAndRunningRun 把配置 revision 与当前运行身份放进同一条条件写入。
func (r *Repository) UpdateScheduledTaskAtVersionAndRunningRun(ctx context.Context, job automationdomain.ScheduledTask, expectedVersion int64, expectedRunningRunID string) (*automationdomain.ScheduledTask, error) {
	expectedRunningRunID = strings.TrimSpace(expectedRunningRunID)
	return r.updateScheduledTaskAtVersion(ctx, job, expectedVersion, &expectedRunningRunID)
}

// DisableScheduledTaskAtVersion 只在任务仍是调用方读取的启用版本时停用它。
func (r *Repository) DisableScheduledTaskAtVersion(ctx context.Context, ownerUserID, jobID string, expectedVersion int64) (bool, error) {
	if expectedVersion < 1 {
		return false, automationdomain.ErrConfigurationVersionConflict
	}
	ownerUserID = strings.TrimSpace(ownerUserID)
	jobID = strings.TrimSpace(jobID)
	updated, err := r.execAffectedWithRetry(ctx, `UPDATE automation_scheduled_tasks
SET enabled = ?, configuration_version = configuration_version + 1, updated_at = CURRENT_TIMESTAMP
WHERE job_id = ? AND owner_user_id = ? AND configuration_version = ? AND enabled = ? AND deletion_state = ''`,
		false, jobID, ownerUserID, expectedVersion, true)
	if err != nil {
		return false, err
	}
	if updated == 1 {
		return true, nil
	}
	current, err := r.GetScheduledTask(ctx, ownerUserID, jobID)
	if err != nil {
		return false, err
	}
	if current == nil {
		return false, automationdomain.ErrJobNotFound
	}
	if !current.Enabled {
		return false, nil
	}
	return false, automationdomain.ErrConfigurationVersionConflict
}

func (r *Repository) updateScheduledTaskAtVersion(ctx context.Context, job automationdomain.ScheduledTask, expectedVersion int64, expectedRunningRunID *string) (*automationdomain.ScheduledTask, error) {
	query, args, err := r.scheduledTaskVersionUpdateStatement(job, expectedVersion, expectedRunningRunID)
	if err != nil {
		return nil, err
	}
	updated, err := r.execAffectedWithRetry(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	if updated != 1 {
		return nil, automationdomain.ErrConfigurationVersionConflict
	}
	return r.GetScheduledTask(ctx, strings.TrimSpace(job.OwnerUserID), strings.TrimSpace(job.JobID))
}

var scheduledTaskUpdateColumns = []string{
	"owner_user_id", "name", "agent_id", "schedule_kind", "run_at", "interval_seconds",
	"cron_expression", "timezone", "instruction", "execution_kind", "permission_mode",
	"session_target_kind", "bound_session_key", "named_session_key", "wake_mode",
	"delivery_mode", "delivery_channel", "delivery_to", "delivery_account_id",
	"delivery_thread_id", "delivery_session_key", "delivery_agent_id",
	"session_binding_state", "invalidated_session_keys_json", "source_kind",
	"source_creator_agent_id", "source_context_type", "source_context_id",
	"source_context_label", "source_session_key", "source_session_label",
	"delivery_grant_json", "overlap_policy", "expires_at", "enabled",
	"permission_policy_json", "permission_policy_revision", "permission_state",
	"pending_permission_request_id",
}

func (r *Repository) scheduledTaskVersionUpdateStatement(job automationdomain.ScheduledTask, expectedVersion int64, expectedRunningRunID *string) (string, []any, error) {
	if expectedVersion < 1 {
		return "", nil, automationdomain.ErrConfigurationVersionConflict
	}
	assignments := make([]string, 0, len(scheduledTaskUpdateColumns)+2)
	for _, column := range scheduledTaskUpdateColumns {
		assignments = append(assignments, column+" = ?")
	}
	assignments = append(assignments, "configuration_version = configuration_version + 1", "updated_at = CURRENT_TIMESTAMP")
	args, err := scheduledTaskDefinitionArgs(job)
	if err != nil {
		return "", nil, err
	}
	args = append(args, strings.TrimSpace(job.JobID), strings.TrimSpace(job.OwnerUserID), expectedVersion)
	query := "UPDATE automation_scheduled_tasks SET " + strings.Join(assignments, ", ") +
		" WHERE job_id = ? AND owner_user_id = ? AND configuration_version = ? AND deletion_state = ''"
	if expectedRunningRunID != nil {
		args = append(args, strings.TrimSpace(*expectedRunningRunID))
		query += " AND COALESCE(running_run_id, '') = ?"
	}
	return r.dialect.Rebind(query), args, nil
}

// DeleteScheduledTask 删除任务。ownerUserID 为空时表示全局作用域。
func (r *Repository) DeleteScheduledTask(ctx context.Context, ownerUserID string, jobID string) error {
	query := "DELETE FROM automation_scheduled_tasks WHERE job_id = ?"
	args := []any{strings.TrimSpace(jobID)}
	if owner := strings.TrimSpace(ownerUserID); owner != "" {
		args = append(args, owner)
		query += " AND owner_user_id = ?"
	}
	_, err := r.execWithRetry(ctx, query, args...)
	return err
}

// DeleteScheduledTaskAtVersion 仅删除调用方实际检查过的版本。
func (r *Repository) DeleteScheduledTaskAtVersion(ctx context.Context, ownerUserID, jobID string, expectedVersion int64) error {
	if expectedVersion < 1 {
		return automationdomain.ErrConfigurationVersionConflict
	}
	deleted, err := r.execAffectedWithRetry(ctx,
		"DELETE FROM automation_scheduled_tasks WHERE job_id = ? AND owner_user_id = ? AND configuration_version = ?",
		strings.TrimSpace(jobID), strings.TrimSpace(ownerUserID), expectedVersion)
	if err != nil {
		return err
	}
	if deleted != 1 {
		return automationdomain.ErrConfigurationVersionConflict
	}
	return nil
}

func scheduledTaskUpsertArgs(job automationdomain.ScheduledTask) ([]any, error) {
	definitionArgs, err := scheduledTaskDefinitionArgs(job)
	if err != nil {
		return nil, err
	}
	return append([]any{strings.TrimSpace(job.JobID)}, definitionArgs...), nil
}

func scheduledTaskDefinitionArgs(job automationdomain.ScheduledTask) ([]any, error) {
	job = automationdomain.NormalizeScheduledTaskCompatibility(job)
	permissionPolicyJSON, err := json.Marshal(job.PermissionPolicy)
	if err != nil {
		return nil, err
	}
	invalidatedSessionKeysJSON, err := json.Marshal(job.InvalidatedSessionKeys)
	if err != nil {
		return nil, err
	}
	deliveryGrantJSON, err := json.Marshal(job.DeliveryGrant)
	if err != nil {
		return nil, err
	}
	return []any{
		strings.TrimSpace(job.OwnerUserID), job.Name, job.AgentID, job.Schedule.Kind,
		nullStringPointer(job.Schedule.RunAt), nullIntPointer(job.Schedule.IntervalSeconds),
		nullStringPointer(job.Schedule.CronExpression), job.Schedule.Timezone, job.Instruction,
		automationdomain.NormalizeExecutionKind(job.ExecutionKind),
		automationdomain.NormalizePermissionMode(job.PermissionMode),
		job.SessionTarget.Kind, nullString(job.SessionTarget.BoundSessionKey),
		nullString(job.SessionTarget.NamedSessionKey), legacyWakeModeColumnValue,
		job.Delivery.Mode, nullString(job.Delivery.Channel), nullString(job.Delivery.To),
		nullString(job.Delivery.AccountID), nullString(job.Delivery.ThreadID),
		nullString(job.Delivery.SessionKey), nullString(job.Delivery.AgentID),
		job.SessionBindingState, string(invalidatedSessionKeysJSON), job.Source.Kind,
		nullString(job.Source.CreatorAgentID), nullString(job.Source.ContextType),
		nullString(job.Source.ContextID), nullString(job.Source.ContextLabel),
		nullString(job.Source.SessionKey), nullString(job.Source.SessionLabel),
		string(deliveryGrantJSON), automationdomain.NormalizeOverlapPolicy(job.OverlapPolicy),
		nullableTime(job.ExpiresAt), job.Enabled, string(permissionPolicyJSON),
		job.PermissionPolicy.Revision, strings.TrimSpace(job.PermissionState),
		nullString(job.PendingPermissionRequestID),
	}, nil
}
