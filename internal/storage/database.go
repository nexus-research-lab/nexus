// INPUT: 数据库驱动、连接 URL 与 SQLite 运行/迁移连接语义。
// OUTPUT: 带连接池约束、immediate transaction、busy timeout、WAL/NORMAL 默认策略与运行期外键保护的 sql.DB。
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

	// SQLite 场景需要提前创建父目录，否则第一次启动会直接报错。
	if IsSQLiteSQLDriver(driver) {
		if err := ensureParentDir(dsn); err != nil {
			return nil, err
		}
		var err error
		dsn, err = sqliteConnectionDSN(dsn, enforceForeignKeys)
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
	if err := configureConnectionPool(db, driver, enforceForeignKeys); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

func configureConnectionPool(db *sql.DB, driver string, enforceForeignKeys bool) error {
	if IsSQLiteSQLDriver(driver) {
		// SQLite 只有单写者，收敛连接数能避免多连接写入互相抢锁。
		db.SetMaxOpenConns(1)
		db.SetMaxIdleConns(1)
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

func sqliteConnectionDSN(dsn string, enforceForeignKeys bool) (string, error) {
	base, rawQuery, _ := strings.Cut(dsn, "?")
	values, err := url.ParseQuery(rawQuery)
	if err != nil {
		return "", fmt.Errorf("parse sqlite DSN query: %w", err)
	}
	userPragmas := make([]string, 0, len(values["_pragma"]))
	journalMode := sqliteDefaultJournalMode
	synchronous := sqliteDefaultSynchronous
	cacheSize := sqliteDefaultCacheSize
	for _, pragma := range values["_pragma"] {
		switch sqlitePragmaName(pragma) {
		case "busy_timeout", "foreign_keys":
			continue
		case "journal_mode":
			journalMode = ""
		case "synchronous":
			synchronous = ""
		case "cache_size":
			cacheSize = ""
		}
		userPragmas = append(userPragmas, pragma)
	}
	foreignKeys := "foreign_keys(0)"
	if enforceForeignKeys {
		foreignKeys = "foreign_keys(1)"
	}
	// busy_timeout 必须排在 journal_mode 之前：多连接同时打开同一库时，
	// PRAGMA journal_mode(WAL) 可能需要等待锁，先设 busy_timeout 避免立刻返回 SQLITE_BUSY。
	pragmas := make([]string, 0, 5+len(userPragmas))
	pragmas = append(pragmas, "busy_timeout(5000)", foreignKeys)
	if journalMode != "" {
		pragmas = append(pragmas, journalMode)
	}
	if synchronous != "" {
		pragmas = append(pragmas, synchronous)
	}
	if cacheSize != "" {
		pragmas = append(pragmas, cacheSize)
	}
	pragmas = append(pragmas, userPragmas...)
	// Mutation repositories perform an idempotency read before their first
	// write. Deferred SQLite transactions can lose that read-to-write upgrade
	// with SQLITE_BUSY_SNAPSHOT, which intentionally bypasses busy_timeout.
	// Reserving the single-writer slot at BeginTx keeps that transaction atomic;
	// busy_timeout then applies while competing writers are still ahead of it.
	values.Set("_txlock", "immediate")
	values["_pragma"] = pragmas
	return base + "?" + values.Encode(), nil
}

const (
	// sqliteDefaultJournalMode 默认启用 WAL，避免回滚日志模式在每次事务提交时创建/删除日志并强制刷盘
	// （在 Windows NTFS 上会显著放大写事务与冷启动迁移耗时）；DSN 显式给出 journal_mode 时尊重配置。
	sqliteDefaultJournalMode = "journal_mode(WAL)"

	// sqliteDefaultSynchronous 配合 WAL 默认使用 NORMAL，保持崩溃一致并避免每事务 fsync，
	// 与 workspace/conversation_history.go 一致；DSN 显式给出 synchronous 时尊重配置。
	sqliteDefaultSynchronous = "synchronous(NORMAL)"

	// sqliteDefaultCacheSize 把单连接页缓存从 SQLite 默认 2 MiB 提到 64 MiB（按需分配的上限）。
	// 连接池固定单连接，长历史 WorkGraph 读取的工作集远超 2 MiB，默认缓存会在同一次读取内反复换页；
	// DSN 显式给出 cache_size 时尊重配置。
	sqliteDefaultCacheSize = "cache_size(-65536)"
)

func sqlitePragmaName(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	if index := strings.IndexAny(value, "(= \t"); index >= 0 {
		return value[:index]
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
