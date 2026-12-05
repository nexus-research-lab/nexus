// Package storage 提供跨仓储复用的 SQL 执行、事务、重试与可空值转换原语。
package storage

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// Queryer 统一 *sql.DB 与 *sql.Tx 的读查询接口。
type Queryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// Executor 统一 *sql.DB 与 *sql.Tx 的写执行接口。
type Executor interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// DBTX 同时满足读查询与写执行，用于兼容 *sql.DB 与 *sql.Tx。
type DBTX interface {
	Queryer
	Executor
}

// RowScanner 抽象 *sql.Row 与 *sql.Rows 的公共扫描方法（使用类型别名以直接兼容匿名 scanner 签名）。
type RowScanner = interface {
	Scan(dest ...any) error
}

// QueryAll 执行列表查询并自动按方言重绑占位符、关闭游标与检查 rows.Err。
func QueryAll[T any](
	ctx context.Context,
	queryer Queryer,
	dialect SQLDialect,
	query string,
	scan func(RowScanner) (T, error),
	args ...any,
) ([]T, error) {
	rows, err := queryer.QueryContext(ctx, dialect.Rebind(query), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]T, 0)
	for rows.Next() {
		item, scanErr := scan(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

// QueryOne 执行单行查询并自动按方言重绑占位符；无结果时返回 (nil, nil)。
func QueryOne[T any](
	ctx context.Context,
	queryer Queryer,
	dialect SQLDialect,
	query string,
	scan func(RowScanner) (T, error),
	args ...any,
) (*T, error) {
	item, err := scan(queryer.QueryRowContext(ctx, dialect.Rebind(query), args...))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &item, nil
}

// Exec 按方言重绑占位符后执行写语句。
func Exec(ctx context.Context, executor Executor, dialect SQLDialect, query string, args ...any) (sql.Result, error) {
	return executor.ExecContext(ctx, dialect.Rebind(query), args...)
}

// ExecOnly 按方言重绑占位符后执行写语句，忽略 sql.Result 仅返回错误。
func ExecOnly(ctx context.Context, executor Executor, dialect SQLDialect, query string, args ...any) error {
	_, err := executor.ExecContext(ctx, dialect.Rebind(query), args...)
	return err
}

// ExecAffected 执行写语句并返回受影响行数。
func ExecAffected(ctx context.Context, executor Executor, dialect SQLDialect, query string, args ...any) (int64, error) {
	result, err := executor.ExecContext(ctx, dialect.Rebind(query), args...)
	if err != nil {
		return 0, err
	}
	return result.RowsAffected()
}

// WithTx 在独立事务中执行回调，失败或 panic 时自动回滚，成功时提交。
func WithTx(ctx context.Context, db *sql.DB, fn func(*sql.Tx) error) error {
	_, err := WithTxValue(ctx, db, func(tx *sql.Tx) (struct{}, error) {
		return struct{}{}, fn(tx)
	})
	return err
}

// WithTxValue 在独立事务中执行带返回值的回调，失败或 panic 时自动回滚，成功时提交。
func WithTxValue[T any](ctx context.Context, db *sql.DB, fn func(*sql.Tx) (T, error)) (T, error) {
	return WithTxOptionsValue(ctx, db, nil, fn)
}

// WithTxOptionsValue 按指定事务选项在独立事务中执行带返回值的回调。
func WithTxOptionsValue[T any](ctx context.Context, db *sql.DB, opts *sql.TxOptions, fn func(*sql.Tx) (T, error)) (T, error) {
	var zero T
	tx, err := db.BeginTx(ctx, opts)
	if err != nil {
		return zero, err
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback()
		}
	}()
	value, err := fn(tx)
	if err != nil {
		return zero, err
	}
	if err := tx.Commit(); err != nil {
		return zero, err
	}
	committed = true
	return value, nil
}

// IsSQLiteLockedError 判断错误是否来自 SQLite 写锁竞争（busy/locked）。
func IsSQLiteLockedError(err error) bool {
	if err == nil {
		return false
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "database is locked") ||
		strings.Contains(lower, "database table is locked") ||
		strings.Contains(lower, "sqlite_busy")
}

// WithSQLiteRetry 在 SQLite 写锁竞争时按线性退避重试；PostgreSQL 直接执行一次。
func WithSQLiteRetry(ctx context.Context, dialect SQLDialect, attempts int, baseDelay time.Duration, fn func() error) error {
	_, err := WithSQLiteRetryValue(ctx, dialect, attempts, baseDelay, func() (struct{}, error) {
		return struct{}{}, fn()
	})
	return err
}

// WithSQLiteRetryValue 在 SQLite 写锁竞争时按线性退避重试并返回结果；PostgreSQL 直接执行一次。
func WithSQLiteRetryValue[T any](
	ctx context.Context,
	dialect SQLDialect,
	attempts int,
	baseDelay time.Duration,
	fn func() (T, error),
) (T, error) {
	if dialect.IsPostgres() || attempts <= 1 {
		return fn()
	}
	var zero T
	var lastErr error
	for attempt := 0; attempt < attempts; attempt++ {
		value, err := fn()
		if err == nil {
			return value, nil
		}
		if !IsSQLiteLockedError(err) || attempt == attempts-1 {
			return zero, err
		}
		lastErr = err
		timer := time.NewTimer(baseDelay * time.Duration(attempt+1))
		select {
		case <-ctx.Done():
			timer.Stop()
			return zero, ctx.Err()
		case <-timer.C:
		}
	}
	return zero, lastErr
}

// NullString 把空白字符串转为 SQL NULL，非空时返回裁剪后的字符串。
func NullString(value string) any {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return nil
	}
	return trimmed
}

// NullStringPointer 把 nil 或空白指针转为 SQL NULL。
func NullStringPointer(value *string) any {
	if value == nil {
		return nil
	}
	return NullString(*value)
}

// NullStringValue 把 sql.NullString 解包为空串或原值。
func NullStringValue(value sql.NullString) string {
	if !value.Valid {
		return ""
	}
	return value.String
}

// NullStringToPointer 把 sql.NullString 解包为可空指针（空串仍视作 nil）。
func NullStringToPointer(value sql.NullString) *string {
	if !value.Valid || strings.TrimSpace(value.String) == "" {
		return nil
	}
	result := value.String
	return &result
}

// NullInt64Pointer 把可空 *int64 转为 SQL 参数值。
func NullInt64Pointer(value *int64) any {
	if value == nil {
		return nil
	}
	return *value
}

// NullInt64ToPointer 把 sql.NullInt64 解包为 *int64。
func NullInt64ToPointer(value sql.NullInt64) *int64 {
	if !value.Valid {
		return nil
	}
	result := value.Int64
	return &result
}

// NullTime 把可空 *time.Time 转为 UTC 时间或 SQL NULL。
func NullTime(value *time.Time) any {
	if value == nil || value.IsZero() {
		return nil
	}
	return value.UTC()
}

// NullTimePointer 把 sql.NullTime 解包为 UTC *time.Time。
func NullTimePointer(value sql.NullTime) *time.Time {
	if !value.Valid {
		return nil
	}
	result := value.Time.UTC()
	return &result
}
