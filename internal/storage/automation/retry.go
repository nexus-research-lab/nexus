package automation

import (
	"context"
	"database/sql"
	"time"

	"github.com/nexus-research-lab/nexus/internal/storage"
)

const (
	automationWriteRetryAttempts = 4
	automationWriteRetryDelay    = 50 * time.Millisecond
)

func retrySQLite[T any](ctx context.Context, r *Repository, fn func() (T, error)) (T, error) {
	return storage.WithSQLiteRetryValue(ctx, r.dialect, automationWriteRetryAttempts, automationWriteRetryDelay, fn)
}

func (r *Repository) execWithRetry(ctx context.Context, query string, args ...any) (sql.Result, error) {
	rebound := r.dialect.Rebind(query)
	return retrySQLite(ctx, r, func() (sql.Result, error) {
		return r.db.ExecContext(ctx, rebound, args...)
	})
}

func (r *Repository) execAffectedWithRetry(ctx context.Context, query string, args ...any) (int64, error) {
	result, err := r.execWithRetry(ctx, query, args...)
	if err != nil {
		return 0, err
	}
	return result.RowsAffected()
}

func isSQLiteLockedError(err error) bool {
	return storage.IsSQLiteLockedError(err)
}
