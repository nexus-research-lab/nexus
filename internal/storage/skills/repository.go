// INPUT: SQL driver、数据库连接与 owner-scoped Skill catalog 操作。
// OUTPUT: 方言绑定、Repository 入口及 DB/transaction 共用 executor 契约。
// POS: Skill storage 的装配与 SQL 方言边界。
package skills

import (
	"database/sql"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// Repository 封装 skill 来源和导入状态 SQL 读写。
type Repository struct {
	db         *sql.DB
	isPostgres bool
	dialect    storage.SQLDialect
}

// NewRepository 创建 skill SQL 仓储。
func NewRepository(cfg config.Config, db *sql.DB) *Repository {
	return &Repository{
		db:         db,
		isPostgres: storage.NormalizeSQLDriver(cfg.DatabaseDriver) == "pgx",
		dialect:    storage.NewSQLDialect(cfg.DatabaseDriver),
	}
}
