// INPUT: owner 与 Agent 作用域内的交付登记与读取请求。
// OUTPUT: file_deliveries 行；按 Agent 最近交付在前。
// POS: file_deliveries 的唯一 SQL 边界；登记幂等，重复的轮次与路径被忽略。
package delivery

import (
	"context"
	"database/sql"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// Delivery 是一次交付里的一个文件；Path 是相对 Agent workspace 的规范路径。
type Delivery struct {
	OwnerUserID  string
	AgentID      string
	SessionKey   string
	AgentRoundID string
	Path         string
	DeliveredAt  time.Time
}

// Repository 读写 file_deliveries。
type Repository struct {
	db      *sql.DB
	dialect storage.SQLDialect
}

// NewRepository 创建交付仓储。
func NewRepository(cfg config.Config, db *sql.DB) *Repository {
	return &Repository{db: db, dialect: storage.NewSQLDialect(cfg.DatabaseDriver)}
}

// Record 在同一事务里登记一批交付；同一轮已登记的路径忽略。
func (r *Repository) Record(ctx context.Context, values []Delivery) error {
	if len(values) == 0 {
		return nil
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	d := r.dialect
	statement := d.InsertIgnoreInto("file_deliveries") +
		` (owner_user_id, agent_id, session_key, agent_round_id, path, delivered_at) VALUES (` + d.BindList(6) + `)` + d.InsertIgnoreSuffix()
	for _, value := range values {
		if _, err = tx.ExecContext(ctx, statement, value.OwnerUserID, value.AgentID, value.SessionKey,
			value.AgentRoundID, value.Path, d.TimestampValue(value.DeliveredAt)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// ListByAgent 读取 owner 下某个 Agent 最近的 limit 条交付，新的在前。
func (r *Repository) ListByAgent(ctx context.Context, ownerUserID string, agentID string, limit int) ([]Delivery, error) {
	d := r.dialect
	rows, err := r.db.QueryContext(ctx, `SELECT owner_user_id, agent_id, session_key, agent_round_id, path, delivered_at
FROM file_deliveries WHERE owner_user_id = `+d.Bind(1)+` AND agent_id = `+d.Bind(2)+`
ORDER BY delivered_at DESC, path LIMIT `+d.Bind(3), ownerUserID, agentID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]Delivery, 0)
	for rows.Next() {
		var value Delivery
		if err = rows.Scan(&value.OwnerUserID, &value.AgentID, &value.SessionKey, &value.AgentRoundID,
			&value.Path, &value.DeliveredAt); err != nil {
			return nil, err
		}
		result = append(result, value)
	}
	return result, rows.Err()
}
