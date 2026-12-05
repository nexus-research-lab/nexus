// INPUT: owner-scoped Room 查询、成员/对话写入命令与可选 configuration_version。
// OUTPUT: Room 聚合、联系人通道恢复、版本/epoch 推进和 conversation 上下文。
// POS: Room 仓储 SQL 主链；所有既有 Room 写入必须先取得 Room 行锁。
package roomrepo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
	"github.com/nexus-research-lab/nexus/internal/storage/jsoncodec"
)

// SQLRepository 提供 Room 仓储的跨方言 SQL 实现。
type SQLRepository struct {
	db      *sql.DB
	dialect storage.SQLDialect
}

// NewSQLRepository 创建 Room 仓储。
func NewSQLRepository(driver string, db *sql.DB) *SQLRepository {
	return &SQLRepository{db: db, dialect: storage.NewSQLDialect(driver)}
}

// LoadAgentRuntimeRefs 读取建房所需的 Agent 运行时信息。
func (r *SQLRepository) LoadAgentRuntimeRefs(ctx context.Context, ownerUserID string, agentIDs []string) ([]AgentRuntimeRef, error) {
	if len(agentIDs) == 0 {
		return nil, nil
	}
	query := fmt.Sprintf(`
SELECT a.id, a.name, COALESCE(p.display_name, ''), COALESCE(rt.id, ''), a.status, a.is_main
FROM agents a
LEFT JOIN profiles p ON p.agent_id = a.id
LEFT JOIN runtimes rt ON rt.agent_id = a.id
WHERE a.id IN (%s)`, storage.Placeholders(len(agentIDs)))
	args := make([]any, 0, len(agentIDs)+1)
	for _, agentID := range agentIDs {
		args = append(args, agentID)
	}
	if ownerUserID != "" {
		query += " AND a.owner_user_id = ?"
		args = append(args, ownerUserID)
	}
	return storage.QueryAll(ctx, r.db, r.dialect, query, func(s storage.RowScanner) (AgentRuntimeRef, error) {
		var item AgentRuntimeRef
		err := s.Scan(&item.AgentID, &item.Name, &item.DisplayName, &item.RuntimeID, &item.Status, &item.IsMain)
		return item, err
	}, args...)
}

func scanString(s storage.RowScanner) (string, error) {
	var v string
	return v, s.Scan(&v)
}

// ListRecentRooms 列出用户房间；relay_ 是服务端确定性执行容器，由在线群 Thread 访问。
func (r *SQLRepository) ListRecentRooms(ctx context.Context, ownerUserID string, limit int) ([]protocol.RoomAggregate, error) {
	roomIDs, err := storage.QueryAll(ctx, r.db, r.dialect,
		`SELECT id FROM rooms WHERE owner_user_id = ? AND is_contact_channel = `+r.dialect.FalseValue()+` AND substr(id, 1, 6) <> 'relay_' ORDER BY updated_at DESC, created_at DESC LIMIT ?`,
		scanString, ownerUserID, limit)
	if err != nil || len(roomIDs) == 0 {
		return nil, err
	}
	roomByID, err := r.loadRoomsByIDs(ctx, r.db, ownerUserID, roomIDs)
	if err != nil {
		return nil, err
	}
	membersByRoomID, err := r.listMembersByRoomIDs(ctx, r.db, roomIDs)
	if err != nil {
		return nil, err
	}
	result := make([]protocol.RoomAggregate, 0, len(roomIDs))
	for _, roomID := range roomIDs {
		if roomValue, ok := roomByID[roomID]; ok {
			result = append(result, protocol.RoomAggregate{Room: roomValue, Members: membersByRoomID[roomID]})
		}
	}
	return result, nil
}

// GetRoom 读取单个房间。
func (r *SQLRepository) GetRoom(ctx context.Context, ownerUserID string, roomID string) (*protocol.RoomAggregate, error) {
	roomValue, err := r.loadRoom(ctx, r.db, ownerUserID, roomID)
	if err != nil || roomValue == nil {
		return nil, err
	}
	members, err := r.listMembers(ctx, r.db, roomID)
	if err != nil {
		return nil, err
	}
	return &protocol.RoomAggregate{Room: *roomValue, Members: members}, nil
}

// GetRoomContexts 读取房间上下文。
func (r *SQLRepository) GetRoomContexts(ctx context.Context, ownerUserID string, roomID string) ([]protocol.ConversationContextAggregate, error) {
	roomAggregate, err := r.GetRoom(ctx, ownerUserID, roomID)
	if err != nil || roomAggregate == nil {
		return nil, err
	}
	memberAgents, err := r.listMemberAgents(ctx, r.db, roomID)
	if err != nil {
		return nil, err
	}
	conversations, err := r.listConversations(ctx, r.db, roomID)
	if err != nil {
		return nil, err
	}
	conversationIDs := make([]string, 0, len(conversations))
	for _, conversation := range conversations {
		conversationIDs = append(conversationIDs, conversation.ID)
	}
	sessionsByConversation, err := r.listSessionsByConversations(ctx, r.db, conversationIDs)
	if err != nil {
		return nil, err
	}
	contexts := make([]protocol.ConversationContextAggregate, 0, len(conversations))
	for _, conversation := range conversations {
		contexts = append(contexts, protocol.ConversationContextAggregate{
			Room:         roomAggregate.Room,
			Members:      roomAggregate.Members,
			MemberAgents: memberAgents,
			Conversation: conversation,
			Sessions:     sessionsByConversation[conversation.ID],
		})
	}
	return contexts, nil
}

// GetConversationContext 按 conversation_id 读取单条房间上下文。
func (r *SQLRepository) GetConversationContext(ctx context.Context, ownerUserID string, conversationID string) (*protocol.ConversationContextAggregate, error) {
	var roomID string
	err := r.queryRow(ctx, r.db, `
SELECT c.room_id FROM conversations c
JOIN rooms r ON r.id = c.room_id
WHERE c.id = ? AND r.owner_user_id = ? LIMIT 1`, conversationID, ownerUserID).Scan(&roomID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return r.getContextByConversation(ctx, ownerUserID, roomID, conversationID)
}

// GetConversationContextForSystem 按 conversation_id 读取内部系统续跑所需上下文。
func (r *SQLRepository) GetConversationContextForSystem(ctx context.Context, conversationID string) (*protocol.ConversationContextAggregate, error) {
	var roomID, ownerUserID string
	err := r.queryRow(ctx, r.db, `
SELECT c.room_id, r.owner_user_id FROM conversations c
JOIN rooms r ON r.id = c.room_id
WHERE c.id = ? LIMIT 1`, conversationID).Scan(&roomID, &ownerUserID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return r.getContextByConversation(ctx, ownerUserID, roomID, conversationID)
}

// FindDMRoomContext 查找指定 Agent 的 DM 上下文。
func (r *SQLRepository) FindDMRoomContext(ctx context.Context, ownerUserID string, agentID string) (*protocol.ConversationContextAggregate, error) {
	roomIDs, err := storage.QueryAll(ctx, r.db, r.dialect, `
SELECT r.id FROM rooms r
WHERE r.room_type = 'dm' AND r.owner_user_id = ?
  AND EXISTS (SELECT 1 FROM members m WHERE m.room_id = r.id AND m.member_type = 'agent' AND m.member_agent_id = ?)
  AND (SELECT COUNT(1) FROM members m WHERE m.room_id = r.id AND m.member_type = 'agent') = 1`,
		scanString, ownerUserID, agentID)
	if err != nil {
		return nil, err
	}
	contexts := make([]protocol.ConversationContextAggregate, 0)
	for _, roomID := range roomIDs {
		roomContexts, loadErr := r.GetRoomContexts(ctx, ownerUserID, roomID)
		if loadErr != nil {
			return nil, loadErr
		}
		contexts = append(contexts, roomContexts...)
	}
	return PickLatestConversationContext(contexts), nil
}

// FindContactRoomContext 查找恰好包含指定 Agent 对的联系人直聊上下文。
func (r *SQLRepository) FindContactRoomContext(ctx context.Context, ownerUserID string, firstAgentID string, secondAgentID string) (*protocol.ConversationContextAggregate, error) {
	var roomID string
	err := r.queryRow(ctx, r.db, `
SELECT r.id FROM rooms r
WHERE r.room_type = 'room' AND r.owner_user_id = ?
  AND r.is_contact_channel = `+r.dialect.TrueValue()+`
  AND r.private_messages_enabled = `+r.dialect.TrueValue()+`
  AND EXISTS (SELECT 1 FROM members m WHERE m.room_id = r.id AND m.member_type = 'agent' AND m.member_agent_id = ?)
  AND EXISTS (SELECT 1 FROM members m WHERE m.room_id = r.id AND m.member_type = 'agent' AND m.member_agent_id = ?)
  AND (SELECT COUNT(1) FROM members m WHERE m.room_id = r.id AND m.member_type = 'agent') = 2
ORDER BY r.updated_at DESC, r.created_at DESC LIMIT 1`, ownerUserID, firstAgentID, secondAgentID).Scan(&roomID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	mainConversation, err := r.pickMainConversation(ctx, r.db, roomID)
	if err != nil || mainConversation == nil {
		return nil, err
	}
	return r.getContextByConversation(ctx, ownerUserID, roomID, mainConversation.ID)
}

// CreateRoom 创建房间、主对话和初始会话。
func (r *SQLRepository) CreateRoom(ctx context.Context, bundle CreateRoomBundle) (*protocol.ConversationContextAggregate, error) {
	if err := storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		if err := r.exec(ctx, tx, `
INSERT INTO rooms (
    id, owner_user_id, room_type, name, description, avatar, skill_names,
    host_agent_id, host_auto_reply_enabled, private_messages_enabled,
    is_contact_channel, configuration_version, authority_epoch
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			bundle.Room.ID, bundle.Room.OwnerUserID, bundle.Room.RoomType, NullIfEmpty(bundle.Room.Name),
			bundle.Room.Description, NullIfEmpty(bundle.Room.Avatar), jsoncodec.MarshalStringSlice(bundle.Room.SkillNames),
			NullIfEmpty(bundle.Room.HostAgentID), bundle.Room.HostAutoReplyEnabled, bundle.Room.PrivateMessagesEnabled,
			bundle.Room.IsContactChannel, initialRoomVersion(bundle.Room.ConfigurationVersion), initialRoomVersion(bundle.Room.AuthorityEpoch),
		); err != nil {
			return err
		}
		for _, member := range bundle.Members {
			if err := r.exec(ctx, tx, `
INSERT INTO members (id, room_id, member_type, member_user_id, member_agent_id)
VALUES (?, ?, ?, ?, ?)`,
				member.ID, member.RoomID, member.MemberType, NullIfEmpty(member.MemberUserID), NullIfEmpty(member.MemberAgentID),
			); err != nil {
				return err
			}
		}
		if err := r.exec(ctx, tx, `
INSERT INTO conversations (id, room_id, conversation_type, title, is_draft, last_activity_at)
VALUES (?, ?, ?, ?, ?, `+r.dialect.CurrentTimestamp()+`)`,
			bundle.Conversation.ID, bundle.Conversation.RoomID, bundle.Conversation.ConversationType,
			NullIfEmpty(bundle.Conversation.Title), bundle.Conversation.IsDraft,
		); err != nil {
			return err
		}
		for _, sessionValue := range bundle.Sessions {
			if err := r.exec(ctx, tx, `
INSERT INTO sessions (id, conversation_id, agent_id, runtime_id, version_no, branch_key, is_primary, sdk_session_id, status)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				sessionValue.ID, sessionValue.ConversationID, sessionValue.AgentID, sessionValue.RuntimeID,
				sessionValue.VersionNo, sessionValue.BranchKey, sessionValue.IsPrimary, NullIfEmpty(sessionValue.SDKSessionID), sessionValue.Status,
			); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}
	return r.getContextByConversation(ctx, bundle.Room.OwnerUserID, bundle.Room.ID, bundle.Conversation.ID)
}

// UpdateRoom 更新房间及主对话标题。
func (r *SQLRepository) UpdateRoom(ctx context.Context, ownerUserID string, roomID string, patch UpdateRoomPatch) (*protocol.ConversationContextAggregate, error) {
	type updateResult struct {
		found              bool
		mainConversationID string
	}
	res, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (updateResult, error) {
		roomValue, err := r.lockRoomForMutation(ctx, tx, ownerUserID, roomID)
		if err != nil || roomValue == nil {
			return updateResult{}, err
		}
		if err = validateExpectedConfigurationVersion(*roomValue, patch.ExpectedConfigurationVersion); err != nil {
			return updateResult{}, err
		}
		if err = r.validateLockedRoomHostPatch(ctx, tx, *roomValue, patch); err != nil {
			return updateResult{}, err
		}
		roomUpdates := patch.RoomColumnUpdates()
		for _, update := range roomUpdates {
			if update.Column == "host_agent_id" {
				err = r.exec(ctx, tx, `
UPDATE rooms
SET host_agent_id = ?,
    authority_epoch = authority_epoch + CASE WHEN COALESCE(host_agent_id, '') <> COALESCE(?, '') THEN 1 ELSE 0 END,
    updated_at = `+r.dialect.CurrentTimestamp()+`
WHERE id = ? AND owner_user_id = ?`, update.Value, update.Value, roomID, ownerUserID)
			} else {
				err = r.exec(ctx, tx, fmt.Sprintf(`UPDATE rooms SET %s = ?, updated_at = %s WHERE id = ? AND owner_user_id = ?`,
					update.Column, r.dialect.CurrentTimestamp()), update.Value, roomID, ownerUserID)
			}
			if err != nil {
				return updateResult{}, err
			}
		}
		mainConversation, err := r.pickMainConversation(ctx, tx, roomID)
		if err != nil {
			return updateResult{}, err
		}
		if mainConversation != nil && patch.Title != nil {
			if err = r.exec(ctx, tx, `UPDATE conversations SET title = ?, updated_at = `+r.dialect.CurrentTimestamp()+` WHERE id = ?`,
				NullIfEmpty(*patch.Title), mainConversation.ID); err != nil {
				return updateResult{}, err
			}
		}
		if len(roomUpdates) > 0 || patch.Title != nil {
			if err = r.exec(ctx, tx, `UPDATE rooms SET configuration_version = configuration_version + 1, updated_at = `+r.dialect.CurrentTimestamp()+` WHERE id = ? AND owner_user_id = ?`,
				roomID, ownerUserID); err != nil {
				return updateResult{}, err
			}
		}
		out := updateResult{found: true}
		if mainConversation != nil {
			out.mainConversationID = mainConversation.ID
		}
		return out, nil
	})
	if err != nil || !res.found {
		return nil, err
	}
	if res.mainConversationID == "" {
		contexts, getErr := r.GetRoomContexts(ctx, ownerUserID, roomID)
		if getErr != nil || len(contexts) == 0 {
			return nil, getErr
		}
		return &contexts[0], nil
	}
	return r.getContextByConversation(ctx, ownerUserID, roomID, res.mainConversationID)
}

// AddRoomMember 向房间追加成员。
func (r *SQLRepository) AddRoomMember(ctx context.Context, ownerUserID string, roomID string, agent AgentRuntimeRef) (*protocol.ConversationContextAggregate, error) {
	return r.addRoomMember(ctx, ownerUserID, roomID, agent, nil)
}

// AddRoomMemberAtVersion 使用 Room configuration_version CAS 追加成员。
func (r *SQLRepository) AddRoomMemberAtVersion(ctx context.Context, ownerUserID string, roomID string, agent AgentRuntimeRef, expectedVersion int64) (*protocol.ConversationContextAggregate, error) {
	return r.addRoomMember(ctx, ownerUserID, roomID, agent, &expectedVersion)
}

func (r *SQLRepository) addRoomMember(ctx context.Context, ownerUserID string, roomID string, agent AgentRuntimeRef, expectedVersion *int64) (*protocol.ConversationContextAggregate, error) {
	mainConversationID, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (string, error) {
		roomAggregate, err := r.getLockedRoomAggregate(ctx, tx, ownerUserID, roomID)
		if err != nil || roomAggregate == nil {
			return "", err
		}
		if err = validateExpectedConfigurationVersion(roomAggregate.Room, expectedVersion); err != nil {
			return "", err
		}
		if roomAggregate.Room.RoomType != protocol.RoomTypeGroup {
			return "", errors.New("DM room does not support adding members")
		}
		for _, member := range roomAggregate.Members {
			if member.MemberType == protocol.MemberTypeAgent && member.MemberAgentID == agent.AgentID {
				return "", errors.New("Agent already exists in room")
			}
		}
		if err = r.exec(ctx, tx, `INSERT INTO members (id, room_id, member_type, member_user_id, member_agent_id) VALUES (?, ?, 'agent', NULL, ?)`,
			NewEntityID(), roomID, agent.AgentID); err != nil {
			return "", err
		}
		conversations, err := r.listConversations(ctx, tx, roomID)
		if err != nil {
			return "", err
		}
		for _, conversation := range conversations {
			if err = r.exec(ctx, tx, r.dialect.InsertIgnoreInto("sessions")+` (id, conversation_id, agent_id, runtime_id, version_no, branch_key, is_primary, sdk_session_id, status) VALUES (?, ?, ?, ?, 1, 'main', `+r.dialect.TrueValue()+`, NULL, 'active')`+r.dialect.InsertIgnoreSuffix(),
				NewEntityID(), conversation.ID, agent.AgentID, agent.RuntimeID); err != nil {
				return "", err
			}
		}
		if err = r.exec(ctx, tx, `UPDATE rooms SET configuration_version = configuration_version + 1, updated_at = `+r.dialect.CurrentTimestamp()+` WHERE id = ? AND owner_user_id = ?`,
			roomID, ownerUserID); err != nil {
			return "", err
		}
		if mainConversation := PickMainConversation(conversations); mainConversation != nil {
			return mainConversation.ID, nil
		}
		return "", nil
	})
	if err != nil || mainConversationID == "" {
		return nil, err
	}
	return r.getContextByConversation(ctx, ownerUserID, roomID, mainConversationID)
}

// RemoveRoomMember 从房间移除成员。
func (r *SQLRepository) RemoveRoomMember(ctx context.Context, ownerUserID string, roomID string, agentID string) (*protocol.ConversationContextAggregate, error) {
	return r.removeRoomMember(ctx, ownerUserID, roomID, agentID, nil)
}

// RemoveRoomMemberAtVersion 使用 Room configuration_version CAS 移除成员。
func (r *SQLRepository) RemoveRoomMemberAtVersion(ctx context.Context, ownerUserID string, roomID string, agentID string, expectedVersion int64) (*protocol.ConversationContextAggregate, error) {
	return r.removeRoomMember(ctx, ownerUserID, roomID, agentID, &expectedVersion)
}

func (r *SQLRepository) removeRoomMember(ctx context.Context, ownerUserID string, roomID string, agentID string, expectedVersion *int64) (*protocol.ConversationContextAggregate, error) {
	mainConversationID, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (string, error) {
		roomAggregate, err := r.getLockedRoomAggregate(ctx, tx, ownerUserID, roomID)
		if err != nil || roomAggregate == nil {
			return "", err
		}
		if err = validateExpectedConfigurationVersion(roomAggregate.Room, expectedVersion); err != nil {
			return "", err
		}
		removable, err := validateRoomAgentRemoval(*roomAggregate, agentID)
		if err != nil || !removable {
			return "", err
		}
		if err = r.removeRoomAgent(ctx, tx, ownerUserID, *roomAggregate, agentID); err != nil {
			return "", err
		}
		conversations, err := r.listConversations(ctx, tx, roomID)
		if err != nil {
			return "", err
		}
		if mainConversation := PickMainConversation(conversations); mainConversation != nil {
			return mainConversation.ID, nil
		}
		return "", nil
	})
	if err != nil || mainConversationID == "" {
		return nil, err
	}
	return r.getContextByConversation(ctx, ownerUserID, roomID, mainConversationID)
}

func validateRoomAgentRemoval(room protocol.RoomAggregate, agentID string) (bool, error) {
	if room.Room.RoomType != protocol.RoomTypeGroup {
		return false, errors.New("DM room does not support removing members")
	}
	agentIDs := make(map[string]struct{}, len(room.Members))
	for _, member := range room.Members {
		if member.MemberType == protocol.MemberTypeAgent && member.MemberAgentID != "" {
			agentIDs[member.MemberAgentID] = struct{}{}
		}
	}
	if _, exists := agentIDs[agentID]; !exists {
		return false, nil
	}
	if len(agentIDs) == 1 {
		return false, errors.New("Room 至少保留一个 agent 成员")
	}
	return true, nil
}

func (r *SQLRepository) removeRoomAgent(ctx context.Context, tx *sql.Tx, ownerUserID string, room protocol.RoomAggregate, agentID string) error {
	affected, err := r.execAffected(ctx, tx, `DELETE FROM members WHERE room_id = ? AND member_type = 'agent' AND member_agent_id = ?`, room.Room.ID, agentID)
	if err != nil {
		return err
	}
	if affected == 0 {
		return errors.New("room member not found")
	}
	if err = r.exec(ctx, tx, `
UPDATE rooms
SET host_agent_id = CASE WHEN host_agent_id = ? THEN NULL ELSE host_agent_id END,
    host_auto_reply_enabled = CASE WHEN host_agent_id = ? THEN `+r.dialect.FalseValue()+` ELSE host_auto_reply_enabled END,
    configuration_version = configuration_version + 1,
    authority_epoch = authority_epoch + 1,
    updated_at = `+r.dialect.CurrentTimestamp()+`
WHERE id = ? AND owner_user_id = ?`, agentID, agentID, room.Room.ID, ownerUserID); err != nil {
		return err
	}
	return r.deleteRoomAgentSessionDependents(ctx, tx, room.Room.ID, agentID)
}

func initialRoomVersion(value int64) int64 {
	if value < 1 {
		return 1
	}
	return value
}

// DeleteRoom 删除房间。
func (r *SQLRepository) DeleteRoom(ctx context.Context, ownerUserID string, roomID string) (bool, error) {
	return r.deleteRoom(ctx, ownerUserID, roomID, nil)
}

// DeleteRoomAtVersion 使用 Room configuration_version CAS 删除房间。
func (r *SQLRepository) DeleteRoomAtVersion(ctx context.Context, ownerUserID string, roomID string, expectedVersion int64) (bool, error) {
	return r.deleteRoom(ctx, ownerUserID, roomID, &expectedVersion)
}

func (r *SQLRepository) deleteRoom(ctx context.Context, ownerUserID string, roomID string, expectedVersion *int64) (bool, error) {
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (bool, error) {
		roomValue, err := r.lockRoomForMutation(ctx, tx, ownerUserID, roomID)
		if err != nil || roomValue == nil {
			return false, err
		}
		if err = validateExpectedConfigurationVersion(*roomValue, expectedVersion); err != nil {
			return false, err
		}
		if err = r.deleteRoomDependents(ctx, tx, roomID); err != nil {
			return false, err
		}
		affected, err := r.execAffected(ctx, tx, `DELETE FROM rooms WHERE id = ? AND owner_user_id = ?`, roomID, ownerUserID)
		return affected > 0, err
	})
}

// CreateConversation 创建独立话题，或原子确保 Room 只有一个未开始的草稿。
func (r *SQLRepository) CreateConversation(ctx context.Context, bundle CreateConversationBundle) (*protocol.ConversationContextAggregate, error) {
	type createResult struct {
		ownerUserID    string
		conversationID string
	}
	res, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (createResult, error) {
		roomValue, err := r.lockRoomForMutation(ctx, tx, bundle.OwnerUserID, bundle.RoomID)
		if err != nil || roomValue == nil {
			return createResult{}, err
		}
		if err = validateExpectedConfigurationVersion(*roomValue, bundle.ExpectedConfigurationVersion); err != nil {
			return createResult{}, err
		}
		ownerUserID := roomValue.OwnerUserID
		if bundle.Conversation.IsDraft {
			conversationID, err := r.loadDraftConversationID(ctx, tx, bundle.RoomID)
			if err != nil {
				return createResult{}, err
			}
			if conversationID != "" {
				return createResult{ownerUserID: ownerUserID, conversationID: conversationID}, nil
			}
		}
		insertPrefix, insertSuffix := "INSERT INTO conversations", ""
		if bundle.Conversation.IsDraft {
			insertPrefix = r.dialect.InsertIgnoreInto("conversations")
			insertSuffix = r.dialect.InsertIgnoreSuffix()
		}
		inserted, err := r.execAffected(ctx, tx,
			insertPrefix+` (id, room_id, conversation_type, title, is_draft, last_activity_at) VALUES (?, ?, ?, ?, ?, `+r.dialect.CurrentTimestamp()+`)`+insertSuffix,
			bundle.Conversation.ID, bundle.Conversation.RoomID, bundle.Conversation.ConversationType,
			NullIfEmpty(bundle.Conversation.Title), bundle.Conversation.IsDraft)
		if err != nil {
			return createResult{}, err
		}
		if bundle.Conversation.IsDraft && inserted == 0 {
			conversationID, err := r.loadDraftConversationID(ctx, tx, bundle.RoomID)
			if err != nil {
				return createResult{}, err
			}
			if conversationID == "" {
				return createResult{}, errors.New("draft conversation conflict without existing draft")
			}
			return createResult{ownerUserID: ownerUserID, conversationID: conversationID}, nil
		}
		for _, sessionValue := range bundle.Sessions {
			optionsJSON, marshalErr := jsoncodec.MarshalMap(sessionValue.Options)
			if marshalErr != nil {
				return createResult{}, marshalErr
			}
			if err = r.exec(ctx, tx, `
INSERT INTO sessions (id, conversation_id, agent_id, runtime_id, version_no, branch_key, is_primary, sdk_session_id, options_json, status)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				sessionValue.ID, sessionValue.ConversationID, sessionValue.AgentID, sessionValue.RuntimeID,
				sessionValue.VersionNo, sessionValue.BranchKey, sessionValue.IsPrimary,
				NullIfEmpty(sessionValue.SDKSessionID), optionsJSON, sessionValue.Status); err != nil {
				return createResult{}, err
			}
		}
		if err = r.advanceRoomConfigurationVersion(ctx, tx, ownerUserID, bundle.RoomID); err != nil {
			return createResult{}, err
		}
		return createResult{ownerUserID: ownerUserID, conversationID: bundle.Conversation.ID}, nil
	})
	if err != nil || res.conversationID == "" {
		return nil, err
	}
	return r.getContextByConversation(ctx, res.ownerUserID, bundle.RoomID, res.conversationID)
}

func (r *SQLRepository) loadDraftConversationID(ctx context.Context, querier storage.Queryer, roomID string) (string, error) {
	var conversationID string
	err := r.queryRow(ctx, querier, `SELECT id FROM conversations WHERE room_id = ? AND is_draft = `+r.dialect.TrueValue()+` LIMIT 1`, roomID).Scan(&conversationID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return conversationID, err
}

// UpdateConversation 更新话题标题。
func (r *SQLRepository) UpdateConversation(ctx context.Context, ownerUserID string, roomID string, conversationID string, title string) (*protocol.ConversationContextAggregate, error) {
	return r.updateConversation(ctx, ownerUserID, roomID, conversationID, title, nil)
}

// UpdateConversationAtVersion 仅在 Room configuration_version 匹配时更新话题标题。
func (r *SQLRepository) UpdateConversationAtVersion(ctx context.Context, ownerUserID string, roomID string, conversationID string, title string, expectedVersion int64) (*protocol.ConversationContextAggregate, error) {
	return r.updateConversation(ctx, ownerUserID, roomID, conversationID, title, &expectedVersion)
}

func (r *SQLRepository) updateConversation(ctx context.Context, ownerUserID string, roomID string, conversationID string, title string, expectedVersion *int64) (*protocol.ConversationContextAggregate, error) {
	updated, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (bool, error) {
		roomValue, err := r.lockRoomForMutation(ctx, tx, ownerUserID, roomID)
		if err != nil || roomValue == nil {
			return false, err
		}
		if err = validateExpectedConfigurationVersion(*roomValue, expectedVersion); err != nil {
			return false, err
		}
		affected, err := r.execAffected(ctx, tx, `UPDATE conversations SET title = ?, updated_at = `+r.dialect.CurrentTimestamp()+` WHERE id = ? AND room_id = ?`,
			NullIfEmpty(title), conversationID, roomID)
		if err != nil || affected == 0 {
			return false, err
		}
		return true, r.advanceRoomConfigurationVersion(ctx, tx, ownerUserID, roomID)
	})
	if err != nil || !updated {
		return nil, err
	}
	return r.getContextByConversation(ctx, ownerUserID, roomID, conversationID)
}

// UpdateSessionRuntimeIdentity 原子更新房间会话的 SDK identity 与工具面基线。
func (r *SQLRepository) UpdateSessionRuntimeIdentity(ctx context.Context, sessionID string, sdkSessionID string, toolSurfaceFingerprint string) error {
	return storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		roomID, err := r.lookupSessionRoomID(ctx, tx, sessionID)
		if err != nil || roomID == "" {
			return err
		}
		roomValue, err := r.lockRoomForMutation(ctx, tx, "", roomID)
		if err != nil || roomValue == nil {
			return err
		}
		var currentSDKSessionID sql.NullString
		var optionsJSON string
		err = r.queryRow(ctx, tx, `
SELECT sdk_session_id, options_json FROM sessions
WHERE id = ? AND conversation_id IN (SELECT id FROM conversations WHERE room_id = ?)`, sessionID, roomID).Scan(&currentSDKSessionID, &optionsJSON)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		options := protocol.WithTranscriptSessionIDs(jsoncodec.ParseMap(optionsJSON), []string{currentSDKSessionID.String, sdkSessionID})
		toolSurfaceFingerprint = strings.TrimSpace(toolSurfaceFingerprint)
		if strings.TrimSpace(sdkSessionID) == "" || toolSurfaceFingerprint == "" {
			delete(options, protocol.OptionRuntimeToolSurfaceFingerprint)
		} else {
			options[protocol.OptionRuntimeToolSurfaceFingerprint] = toolSurfaceFingerprint
		}
		if strings.TrimSpace(sdkSessionID) != "" {
			forkSourceSessionID, _ := options[protocol.OptionRuntimeForkSourceSessionID].(string)
			options = protocol.WithRetainedTranscriptSessionIDs(options, []string{forkSourceSessionID})
			delete(options, protocol.OptionRuntimeForkSourceSessionID)
			delete(options, protocol.OptionRuntimeForkMessageID)
		}
		optionsJSON, err = jsoncodec.MarshalMap(options)
		if err != nil {
			return err
		}
		_, err = r.execAffected(ctx, tx, `
UPDATE sessions SET sdk_session_id = ?, options_json = ?, updated_at = `+r.dialect.CurrentTimestamp()+`
WHERE id = ? AND conversation_id IN (SELECT id FROM conversations WHERE room_id = ?)`,
			NullIfEmpty(sdkSessionID), optionsJSON, sessionID, roomID)
		return err
	})
}

// TouchConversationActivity 更新 conversation 级最近活动时间。
func (r *SQLRepository) TouchConversationActivity(ctx context.Context, conversationID string, activityAt time.Time) error {
	return r.updateConversationActivity(ctx, conversationID, activityAt, false)
}

// MarkConversationStarted 记录首条真实用户输入并消费 draft。
func (r *SQLRepository) MarkConversationStarted(ctx context.Context, conversationID string, activityAt time.Time) error {
	return r.updateConversationActivity(ctx, conversationID, activityAt, true)
}

func (r *SQLRepository) updateConversationActivity(ctx context.Context, conversationID string, activityAt time.Time, markStarted bool) error {
	if conversationID == "" {
		return nil
	}
	if activityAt.IsZero() {
		activityAt = time.Now().UTC()
	}
	return storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		roomID, err := r.lookupConversationRoomID(ctx, tx, conversationID)
		if err != nil || roomID == "" {
			return err
		}
		roomValue, err := r.lockRoomForMutation(ctx, tx, "", roomID)
		if err != nil || roomValue == nil {
			return err
		}
		activityValue := r.dialect.TimestampValue(activityAt)
		draftUpdate := ""
		if markStarted {
			draftUpdate = "is_draft = " + r.dialect.FalseValue() + ",\n"
		}
		return r.exec(ctx, tx, `
UPDATE conversations
SET `+draftUpdate+`
    last_activity_at = CASE WHEN COALESCE(last_activity_at, created_at) < ? THEN ? ELSE COALESCE(last_activity_at, updated_at, created_at) END,
    updated_at = CASE WHEN updated_at < ? THEN ? ELSE updated_at END
WHERE id = ? AND room_id = ?`, activityValue, activityValue, activityValue, activityValue, conversationID, roomID)
	})
}
