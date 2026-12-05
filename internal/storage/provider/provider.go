// INPUT: Provider 可见域、主记录与期望聚合版本。
// OUTPUT: Provider 行读取、创建，以及统一进入 Mutation 的主记录写入。
// POS: provider 表仓储入口；现有聚合写入必须经过 configuration_version CAS。
package provider

import (
	"context"
	"database/sql"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/storage"
)

const providerSelectSQL = `SELECT
    id, COALESCE(owner_user_id, ''), visibility, provider_kind, provider,
    preset_key, api_format, display_name, auth_token, base_url, models_path,
    enabled, last_test_status, last_test_error, last_test_at,
    configuration_version, created_at, updated_at
FROM provider`

func (r *Repository) ListVisible(ctx context.Context, ownerUserID string) ([]Entity, error) {
	return storage.QueryAll(ctx, r.db, r.dialect, providerSelectSQL+`
WHERE visibility = 'public' OR (visibility = 'private' AND owner_user_id = ?)
ORDER BY CASE WHEN visibility = 'private' THEN 0 ELSE 1 END, created_at ASC, provider ASC`,
		scanEntity, strings.TrimSpace(ownerUserID),
	)
}

// ListPrivate 只返回当前 owner 自己管理的私有 Provider。
func (r *Repository) ListPrivate(ctx context.Context, ownerUserID string) ([]Entity, error) {
	return storage.QueryAll(ctx, r.db, r.dialect, providerSelectSQL+`
WHERE visibility = 'private' AND owner_user_id = ?
ORDER BY created_at ASC, provider ASC`,
		scanEntity, strings.TrimSpace(ownerUserID),
	)
}

func (r *Repository) ListPublic(ctx context.Context) ([]Entity, error) {
	return storage.QueryAll(ctx, r.db, r.dialect, providerSelectSQL+`
WHERE visibility = 'public' ORDER BY created_at ASC, provider ASC`, scanEntity)
}

func (r *Repository) GetVisibleByProvider(ctx context.Context, ownerUserID string, provider string) (*Entity, error) {
	return storage.QueryOne(ctx, r.db, r.dialect, providerSelectSQL+`
WHERE provider = ? AND (visibility = 'public' OR (visibility = 'private' AND owner_user_id = ?))
ORDER BY CASE WHEN visibility = 'private' THEN 0 ELSE 1 END LIMIT 1`,
		scanEntity, strings.TrimSpace(provider), strings.TrimSpace(ownerUserID),
	)
}

func (r *Repository) GetScopedByProvider(ctx context.Context, visibility, ownerUserID, provider string) (*Entity, error) {
	vis := strings.TrimSpace(visibility)
	args := []any{strings.TrimSpace(provider), vis}
	ownerClause := "owner_user_id IS NULL"
	if vis == VisibilityPrivate {
		args = append(args, strings.TrimSpace(ownerUserID))
		ownerClause = "owner_user_id = ?"
	}
	return storage.QueryOne(ctx, r.db, r.dialect, providerSelectSQL+`
WHERE provider = ? AND visibility = ? AND `+ownerClause+` LIMIT 1`, scanEntity, args...)
}

func (r *Repository) Create(ctx context.Context, item Entity) error {
	result, err := storage.Exec(ctx, r.db, r.dialect, `
INSERT INTO provider (
    id, owner_user_id, visibility, provider_kind, provider, preset_key, api_format, display_name,
    auth_token, base_url, models_path, enabled, last_test_status, last_test_error,
    last_test_at, configuration_version, created_at, updated_at
) VALUES (`+storage.Placeholders(18)+`)`,
		item.ID, nullableOwnerUserID(item), item.Visibility, item.ProviderKind, item.Provider,
		item.PresetKey, item.APIFormat, item.DisplayName, item.AuthToken, item.BaseURL,
		item.ModelsPath, item.Enabled, item.LastTestStatus, item.LastTestError, item.LastTestAt,
		normalizedConfigurationVersion(item.ConfigurationVersion), item.CreatedAt.UTC(), item.UpdatedAt.UTC(),
	)
	return requireAffected(result, err, 1, nil)
}

func (r *Repository) withLatestProviderMutation(ctx context.Context, providerID string, apply func(*Mutation) error) error {
	version, err := r.configurationVersionByID(ctx, providerID)
	if err != nil {
		return err
	}
	_, err = r.WithProviderMutation(ctx, providerID, version, apply)
	return err
}

func (r *Repository) Update(ctx context.Context, item Entity) error {
	return r.withLatestProviderMutation(ctx, item.ID, func(m *Mutation) error { return m.UpdateProvider(ctx, item) })
}

func (r *Repository) Delete(ctx context.Context, id string) error {
	return r.withLatestProviderMutation(ctx, id, func(m *Mutation) error { return m.DeleteProvider(ctx) })
}

func (r *Repository) UpdateTestState(ctx context.Context, item Entity) error {
	return r.withLatestProviderMutation(ctx, item.ID, func(m *Mutation) error { return m.UpdateTestState(ctx, item) })
}

func (r *Repository) configurationVersionByID(ctx context.Context, id string) (int64, error) {
	var version int64
	err := r.db.QueryRowContext(ctx, r.dialect.Rebind(`SELECT configuration_version FROM provider WHERE id = ?`), strings.TrimSpace(id)).Scan(&version)
	if err == sql.ErrNoRows {
		return 0, ErrProviderNotFound
	}
	return version, err
}
