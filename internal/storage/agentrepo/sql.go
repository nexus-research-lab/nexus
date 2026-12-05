// INPUT: owner scope、Agent 仓储记录、可选期望 runtime 版本与 SQL 方言。
// OUTPUT: owner 隔离 CRUD、runtime_version CAS，以及含 Channel version/account/pairing 的原子删除。
// POS: Agent 持久化的跨方言事务边界；级联顺序在提交前保持可核验。
package agentrepo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// ErrRuntimeVersionConflict 表示 Agent runtime 已被其他写入更新。
var ErrRuntimeVersionConflict = errors.New("agent runtime version conflict")

// SQLRepository 提供 Agent 仓储的跨方言 SQL 实现。
type SQLRepository struct {
	db      *sql.DB
	dialect storage.SQLDialect
}

// NewSQLRepository 创建 Agent 仓储。
func NewSQLRepository(driver string, db *sql.DB) *SQLRepository {
	return &SQLRepository{db: db, dialect: storage.NewSQLDialect(driver)}
}

func (r *SQLRepository) exec(ctx context.Context, target storage.Executor, query string, args ...any) error {
	_, err := storage.Exec(ctx, target, r.dialect, query, args...)
	return err
}

func (r *SQLRepository) execAffected(ctx context.Context, target storage.Executor, query string, args ...any) (int64, error) {
	return storage.ExecAffected(ctx, target, r.dialect, query, args...)
}

// ListActiveAgents 返回主智能体优先、其余按新建优先排列的活跃 Agent。
func (r *SQLRepository) ListActiveAgents(ctx context.Context, ownerUserID string) ([]protocol.Agent, error) {
	query := r.agentSelect() + ` WHERE a.status = 'active'`
	args := []any{}
	if ownerUserID != "" {
		query += ` AND a.owner_user_id = ?`
		args = append(args, ownerUserID)
	}
	// SQLite 创建时间精确到秒；同秒批量创建成为真实需求时再引入持久化序号。
	query += ` ORDER BY a.is_main DESC, a.created_at DESC`
	return storage.QueryAll(ctx, r.db, r.dialect, query, ScanAgent, args...)
}

// ListAgentsByIDs 批量返回指定 ID 列表的活跃 Agent。
func (r *SQLRepository) ListAgentsByIDs(ctx context.Context, ownerUserID string, agentIDs []string) ([]protocol.Agent, error) {
	if len(agentIDs) == 0 {
		return nil, nil
	}
	query := r.agentSelect() + fmt.Sprintf(` WHERE a.status = 'active' AND a.id IN (%s)`, storage.Placeholders(len(agentIDs)))
	args := make([]any, 0, len(agentIDs)+1)
	for _, id := range agentIDs {
		args = append(args, id)
	}
	if ownerUserID != "" {
		query += ` AND a.owner_user_id = ?`
		args = append(args, ownerUserID)
	}
	return storage.QueryAll(ctx, r.db, r.dialect, query, ScanAgent, args...)
}

// GetAgent 返回指定 Agent。
func (r *SQLRepository) GetAgent(ctx context.Context, agentID string, ownerUserID string) (*protocol.Agent, error) {
	query := r.agentSelect() + ` WHERE a.id = ?`
	args := []any{agentID}
	if ownerUserID != "" {
		query += ` AND a.owner_user_id = ?`
		args = append(args, ownerUserID)
	}
	return storage.QueryOne(ctx, r.db, r.dialect, query, ScanAgent, args...)
}

// GetMainAgent 返回指定用户的主智能体。
func (r *SQLRepository) GetMainAgent(ctx context.Context, ownerUserID string) (*protocol.Agent, error) {
	if ownerUserID == "" {
		return nil, nil
	}
	query := r.agentSelect() + ` WHERE a.owner_user_id = ? AND a.status = 'active' AND a.is_main = ` + r.dialect.TrueValue() + ` LIMIT 1`
	return storage.QueryOne(ctx, r.db, r.dialect, query, ScanAgent, ownerUserID)
}

// CreateAgent 创建 Agent、Profile 与 Runtime。
func (r *SQLRepository) CreateAgent(ctx context.Context, record CreateRecord) (*protocol.Agent, error) {
	if err := storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		return r.insertAgent(ctx, tx, record)
	}); err != nil {
		return nil, err
	}
	return r.GetAgent(ctx, record.AgentID, record.OwnerUserID)
}

func (r *SQLRepository) insertAgent(ctx context.Context, tx *sql.Tx, record CreateRecord) error {
	jp := r.dialect.JSONPlaceholder()
	if err := r.exec(ctx, tx, fmt.Sprintf(`
INSERT INTO agents (
    id, owner_user_id, slug, name, description, definition, status, workspace_path, is_main, avatar, vibe_tags, business_tags
) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, %s, %s)`, jp, jp),
		record.AgentID, record.OwnerUserID, record.Slug, record.Name, record.Description,
		record.Status, record.WorkspacePath, record.IsMain, storage.NullString(record.Avatar),
		record.VibeTagsJSON, record.BusinessTagsJSON,
	); err != nil {
		return err
	}
	if err := r.exec(ctx, tx, `
INSERT INTO profiles (id, agent_id, display_name, avatar_url, headline, profile_markdown)
VALUES (?, ?, ?, NULL, ?, ?)`,
		record.ProfileID, record.AgentID, record.DisplayName, record.Headline, record.ProfileMarkdown,
	); err != nil {
		return err
	}
	return r.exec(ctx, tx, `
INSERT INTO runtimes (
    id, agent_id, provider, model, permission_mode, allowed_tools_json, disallowed_tools_json,
    mcp_servers_json, connector_ids_json, skill_ids_json, disabled_skill_ids_json,
    max_turns, max_thinking_tokens, setting_sources_json, runtime_version
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		record.RuntimeID, record.AgentID, storage.NullString(record.Provider), storage.NullString(record.Model),
		storage.NullString(record.PermissionMode), record.AllowedToolsJSON, record.DisallowedToolsJSON,
		record.MCPServersJSON, record.ConnectorIDsJSON, record.SkillIDsJSON, record.DisabledSkillIDsJSON,
		record.MaxTurns, record.MaxThinkingTokens, record.SettingSourcesJSON, record.RuntimeVersion,
	)
}

// UpdateAgent 更新 Agent 配置。
func (r *SQLRepository) UpdateAgent(ctx context.Context, record UpdateRecord) (*protocol.Agent, error) {
	updated, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (bool, error) {
		jp := r.dialect.JSONPlaceholder()
		affected, err := r.execAffected(ctx, tx, fmt.Sprintf(`
UPDATE agents
SET name = ?, workspace_path = ?, avatar = ?, description = ?, vibe_tags = %s, business_tags = %s, updated_at = %s
WHERE id = ? AND owner_user_id = ?`, jp, jp, r.dialect.CurrentTimestamp()),
			record.Name, record.WorkspacePath, storage.NullString(record.Avatar), record.Description,
			record.VibeTagsJSON, record.BusinessTagsJSON, record.AgentID, record.OwnerUserID,
		)
		if err != nil || affected == 0 {
			return false, err
		}
		if err = r.exec(ctx, tx, `UPDATE profiles SET display_name = ?, updated_at = `+r.dialect.CurrentTimestamp()+` WHERE agent_id = ?`,
			record.Name, record.AgentID); err != nil {
			return false, err
		}
		runtimeQuery := `
UPDATE runtimes
SET provider = ?, model = ?, permission_mode = ?, allowed_tools_json = ?, disallowed_tools_json = ?,
    mcp_servers_json = ?, connector_ids_json = ?, skill_ids_json = ?, disabled_skill_ids_json = ?,
    max_turns = ?, max_thinking_tokens = ?, setting_sources_json = ?,
    runtime_version = runtime_version + 1, updated_at = ` + r.dialect.CurrentTimestamp() + `
WHERE agent_id = ?`
		runtimeArgs := []any{
			storage.NullString(record.Provider), storage.NullString(record.Model), storage.NullString(record.PermissionMode),
			record.AllowedToolsJSON, record.DisallowedToolsJSON, record.MCPServersJSON, record.ConnectorIDsJSON,
			record.SkillIDsJSON, record.DisabledSkillIDsJSON, record.MaxTurns, record.MaxThinkingTokens,
			record.SettingSourcesJSON, record.AgentID,
		}
		if record.ExpectedRuntimeVersion != nil {
			runtimeQuery += ` AND runtime_version = ?`
			runtimeArgs = append(runtimeArgs, *record.ExpectedRuntimeVersion)
		}
		affected, err = r.execAffected(ctx, tx, runtimeQuery, runtimeArgs...)
		if err != nil {
			return false, err
		}
		if affected == 0 {
			if record.ExpectedRuntimeVersion != nil {
				return false, ErrRuntimeVersionConflict
			}
			return false, sql.ErrNoRows
		}
		return true, nil
	})
	if err != nil || !updated {
		return nil, err
	}
	return r.GetAgent(ctx, record.AgentID, record.OwnerUserID)
}

// UpdateAgentSkillSelection 只更新技能绑定列，避免覆盖并发保存的其它 Agent 配置。
func (r *SQLRepository) UpdateAgentSkillSelection(ctx context.Context, agentID string, ownerUserID string, skillIDsJSON string, disabledSkillIDsJSON string) (*protocol.Agent, error) {
	query := `
UPDATE runtimes
SET skill_ids_json = ?, disabled_skill_ids_json = ?, runtime_version = runtime_version + 1, updated_at = ` + r.dialect.CurrentTimestamp() + `
WHERE agent_id = ?`
	args := []any{skillIDsJSON, disabledSkillIDsJSON, agentID}
	if strings.TrimSpace(ownerUserID) != "" {
		query += ` AND agent_id IN (SELECT id FROM agents WHERE owner_user_id = ?)`
		args = append(args, ownerUserID)
	}
	affected, err := r.execAffected(ctx, r.db, query, args...)
	if err != nil || affected == 0 {
		return nil, err
	}
	return r.GetAgent(ctx, agentID, ownerUserID)
}

// UpdateAgentSkillIDsAtVersion 仅在 runtime_version 匹配时更新全局 Skill 绑定列。
func (r *SQLRepository) UpdateAgentSkillIDsAtVersion(ctx context.Context, agentID string, ownerUserID string, skillIDsJSON string, expectedRuntimeVersion int64) (*protocol.Agent, error) {
	return r.updateAgentSkillColumnAtVersion(ctx, agentID, ownerUserID, "skill_ids_json", skillIDsJSON, expectedRuntimeVersion)
}

// UpdateAgentDisabledSkillIDsAtVersion 仅在版本匹配时更新 workspace Skill 停用列。
func (r *SQLRepository) UpdateAgentDisabledSkillIDsAtVersion(ctx context.Context, agentID string, ownerUserID string, disabledSkillIDsJSON string, expectedRuntimeVersion int64) (*protocol.Agent, error) {
	return r.updateAgentSkillColumnAtVersion(ctx, agentID, ownerUserID, "disabled_skill_ids_json", disabledSkillIDsJSON, expectedRuntimeVersion)
}

func (r *SQLRepository) updateAgentSkillColumnAtVersion(ctx context.Context, agentID string, ownerUserID string, column string, valueJSON string, expectedRuntimeVersion int64) (*protocol.Agent, error) {
	query := fmt.Sprintf(`UPDATE runtimes SET %s = ?, runtime_version = runtime_version + 1, updated_at = %s WHERE agent_id = ?`,
		column, r.dialect.CurrentTimestamp())
	args := []any{valueJSON, agentID}
	if strings.TrimSpace(ownerUserID) != "" {
		query += ` AND agent_id IN (SELECT id FROM agents WHERE owner_user_id = ?)`
		args = append(args, ownerUserID)
	}
	query += ` AND runtime_version = ?`
	args = append(args, expectedRuntimeVersion)
	affected, err := r.execAffected(ctx, r.db, query, args...)
	if err != nil {
		return nil, err
	}
	if affected == 0 {
		return nil, ErrRuntimeVersionConflict
	}
	return r.GetAgent(ctx, agentID, ownerUserID)
}

// DeleteAgent 删除 Agent 及其数据库依赖记录。
func (r *SQLRepository) DeleteAgent(ctx context.Context, agentID string, ownerUserID string) error {
	return r.deleteAgent(ctx, agentID, ownerUserID, nil)
}

// DeleteAgentAtVersion 仅在 runtime_version 仍等于计划版本时删除 Agent。
func (r *SQLRepository) DeleteAgentAtVersion(ctx context.Context, agentID string, ownerUserID string, expectedRuntimeVersion int64) error {
	return r.deleteAgent(ctx, agentID, ownerUserID, &expectedRuntimeVersion)
}

func (r *SQLRepository) deleteAgent(ctx context.Context, agentID string, ownerUserID string, expectedRuntimeVersion *int64) error {
	return storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		if expectedRuntimeVersion != nil {
			query := `UPDATE runtimes SET runtime_version = runtime_version WHERE agent_id = ? AND runtime_version = ?`
			args := []any{agentID, *expectedRuntimeVersion}
			if ownerUserID != "" {
				query += ` AND agent_id IN (SELECT id FROM agents WHERE owner_user_id = ?)`
				args = append(args, ownerUserID)
			}
			affected, err := r.execAffected(ctx, tx, query, args...)
			if err != nil {
				return err
			}
			if affected != 1 {
				return ErrRuntimeVersionConflict
			}
		}
		if err := r.advanceChannelControlVersionForAgentDeletion(ctx, tx, ownerUserID); err != nil {
			return err
		}
		if err := r.markAgentCreationRequestsDeleted(ctx, tx, ownerUserID, agentID); err != nil {
			return err
		}
		if err := r.deleteAgentDependents(ctx, tx, agentID, ownerUserID); err != nil {
			return err
		}
		query := `DELETE FROM agents WHERE id = ?`
		args := []any{agentID}
		if ownerUserID != "" {
			query += ` AND owner_user_id = ?`
			args = append(args, ownerUserID)
		}
		affected, err := r.execAffected(ctx, tx, query, args...)
		if err != nil {
			return err
		}
		if affected != 1 {
			return sql.ErrNoRows
		}
		return nil
	})
}

func (r *SQLRepository) agentSelect() string {
	return fmt.Sprintf(`
SELECT
    a.id, a.name, a.owner_user_id, a.workspace_path, a.status, a.is_main,
    COALESCE(a.avatar, ''), COALESCE(a.description, ''),
    COALESCE(%s, '[]'), COALESCE(%s, '[]'),
    COALESCE(p.display_name, ''), COALESCE(p.headline, ''), COALESCE(p.profile_markdown, ''),
    a.created_at,
    COALESCE(rt.provider, ''), COALESCE(rt.model, ''), COALESCE(rt.permission_mode, ''),
    COALESCE(rt.allowed_tools_json, '[]'), COALESCE(rt.disallowed_tools_json, '[]'),
    COALESCE(rt.mcp_servers_json, '{}'), COALESCE(rt.connector_ids_json, '[]'),
    COALESCE(rt.skill_ids_json, '[]'), COALESCE(rt.disabled_skill_ids_json, '[]'),
    rt.max_turns, rt.max_thinking_tokens,
    COALESCE(rt.setting_sources_json, '[]'), COALESCE(rt.runtime_version, 0)
FROM agents a
LEFT JOIN profiles p ON p.agent_id = a.id
LEFT JOIN runtimes rt ON rt.agent_id = a.id`,
		r.dialect.JSONText("a.vibe_tags"),
		r.dialect.JSONText("a.business_tags"),
	)
}

func (r *SQLRepository) advanceChannelControlVersionForAgentDeletion(ctx context.Context, tx *sql.Tx, ownerUserID string) error {
	if ownerUserID == "" {
		return nil
	}
	if err := r.exec(ctx, tx, `
INSERT INTO channel_control_versions (owner_user_id, version, updated_at)
VALUES (?, 1, `+r.dialect.CurrentTimestamp()+`)
ON CONFLICT (owner_user_id) DO NOTHING`, ownerUserID); err != nil {
		return err
	}
	return r.exec(ctx, tx, `UPDATE channel_control_versions SET version = version + 1, updated_at = `+r.dialect.CurrentTimestamp()+` WHERE owner_user_id = ?`, ownerUserID)
}

func (r *SQLRepository) deleteAgentDependents(ctx context.Context, tx *sql.Tx, agentID string, ownerUserID string) error {
	statements := []struct {
		query string
		args  []any
	}{
		// Pairing sessions 和 delivery grants 没有外键级联；删除前必须先吊销 return grant。
		{`UPDATE im_deliveries SET return_revoked = 1
WHERE owner_user_id = ?
  AND pairing_id IN (
      SELECT pairing_id FROM im_pairings
      WHERE owner_user_id = ?
        AND (agent_id = ? OR channel_type IN (SELECT channel_type FROM im_channel_configs WHERE owner_user_id = ? AND agent_id = ?))
  )`, []any{ownerUserID, ownerUserID, agentID, ownerUserID, agentID}},
		{`UPDATE im_deliveries SET return_revoked = 1
WHERE owner_user_id = ?
  AND target_session_key IN (
      SELECT ps.session_key FROM im_pairing_sessions ps
      WHERE ps.owner_user_id = ?
        AND (
            ps.pairing_id IN (SELECT pairing_id FROM im_pairings WHERE owner_user_id = ? AND agent_id = ?)
            OR ps.channel_type IN (SELECT channel_type FROM im_channel_configs WHERE owner_user_id = ? AND agent_id = ?)
        )
  )`, []any{ownerUserID, ownerUserID, ownerUserID, agentID, ownerUserID, agentID}},
		{`DELETE FROM im_pairing_sessions
WHERE owner_user_id = ?
  AND (
      pairing_id IN (SELECT pairing_id FROM im_pairings WHERE owner_user_id = ? AND agent_id = ?)
      OR channel_type IN (SELECT channel_type FROM im_channel_configs WHERE owner_user_id = ? AND agent_id = ?)
  )`, []any{ownerUserID, ownerUserID, agentID, ownerUserID, agentID}},
		{`DELETE FROM automation_task_events WHERE agent_id = ? OR job_id IN (SELECT job_id FROM automation_scheduled_tasks WHERE agent_id = ?)`, []any{agentID, agentID}},
		{`UPDATE automation_task_events SET actor_agent_id = NULL WHERE actor_agent_id = ?`, []any{agentID}},
		{`DELETE FROM automation_task_runs WHERE job_id IN (SELECT job_id FROM automation_scheduled_tasks WHERE agent_id = ?)`, []any{agentID}},
		{`UPDATE automation_scheduled_tasks SET source_creator_agent_id = NULL WHERE source_creator_agent_id = ?`, []any{agentID}},
		{`DELETE FROM automation_scheduled_tasks WHERE agent_id = ?`, []any{agentID}},
		{`DELETE FROM automation_delivery_routes WHERE agent_id = ?`, []any{agentID}},
		{`DELETE FROM im_ingress_messages WHERE agent_id = ?`, []any{agentID}},
		{`DELETE FROM im_pairings
WHERE owner_user_id = ?
  AND (agent_id = ? OR channel_type IN (SELECT channel_type FROM im_channel_configs WHERE owner_user_id = ? AND agent_id = ?))`, []any{ownerUserID, agentID, ownerUserID, agentID}},
		{`DELETE FROM im_channel_accounts
WHERE owner_user_id = ?
  AND EXISTS (
      SELECT 1 FROM im_channel_configs
      WHERE im_channel_configs.owner_user_id = im_channel_accounts.owner_user_id
        AND im_channel_configs.channel_type = im_channel_accounts.channel_type
        AND im_channel_configs.agent_id = ?
  )`, []any{ownerUserID, agentID}},
		{`DELETE FROM im_channel_configs WHERE agent_id = ? AND owner_user_id = ?`, []any{agentID, ownerUserID}},
		{`DELETE FROM contacts WHERE owner_agent_id = ? OR contact_agent_id = ?`, []any{agentID, agentID}},
		{`UPDATE rooms
SET host_agent_id = CASE WHEN host_agent_id = ? THEN NULL ELSE host_agent_id END,
    host_auto_reply_enabled = CASE WHEN host_agent_id = ? THEN ` + r.dialect.FalseValue() + ` ELSE host_auto_reply_enabled END,
    configuration_version = configuration_version + 1,
    authority_epoch = authority_epoch + 1,
    updated_at = ` + r.dialect.CurrentTimestamp() + `
WHERE host_agent_id = ? OR id IN (SELECT room_id FROM members WHERE member_type = 'agent' AND member_agent_id = ?)`, []any{agentID, agentID, agentID, agentID}},
		{`DELETE FROM members WHERE member_type = 'agent' AND member_agent_id = ?`, []any{agentID}},
		{`DELETE FROM rounds WHERE session_id IN (SELECT id FROM sessions WHERE agent_id = ?)`, []any{agentID}},
		{`UPDATE messages SET session_id = NULL WHERE session_id IN (SELECT id FROM sessions WHERE agent_id = ?)`, []any{agentID}},
		{`UPDATE messages SET sender_agent_id = NULL WHERE sender_agent_id = ?`, []any{agentID}},
		{`DELETE FROM sessions WHERE agent_id = ?`, []any{agentID}},
		{`DELETE FROM profiles WHERE agent_id = ?`, []any{agentID}},
		{`DELETE FROM runtimes WHERE agent_id = ?`, []any{agentID}},
	}
	for _, stmt := range statements {
		if err := r.exec(ctx, tx, stmt.query, stmt.args...); err != nil {
			return err
		}
	}
	return nil
}
