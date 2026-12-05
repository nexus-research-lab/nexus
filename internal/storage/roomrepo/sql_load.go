// INPUT: owner/Room/对话标识及 Room 仓储查询器。
// OUTPUT: 含配置版本、权限世代、成员完整 Agent 展示投影、对话和 session 的 Room 聚合。
// POS: Room 持久化状态的 owner 隔离加载与聚合装配层。
package roomrepo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

const (
	roomSelectSQL   = `SELECT id, owner_user_id, room_type, COALESCE(name, ''), description, COALESCE(avatar, ''), skill_names, COALESCE(host_agent_id, ''), host_auto_reply_enabled, private_messages_enabled, is_contact_channel, configuration_version, authority_epoch, created_at, updated_at FROM rooms`
	memberSelectSQL = `SELECT id, room_id, member_type, COALESCE(member_user_id, ''), COALESCE(member_agent_id, ''), participation_paused, joined_at FROM members`
)

func (r *SQLRepository) exec(ctx context.Context, target storage.Executor, query string, args ...any) error {
	_, err := storage.Exec(ctx, target, r.dialect, query, args...)
	return err
}

func (r *SQLRepository) execAffected(ctx context.Context, target storage.Executor, query string, args ...any) (int64, error) {
	return storage.ExecAffected(ctx, target, r.dialect, query, args...)
}

func (r *SQLRepository) queryRow(ctx context.Context, target storage.Queryer, query string, args ...any) *sql.Row {
	return target.QueryRowContext(ctx, r.dialect.Rebind(query), args...)
}

func (r *SQLRepository) loadRoom(ctx context.Context, querier storage.Queryer, ownerUserID string, roomID string) (*protocol.RoomRecord, error) {
	query := roomSelectSQL + ` WHERE id = ?`
	args := []any{roomID}
	if ownerUserID != "" {
		query += ` AND owner_user_id = ?`
		args = append(args, ownerUserID)
	}
	return storage.QueryOne(ctx, querier, r.dialect, query, ScanRoomRecord, args...)
}

// LookupConversationOwnerUserID 返回 conversation 所属用户，不加载完整 Room 聚合。
func (r *SQLRepository) LookupConversationOwnerUserID(ctx context.Context, conversationID string) (string, error) {
	var ownerUserID string
	err := r.queryRow(ctx, r.db, `
SELECT r.owner_user_id
FROM conversations c
JOIN rooms r ON r.id = c.room_id
WHERE c.id = ?
LIMIT 1`, strings.TrimSpace(conversationID)).Scan(&ownerUserID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(ownerUserID), nil
}

func (r *SQLRepository) listMembers(ctx context.Context, querier storage.Queryer, roomID string) ([]protocol.MemberRecord, error) {
	return storage.QueryAll(ctx, querier, r.dialect, memberSelectSQL+` WHERE room_id = ? ORDER BY joined_at ASC`, ScanMemberRecord, roomID)
}

func (r *SQLRepository) loadRoomsByIDs(ctx context.Context, querier storage.Queryer, ownerUserID string, roomIDs []string) (map[string]protocol.RoomRecord, error) {
	if len(roomIDs) == 0 {
		return map[string]protocol.RoomRecord{}, nil
	}
	args := make([]any, 0, len(roomIDs)+1)
	for _, roomID := range roomIDs {
		args = append(args, roomID)
	}
	args = append(args, ownerUserID)
	items, err := storage.QueryAll(ctx, querier, r.dialect, fmt.Sprintf(
		roomSelectSQL+` WHERE id IN (%s) AND owner_user_id = ?`, storage.Placeholders(len(roomIDs)),
	), ScanRoomRecord, args...)
	if err != nil {
		return nil, err
	}
	result := make(map[string]protocol.RoomRecord, len(items))
	for _, item := range items {
		result[item.ID] = item
	}
	return result, nil
}

func (r *SQLRepository) listMembersByRoomIDs(ctx context.Context, querier storage.Queryer, roomIDs []string) (map[string][]protocol.MemberRecord, error) {
	if len(roomIDs) == 0 {
		return map[string][]protocol.MemberRecord{}, nil
	}
	args := make([]any, 0, len(roomIDs))
	result := make(map[string][]protocol.MemberRecord, len(roomIDs))
	for _, roomID := range roomIDs {
		args = append(args, roomID)
		result[roomID] = []protocol.MemberRecord{}
	}
	items, err := storage.QueryAll(ctx, querier, r.dialect, fmt.Sprintf(
		memberSelectSQL+` WHERE room_id IN (%s) ORDER BY joined_at ASC`, storage.Placeholders(len(roomIDs)),
	), ScanMemberRecord, args...)
	if err != nil {
		return nil, err
	}
	for _, item := range items {
		result[item.RoomID] = append(result[item.RoomID], item)
	}
	return result, nil
}

func (r *SQLRepository) listMemberAgents(ctx context.Context, querier storage.Queryer, roomID string) ([]protocol.Agent, error) {
	query := `
SELECT
    a.id, a.name, a.owner_user_id, a.workspace_path, a.status, a.is_main,
    COALESCE(a.avatar, ''), COALESCE(a.description, ''),
    COALESCE(` + r.dialect.JSONText("a.vibe_tags") + `, '[]'),
    COALESCE(` + r.dialect.JSONText("a.business_tags") + `, '[]'),
    a.created_at,
    COALESCE(rt.provider, ''), COALESCE(rt.model, ''), COALESCE(rt.permission_mode, ''),
    COALESCE(rt.allowed_tools_json, '[]'), COALESCE(rt.disallowed_tools_json, '[]'),
    COALESCE(rt.mcp_servers_json, '{}'), COALESCE(rt.connector_ids_json, '[]'),
    COALESCE(rt.skill_ids_json, '[]'), COALESCE(rt.disabled_skill_ids_json, '[]'),
    rt.max_turns, rt.max_thinking_tokens,
    COALESCE(rt.setting_sources_json, '[]'), COALESCE(rt.runtime_version, 0)
FROM members m
JOIN agents a ON a.id = m.member_agent_id
LEFT JOIN runtimes rt ON rt.agent_id = a.id
WHERE m.room_id = ? AND m.member_type = 'agent'
ORDER BY m.joined_at ASC`
	return storage.QueryAll(ctx, querier, r.dialect, query, ScanRoomMemberAgent, roomID)
}

func (r *SQLRepository) listConversations(ctx context.Context, querier storage.Queryer, roomID string) ([]protocol.ConversationRecord, error) {
	// messages 是历史导入兼容表；这里的计数仅代表已入库数据，
	// 元数据查询不额外扫描 canonical 历史补算实时消息数。
	query := `
SELECT
    c.id, c.room_id, c.conversation_type, COALESCE(c.title, ''), c.is_draft,
    (SELECT COUNT(1) FROM messages m WHERE m.conversation_id = c.id),
    COALESCE(c.last_activity_at, c.updated_at, c.created_at),
    c.created_at, c.updated_at
FROM conversations c
WHERE room_id = ?
ORDER BY COALESCE(c.last_activity_at, c.updated_at, c.created_at) DESC, c.created_at DESC`
	return storage.QueryAll(ctx, querier, r.dialect, query, ScanConversationRecord, roomID)
}

func (r *SQLRepository) listSessionsByConversations(ctx context.Context, querier storage.Queryer, conversationIDs []string) (map[string][]protocol.SessionRecord, error) {
	result := make(map[string][]protocol.SessionRecord, len(conversationIDs))
	if len(conversationIDs) == 0 {
		return result, nil
	}
	args := make([]any, 0, len(conversationIDs))
	for _, conversationID := range conversationIDs {
		args = append(args, conversationID)
		result[conversationID] = []protocol.SessionRecord{}
	}
	query := fmt.Sprintf(`
SELECT id, conversation_id, agent_id, runtime_id, version_no, branch_key,
       is_primary, COALESCE(sdk_session_id, ''), options_json, status,
       last_activity_at, created_at, updated_at
FROM sessions
WHERE conversation_id IN (%s)
ORDER BY conversation_id ASC, last_activity_at DESC`, storage.Placeholders(len(conversationIDs)))
	items, err := storage.QueryAll(ctx, querier, r.dialect, query, ScanSessionRecord, args...)
	if err != nil {
		return nil, err
	}
	for _, item := range items {
		result[item.ConversationID] = append(result[item.ConversationID], item)
	}
	return result, nil
}

func (r *SQLRepository) pickMainConversation(ctx context.Context, querier storage.Queryer, roomID string) (*protocol.ConversationRecord, error) {
	conversations, err := r.listConversations(ctx, querier, roomID)
	if err != nil || len(conversations) == 0 {
		return nil, err
	}
	return PickMainConversation(conversations), nil
}

func (r *SQLRepository) getContextByConversation(ctx context.Context, ownerUserID string, roomID string, conversationID string) (*protocol.ConversationContextAggregate, error) {
	contexts, err := r.GetRoomContexts(ctx, ownerUserID, roomID)
	if err != nil || len(contexts) == 0 {
		return nil, err
	}
	for _, contextValue := range contexts {
		if contextValue.Conversation.ID == conversationID {
			return &contextValue, nil
		}
	}
	return &contexts[0], nil
}
