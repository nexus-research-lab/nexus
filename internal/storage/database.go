// INPUT: 数据库驱动、连接 URL 与 SQLite 运行/迁移连接语义。
// OUTPUT: 带连接池约束、immediate transaction、busy timeout、WAL/FULL 默认策略与运行期外键保护的 sql.DB。
// POS: storage 包的数据库连接入口；migration 必须显式使用无外键连接。
package storage

import (
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/config"

	_ "github.com/jackc/pgx/v5/stdlib"
	_ "modernc.org/sqlite"
)

// OpenDB 打开当前配置对应的数据库连接。
func OpenDB(cfg config.Config) (*sql.DB, error) {
	return openDB(cfg, true)
}

// OpenMigrationDB 打开允许 migration 自行切换 SQLite 外键状态的数据库连接。
func OpenMigrationDB(cfg config.Config) (*sql.DB, error) {
	return openDB(cfg, false)
}

func openDB(cfg config.Config, enforceForeignKeys bool) (*sql.DB, error) {
	driver := NormalizeSQLDriver(cfg.DatabaseDriver)
	dsn := NormalizeDatabaseURL(cfg.DatabaseURL)

	var applyDefaultWAL bool
	// SQLite 场景需要提前创建父目录，否则第一次启动会直接报错。
	if IsSQLiteSQLDriver(driver) {
		if err := ensureParentDir(dsn); err != nil {
			return nil, err
		}
		var err error
		dsn, applyDefaultWAL, err = sqliteConnectionDSN(dsn, enforceForeignKeys)
		if err != nil {
			return nil, err
		}
	}

	db, err := sql.Open(driver, dsn)
	if err != nil {
		return nil, err
	}
	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := configureConnectionPool(db, driver, enforceForeignKeys, applyDefaultWAL); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

func configureConnectionPool(db *sql.DB, driver string, enforceForeignKeys bool, applyDefaultWAL bool) error {
	if IsSQLiteSQLDriver(driver) {
		// SQLite 只有单写者，收敛连接数能避免多连接写入互相抢锁。
		db.SetMaxOpenConns(1)
		db.SetMaxIdleConns(1)
		if applyDefaultWAL {
			// modernc.org/sqlite 会把 DSN 中的 _pragma 按字典序执行（除 busy_timeout 外），
			// 若把 journal_mode(WAL) 放进 DSN，它会排在 page_size 之前并提前初始化页头，导致显式建库选项被忽略。
			// 在连接已执行完所有 DSN pragma 后再启用 WAL；WAL 持久化在库头中，单连接池与后续重连都会保持生效。
			var mode string
			if err := db.QueryRow("PRAGMA journal_mode=WAL").Scan(&mode); err != nil {
				return fmt.Errorf("enable sqlite wal journal_mode: %w", err)
			}
		}
		var foreignKeys int
		if err := db.QueryRow("PRAGMA foreign_keys").Scan(&foreignKeys); err != nil {
			return fmt.Errorf("read sqlite foreign_keys: %w", err)
		}
		expected := 0
		if enforceForeignKeys {
			expected = 1
		}
		if foreignKeys != expected {
			return fmt.Errorf("sqlite foreign_keys = %d, want %d", foreignKeys, expected)
		}
		return nil
	}
	db.SetMaxOpenConns(25)
	db.SetMaxIdleConns(5)
	db.SetConnMaxIdleTime(5 * time.Minute)
	db.SetConnMaxLifetime(30 * time.Minute)
	return nil
}

func sqliteConnectionDSN(dsn string, enforceForeignKeys bool) (string, bool, error) {
	base, rawQuery, _ := strings.Cut(dsn, "?")
	values, err := url.ParseQuery(rawQuery)
	if err != nil {
		return "", false, fmt.Errorf("parse sqlite DSN query: %w", err)
	}
	pragmas := values["_pragma"][:0]
	applyDefaultWAL := true
	synchronous := sqliteDefaultSynchronous
	cacheSize := sqliteDefaultCacheSize
	for _, pragma := range values["_pragma"] {
		switch sqlitePragmaName(pragma) {
		case "busy_timeout", "foreign_keys":
			continue
		case "journal_mode":
			applyDefaultWAL = false
		case "synchronous":
			synchronous = ""
		case "cache_size":
			cacheSize = ""
		}
		pragmas = append(pragmas, pragma)
	}
	if synchronous != "" {
		pragmas = append(pragmas, synchronous)
	}
	if cacheSize != "" {
		pragmas = append(pragmas, cacheSize)
	}
	foreignKeys := "foreign_keys(0)"
	if enforceForeignKeys {
		foreignKeys = "foreign_keys(1)"
	}
	// Mutation repositories perform an idempotency read before their first
	// write. Deferred SQLite transactions can lose that read-to-write upgrade
	// with SQLITE_BUSY_SNAPSHOT, which intentionally bypasses busy_timeout.
	// Reserving the single-writer slot at BeginTx keeps that transaction atomic;
	// busy_timeout then applies while competing writers are still ahead of it.
	values.Set("_txlock", "immediate")
	values["_pragma"] = append(pragmas, "busy_timeout(5000)", foreignKeys)
	return base + "?" + values.Encode(), applyDefaultWAL, nil
}

const (
	// sqliteDefaultSynchronous 在 WAL 下仍默认 FULL：每次提交都落盘，断电或系统崩溃后已提交的
	// 回执、revision 与 durable ACK 不会回滚，避免重启后重放已完成的副作用（见 failure-recovery-spec）。
	// NORMAL 只在 DSN 显式给出 synchronous 时使用。
	sqliteDefaultSynchronous = "synchronous(FULL)"

	// sqliteDefaultCacheSize 把单连接页缓存从 SQLite 默认 2 MiB 提到 16 MiB（按需分配的上限）。
	// 既覆盖常见长历史 WorkGraph 读取工作集，也避免桌面端常驻 64 MiB 页缓存迟迟不回落；
	// DSN 显式给出 cache_size 时尊重配置。
	sqliteDefaultCacheSize = "cache_size(-16384)"
)

func sqlitePragmaName(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	if index := strings.IndexAny(value, "(= \t"); index >= 0 {
		value = value[:index]
	}
	if schema, name, ok := strings.Cut(value, "."); ok && strings.TrimSpace(schema) == "main" {
		return strings.TrimSpace(name)
	}
	return value
}

func ensureParentDir(path string) error {
	path, _, _ = strings.Cut(path, "?")
	normalized := strings.TrimSpace(path)
	if normalized == "" || normalized == ":memory:" {
		return nil
	}
	parent := filepath.Dir(normalized)
	if parent == "." || parent == "/" {
		return nil
	}
	if err := os.MkdirAll(parent, 0o700); err != nil {
		return fmt.Errorf("create sqlite parent dir: %w", err)
	}
	return nil
}
