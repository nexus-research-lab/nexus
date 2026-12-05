// INPUT: owner-scoped Room/conversation 删除意图。
// OUTPUT: Room-first 锁顺序下完成的依赖清理、删除结果与回退 conversation。
// POS: Room 删除事务编排；取得 Room 锁后才允许触碰 rounds/messages/sessions/conversations。
package roomrepo

import (
	"context"
	"database/sql"
	"errors"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// DeleteConversation 删除对话并返回回退上下文。
func (r *SQLRepository) DeleteConversation(ctx context.Context, ownerUserID string, roomID string, conversationID string) (*protocol.ConversationContextAggregate, error) {
	return r.deleteConversation(ctx, ownerUserID, roomID, conversationID, nil)
}

// DeleteConversationAtVersion 仅在 Room configuration_version 匹配时删除对话。
func (r *SQLRepository) DeleteConversationAtVersion(ctx context.Context, ownerUserID string, roomID string, conversationID string, expectedVersion int64) (*protocol.ConversationContextAggregate, error) {
	return r.deleteConversation(ctx, ownerUserID, roomID, conversationID, &expectedVersion)
}

func (r *SQLRepository) deleteConversation(ctx context.Context, ownerUserID string, roomID string, conversationID string, expectedVersion *int64) (*protocol.ConversationContextAggregate, error) {
	fallbackID, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (string, error) {
		roomValue, err := r.lockRoomForMutation(ctx, tx, ownerUserID, roomID)
		if err != nil || roomValue == nil {
			return "", err
		}
		if err = validateExpectedConfigurationVersion(*roomValue, expectedVersion); err != nil {
			return "", err
		}
		conversations, err := r.listConversations(ctx, tx, roomID)
		if err != nil {
			return "", err
		}
		plan, err := planConversationDeletion(conversations, conversationID)
		if err != nil || !plan.targetFound {
			return "", err
		}
		if plan.promotionType != "" {
			affected, err := r.execAffected(ctx, tx, `
UPDATE conversations SET conversation_type = ?, updated_at = `+r.dialect.CurrentTimestamp()+`
WHERE id = ? AND room_id = ?`, plan.promotionType, plan.fallbackID, roomID)
			if err != nil {
				return "", err
			}
			if affected != 1 {
				return "", errors.New("回退对话提升失败")
			}
		}
		if err = r.deleteConversationDependents(ctx, tx, conversationID); err != nil {
			return "", err
		}
		affected, err := r.execAffected(ctx, tx, `DELETE FROM conversations WHERE id = ? AND room_id = ?`, conversationID, roomID)
		if err != nil || affected == 0 {
			return "", err
		}
		if err = r.advanceRoomConfigurationVersion(ctx, tx, ownerUserID, roomID); err != nil {
			return "", err
		}
		return plan.fallbackID, nil
	})
	if err != nil || fallbackID == "" {
		return nil, err
	}
	return r.getContextByConversation(ctx, ownerUserID, roomID, fallbackID)
}

type conversationDeletionPlan struct {
	targetFound   bool
	fallbackID    string
	promotionType string
}

func planConversationDeletion(conversations []protocol.ConversationRecord, targetID string) (conversationDeletionPlan, error) {
	if len(conversations) <= 1 {
		return conversationDeletionPlan{}, errors.New("room 至少保留一个对话")
	}
	var target protocol.ConversationRecord
	for _, conversation := range conversations {
		if conversation.ID == targetID {
			target = conversation
			break
		}
	}
	if target.ID == "" {
		return conversationDeletionPlan{}, nil
	}

	fallback := firstFallbackConversation(conversations, targetID)
	plan := conversationDeletionPlan{targetFound: true, fallbackID: fallback.ID}
	if isPrimaryConversation(target) && !isPrimaryConversation(fallback) {
		plan.promotionType = target.ConversationType
	}
	return plan, nil
}

func isPrimaryConversation(conversation protocol.ConversationRecord) bool {
	return conversation.ConversationType == protocol.ConversationTypeMain ||
		conversation.ConversationType == protocol.ConversationTypeDM
}

func firstFallbackConversation(conversations []protocol.ConversationRecord, targetID string) protocol.ConversationRecord {
	var fallback protocol.ConversationRecord
	for _, conversation := range conversations {
		if conversation.ID == targetID {
			continue
		}
		if fallback.ID == "" {
			fallback = conversation
		}
		if isPrimaryConversation(conversation) {
			return conversation
		}
	}
	return fallback
}

func (r *SQLRepository) execBatch(ctx context.Context, tx *sql.Tx, stmts []struct {
	query string
	args  []any
}) error {
	for _, stmt := range stmts {
		if err := r.exec(ctx, tx, stmt.query, stmt.args...); err != nil {
			return err
		}
	}
	return nil
}

func (r *SQLRepository) deleteRoomDependents(ctx context.Context, tx *sql.Tx, roomID string) error {
	return r.execBatch(ctx, tx, []struct {
		query string
		args  []any
	}{
		{`DELETE FROM rounds
WHERE session_id IN (SELECT s.id FROM sessions s JOIN conversations c ON c.id = s.conversation_id WHERE c.room_id = ?)
   OR trigger_message_id IN (SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.room_id = ?)`, []any{roomID, roomID}},
		{`DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE room_id = ?)`, []any{roomID}},
		{`DELETE FROM sessions WHERE conversation_id IN (SELECT id FROM conversations WHERE room_id = ?)`, []any{roomID}},
		{`DELETE FROM conversations WHERE room_id = ?`, []any{roomID}},
		{`DELETE FROM members WHERE room_id = ?`, []any{roomID}},
	})
}

func (r *SQLRepository) deleteConversationDependents(ctx context.Context, tx *sql.Tx, conversationID string) error {
	return r.execBatch(ctx, tx, []struct {
		query string
		args  []any
	}{
		{`DELETE FROM rounds
WHERE session_id IN (SELECT id FROM sessions WHERE conversation_id = ?)
   OR trigger_message_id IN (SELECT id FROM messages WHERE conversation_id = ?)`, []any{conversationID, conversationID}},
		{`DELETE FROM messages WHERE conversation_id = ?`, []any{conversationID}},
		{`DELETE FROM sessions WHERE conversation_id = ?`, []any{conversationID}},
	})
}

func (r *SQLRepository) deleteRoomAgentSessionDependents(ctx context.Context, tx *sql.Tx, roomID string, agentID string) error {
	return r.execBatch(ctx, tx, []struct {
		query string
		args  []any
	}{
		{`DELETE FROM rounds
WHERE session_id IN (
    SELECT s.id FROM sessions s JOIN conversations c ON c.id = s.conversation_id
    WHERE c.room_id = ? AND s.agent_id = ?
)`, []any{roomID, agentID}},
		{`UPDATE messages SET session_id = NULL
WHERE session_id IN (
    SELECT s.id FROM sessions s JOIN conversations c ON c.id = s.conversation_id
    WHERE c.room_id = ? AND s.agent_id = ?
)`, []any{roomID, agentID}},
		{`DELETE FROM sessions
WHERE conversation_id IN (SELECT id FROM conversations WHERE room_id = ?)
  AND agent_id = ?`, []any{roomID, agentID}},
	})
}
