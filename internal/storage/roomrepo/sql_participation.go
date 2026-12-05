// INPUT: 已鉴权 owner、Room Agent member、目标参与状态与可选 configuration_version。
// OUTPUT: CAS 推进 Room 配置版本/权限世代并持久化 participation_paused 后的主 conversation 上下文。
// POS: Room member 参与闸门的跨方言持久化入口。
package roomrepo

import (
	"context"
	"database/sql"
	"errors"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// SetRoomMemberParticipation 持久化 Room Agent 的参与暂停状态。
func (r *SQLRepository) SetRoomMemberParticipation(ctx context.Context, ownerUserID string, roomID string, agentID string, paused bool) (*protocol.ConversationContextAggregate, error) {
	return r.setRoomMemberParticipation(ctx, ownerUserID, roomID, agentID, paused, nil)
}

// SetRoomMemberParticipationAtVersion 使用 Room configuration_version CAS 持久化成员参与状态。
func (r *SQLRepository) SetRoomMemberParticipationAtVersion(ctx context.Context, ownerUserID string, roomID string, agentID string, paused bool, expectedVersion int64) (*protocol.ConversationContextAggregate, error) {
	if expectedVersion < 1 {
		return nil, errors.New("expected Room configuration_version 必须大于 0")
	}
	return r.setRoomMemberParticipation(ctx, ownerUserID, roomID, agentID, paused, &expectedVersion)
}

func (r *SQLRepository) setRoomMemberParticipation(ctx context.Context, ownerUserID string, roomID string, agentID string, paused bool, expectedVersion *int64) (*protocol.ConversationContextAggregate, error) {
	mainConversationID, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (string, error) {
		roomValue, err := r.lockRoomForMutation(ctx, tx, ownerUserID, roomID)
		if err != nil || roomValue == nil {
			return "", err
		}
		if err = validateExpectedConfigurationVersion(*roomValue, expectedVersion); err != nil {
			return "", err
		}
		if roomValue.RoomType != protocol.RoomTypeGroup {
			return "", errors.New("DM room does not support member participation controls")
		}
		var currentPaused bool
		err = r.queryRow(ctx, tx, `
SELECT participation_paused FROM members
WHERE room_id = ? AND member_type = 'agent' AND member_agent_id = ?`, roomID, agentID).Scan(&currentPaused)
		if errors.Is(err, sql.ErrNoRows) {
			return "", nil
		}
		if err != nil {
			return "", err
		}
		affected, err := r.execAffected(ctx, tx, `
UPDATE members SET participation_paused = ?
WHERE room_id = ? AND member_type = 'agent' AND member_agent_id = ?`, paused, roomID, agentID)
		if err != nil || affected == 0 {
			return "", err
		}
		epochClause := ""
		if currentPaused != paused {
			epochClause = ", authority_epoch = authority_epoch + 1"
		}
		affected, err = r.execAffected(ctx, tx, `
UPDATE rooms
SET configuration_version = configuration_version + 1, updated_at = `+r.dialect.CurrentTimestamp()+epochClause+`
WHERE id = ? AND owner_user_id = ?`, roomID, ownerUserID)
		if err != nil {
			return "", err
		}
		if affected != 1 {
			return "", errors.New("Room 成员参与状态版本推进失败")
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
