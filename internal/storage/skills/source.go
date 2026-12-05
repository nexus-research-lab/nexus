// INPUT: owner-scoped source entity 与 DB/transaction executor。
// OUTPUT: 来源列表、详情、幂等初始化、upsert 与健康元数据写入。
// POS: Skill source SQL 的单一实现，Repository 与 CatalogMutation 共同复用。
package skills

import (
	"context"
	"database/sql"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/storage"
)

const skillSourceSelectSQL = `
SELECT owner_user_id, source_id, name, kind, url, trust, managed_by, auth_type,
       credentials_encrypted, enabled, sort_order,
       last_checked_at, last_error, created_at, updated_at
FROM skill_sources`

func (r *Repository) ListSources(ctx context.Context, ownerUserID string) ([]SourceEntity, error) {
	return storage.QueryAll(ctx, r.db, r.dialect, skillSourceSelectSQL+`
WHERE owner_user_id = ?
ORDER BY sort_order ASC, created_at ASC, name ASC`, scanSource, strings.TrimSpace(ownerUserID))
}

func (r *Repository) ListEnabledSources(ctx context.Context, ownerUserID string) ([]SourceEntity, error) {
	return storage.QueryAll(ctx, r.db, r.dialect, skillSourceSelectSQL+`
WHERE owner_user_id = ? AND enabled = `+r.dialect.TrueValue()+`
ORDER BY sort_order ASC, created_at ASC, name ASC`, scanSource, strings.TrimSpace(ownerUserID))
}

func (r *Repository) GetSource(ctx context.Context, ownerUserID string, sourceID string) (*SourceEntity, error) {
	return getSource(ctx, r.db, r.dialect, ownerUserID, sourceID)
}

func getSource(ctx context.Context, queryer storage.Queryer, dialect storage.SQLDialect, ownerUserID, sourceID string) (*SourceEntity, error) {
	return storage.QueryOne(ctx, queryer, dialect, skillSourceSelectSQL+`
WHERE owner_user_id = ? AND source_id = ?`, scanSource, strings.TrimSpace(ownerUserID), strings.TrimSpace(sourceID))
}

func (r *Repository) EnsureSource(ctx context.Context, item SourceEntity) error {
	return ensureSource(ctx, r.db, r.dialect, item)
}

func ensureSource(ctx context.Context, executor storage.Executor, dialect storage.SQLDialect, item SourceEntity) error {
	return storage.ExecOnly(ctx, executor, dialect, `
INSERT INTO skill_sources (
    owner_user_id, source_id, name, kind, url, trust, managed_by, auth_type,
    credentials_encrypted, enabled, sort_order, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT (owner_user_id, kind, url) DO NOTHING`,
		strings.TrimSpace(item.OwnerUserID),
		strings.TrimSpace(item.SourceID),
		strings.TrimSpace(item.Name),
		strings.TrimSpace(item.Kind),
		strings.TrimSpace(item.URL),
		strings.TrimSpace(item.Trust),
		strings.TrimSpace(item.ManagedBy),
		strings.TrimSpace(item.AuthType),
		strings.TrimSpace(item.CredentialsEncrypted),
		item.Enabled,
		item.SortOrder,
	)
}

func (r *Repository) UpsertSource(ctx context.Context, item SourceEntity) error {
	return upsertSource(ctx, r.db, r.dialect, item)
}

func upsertSource(ctx context.Context, executor storage.Executor, dialect storage.SQLDialect, item SourceEntity) error {
	return storage.ExecOnly(ctx, executor, dialect, `
INSERT INTO skill_sources (
    owner_user_id, source_id, name, kind, url, trust, managed_by, auth_type,
    credentials_encrypted, enabled, sort_order, last_error, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT (owner_user_id, source_id) DO UPDATE SET
    name = excluded.name,
    kind = excluded.kind,
    url = excluded.url,
    trust = excluded.trust,
    managed_by = excluded.managed_by,
    auth_type = excluded.auth_type,
    credentials_encrypted = excluded.credentials_encrypted,
    enabled = excluded.enabled,
    sort_order = excluded.sort_order,
    last_error = excluded.last_error,
    updated_at = CURRENT_TIMESTAMP`,
		sourceArgs(item)...,
	)
}

func (r *Repository) RecordSourceCheck(ctx context.Context, ownerUserID string, sourceID string, checkedAt time.Time, lastError string) error {
	return recordSourceCheck(ctx, r.db, r.dialect, ownerUserID, sourceID, checkedAt, lastError)
}

func recordSourceCheck(ctx context.Context, executor storage.Executor, dialect storage.SQLDialect, ownerUserID, sourceID string, checkedAt time.Time, lastError string) error {
	return storage.ExecOnly(ctx, executor, dialect,
		`UPDATE skill_sources SET last_checked_at = ?, last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE owner_user_id = ? AND source_id = ?`,
		checkedAt.UTC(), strings.TrimSpace(lastError), strings.TrimSpace(ownerUserID), strings.TrimSpace(sourceID),
	)
}

// DeleteSource 删除当前用户的一条 skill 来源。
func (r *Repository) DeleteSource(ctx context.Context, ownerUserID string, sourceID string) error {
	return storage.ExecOnly(ctx, r.db, r.dialect,
		`DELETE FROM skill_sources WHERE owner_user_id = ? AND source_id = ?`,
		strings.TrimSpace(ownerUserID), strings.TrimSpace(sourceID),
	)
}

func sourceArgs(item SourceEntity) []any {
	return []any{
		strings.TrimSpace(item.OwnerUserID),
		strings.TrimSpace(item.SourceID),
		strings.TrimSpace(item.Name),
		strings.TrimSpace(item.Kind),
		strings.TrimSpace(item.URL),
		strings.TrimSpace(item.Trust),
		strings.TrimSpace(item.ManagedBy),
		strings.TrimSpace(item.AuthType),
		strings.TrimSpace(item.CredentialsEncrypted),
		item.Enabled,
		item.SortOrder,
		strings.TrimSpace(item.LastError),
	}
}

func scanSource(row storage.RowScanner) (SourceEntity, error) {
	var item SourceEntity
	var lastChecked sql.NullTime
	if err := row.Scan(
		&item.OwnerUserID, &item.SourceID, &item.Name, &item.Kind, &item.URL,
		&item.Trust, &item.ManagedBy, &item.AuthType, &item.CredentialsEncrypted,
		&item.Enabled, &item.SortOrder, &lastChecked, &item.LastError,
		&item.CreatedAt, &item.UpdatedAt,
	); err != nil {
		return SourceEntity{}, err
	}
	if lastChecked.Valid {
		item.LastCheckedAt = &lastChecked.Time
	}
	return item, nil
}
