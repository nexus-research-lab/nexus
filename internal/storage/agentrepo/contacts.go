// INPUT: 同 owner 的 Agent 对、各自联系人 id、别名与可选直聊 Room。
// OUTPUT: 双向联系人关系的原子写入、删除、Room 绑定和脱敏目录查询。
// POS: Agent 通讯录的跨方言 SQL 事务边界。
package agentrepo

import (
	"context"
	"database/sql"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// ContactPairRecord 表示一次双向联系人写入。
type ContactPairRecord struct {
	OwnerContactID string
	PeerContactID  string
	OwnerAgentID   string
	ContactAgentID string
	Alias          string
}

const contactSelectSQL = `
SELECT c.id, c.owner_agent_id, c.contact_agent_id,
       COALESCE(c.alias, ''), COALESCE(c.direct_room_id, ''),
       contact_agent.name, COALESCE(p.display_name, ''), COALESCE(contact_agent.avatar, ''),
       c.created_at, c.updated_at
FROM contacts c
JOIN agents owner_agent ON owner_agent.id = c.owner_agent_id
JOIN agents contact_agent ON contact_agent.id = c.contact_agent_id
LEFT JOIN profiles p ON p.agent_id = contact_agent.id`

// ListAgentContacts 返回一个 Agent 的活跃同 owner 联系人。
func (r *SQLRepository) ListAgentContacts(ctx context.Context, ownerUserID string, ownerAgentID string) ([]protocol.AgentContact, error) {
	return storage.QueryAll(ctx, r.db, r.dialect, contactSelectSQL+`
WHERE owner_agent.owner_user_id = ? AND contact_agent.owner_user_id = ?
  AND c.owner_agent_id = ? AND contact_agent.status = 'active'
ORDER BY LOWER(COALESCE(NULLIF(c.alias, ''), NULLIF(p.display_name, ''), contact_agent.name)), c.created_at`,
		scanAgentContact, ownerUserID, ownerUserID, ownerAgentID)
}

// GetAgentContact 返回一个 Agent 的指定联系人。
func (r *SQLRepository) GetAgentContact(ctx context.Context, ownerUserID string, ownerAgentID string, contactAgentID string) (*protocol.AgentContact, error) {
	return storage.QueryOne(ctx, r.db, r.dialect, contactSelectSQL+`
WHERE owner_agent.owner_user_id = ? AND contact_agent.owner_user_id = ?
  AND c.owner_agent_id = ? AND c.contact_agent_id = ? AND contact_agent.status = 'active'`,
		scanAgentContact, ownerUserID, ownerUserID, ownerAgentID, contactAgentID)
}

// UpsertAgentContactPair 创建双向联系人；只更新发起方别名。
func (r *SQLRepository) UpsertAgentContactPair(ctx context.Context, record ContactPairRecord) error {
	return storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		if err := r.exec(ctx, tx, `
INSERT INTO contacts (id, owner_agent_id, contact_agent_id, alias)
VALUES (?, ?, ?, ?)
ON CONFLICT (owner_agent_id, contact_agent_id) DO UPDATE SET
    alias = excluded.alias, updated_at = `+r.dialect.CurrentTimestamp(),
			record.OwnerContactID, record.OwnerAgentID, record.ContactAgentID, storage.NullString(record.Alias)); err != nil {
			return err
		}
		return r.exec(ctx, tx, r.dialect.InsertIgnoreInto("contacts")+` (id, owner_agent_id, contact_agent_id) VALUES (?, ?, ?)`+r.dialect.InsertIgnoreSuffix(),
			record.PeerContactID, record.ContactAgentID, record.OwnerAgentID)
	})
}

// DeleteAgentContactPair 删除双向联系人，但保留已经产生的 Room 与消息历史。
func (r *SQLRepository) DeleteAgentContactPair(ctx context.Context, ownerAgentID string, contactAgentID string) error {
	return r.exec(ctx, r.db, `
DELETE FROM contacts
WHERE (owner_agent_id = ? AND contact_agent_id = ?)
   OR (owner_agent_id = ? AND contact_agent_id = ?)`,
		ownerAgentID, contactAgentID, contactAgentID, ownerAgentID)
}

// SetAgentContactDirectRoom 把双向联系人绑定到同一条私域 Room。
func (r *SQLRepository) SetAgentContactDirectRoom(ctx context.Context, ownerAgentID string, contactAgentID string, roomID string) error {
	affected, err := r.execAffected(ctx, r.db, `
UPDATE contacts SET direct_room_id = ?, updated_at = `+r.dialect.CurrentTimestamp()+`
WHERE (owner_agent_id = ? AND contact_agent_id = ?)
   OR (owner_agent_id = ? AND contact_agent_id = ?)`,
		roomID, ownerAgentID, contactAgentID, contactAgentID, ownerAgentID)
	if err != nil {
		return err
	}
	if affected != 2 {
		return sql.ErrNoRows
	}
	return nil
}

func scanAgentContact(scanner storage.RowScanner) (protocol.AgentContact, error) {
	var item protocol.AgentContact
	err := scanner.Scan(
		&item.ID, &item.OwnerAgentID, &item.ContactAgentID,
		&item.Alias, &item.DirectRoomID,
		&item.Name, &item.DisplayName, &item.Avatar,
		&item.CreatedAt, &item.UpdatedAt,
	)
	return item, err
}
