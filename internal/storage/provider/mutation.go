// INPUT: Provider ID、expected configuration_version 与一次聚合内的 Provider/model/runtime 写入。
// OUTPUT: 单事务 CAS、精确 RowsAffected、单调版本推进与原子提交/回滚。
// POS: Provider、模型、默认选择、测试状态和强制删除重分配的共享事务边界。
package provider

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/storage"
)

const sameScopeProviderSubquery = `
SELECT candidate.id
FROM provider candidate
JOIN provider target ON target.id = ?
WHERE candidate.provider_kind = target.provider_kind
  AND (
      (target.visibility = 'public' AND candidate.visibility = 'public')
      OR (target.visibility = 'private' AND candidate.visibility = 'private' AND candidate.owner_user_id = target.owner_user_id)
  )`

// Mutation 是已经通过 Provider configuration_version CAS 的数据库事务。
type Mutation struct {
	repository *Repository
	tx         *sql.Tx
	providerID string
	version    int64
}

func (m *Mutation) exec(ctx context.Context, query string, args ...any) (sql.Result, error) {
	return storage.Exec(ctx, m.tx, m.repository.dialect, query, args...)
}

func (m *Mutation) queryRow(ctx context.Context, query string, args ...any) *sql.Row {
	return m.tx.QueryRowContext(ctx, m.repository.dialect.Rebind(query), args...)
}

// WithProviderMutation 在一个事务内先推进 Provider 版本，再执行聚合写入。
func (r *Repository) WithProviderMutation(ctx context.Context, providerID string, expectedVersion int64, apply func(*Mutation) error) (int64, error) {
	mutation, err := r.beginProviderMutation(ctx, providerID, expectedVersion)
	if err != nil {
		return 0, err
	}
	defer func() { _ = mutation.tx.Rollback() }()
	if err = apply(mutation); err != nil {
		return 0, rollbackProviderMutation(mutation.tx, err)
	}
	if err = mutation.tx.Commit(); err != nil {
		return 0, err
	}
	return mutation.version, nil
}

func (r *Repository) beginProviderMutation(ctx context.Context, providerID string, expectedVersion int64) (*Mutation, error) {
	providerID = strings.TrimSpace(providerID)
	if providerID == "" {
		return nil, ErrProviderNotFound
	}
	if expectedVersion <= 0 {
		return nil, fmt.Errorf("expected provider configuration_version 必须大于 0")
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, errors.Join(ErrMutationNotApplied, err)
	}
	affected, err := storage.ExecAffected(ctx, tx, r.dialect, `
UPDATE provider
SET configuration_version = configuration_version + 1, updated_at = `+r.currentTimestamp()+`
WHERE id = ? AND configuration_version = ?`, providerID, expectedVersion)
	if err != nil {
		return nil, rollbackProviderMutation(tx, err)
	}
	if affected != 1 {
		var currentVersion int64
		queryErr := tx.QueryRowContext(ctx, r.dialect.Rebind(`SELECT configuration_version FROM provider WHERE id = ?`), providerID).Scan(&currentVersion)
		if rollbackErr := tx.Rollback(); rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
			return nil, errors.Join(queryErr, rollbackErr)
		}
		if queryErr == sql.ErrNoRows {
			return nil, ErrProviderNotFound
		}
		if queryErr != nil {
			return nil, queryErr
		}
		return nil, fmt.Errorf("%w: expected=%d current=%d", ErrConfigurationVersionConflict, expectedVersion, currentVersion)
	}
	return &Mutation{repository: r, tx: tx, providerID: providerID, version: expectedVersion + 1}, nil
}

func rollbackProviderMutation(tx *sql.Tx, cause error) error {
	if tx == nil {
		return errors.Join(ErrMutationNotApplied, cause)
	}
	if rollbackErr := tx.Rollback(); rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
		return errors.Join(cause, rollbackErr)
	}
	return errors.Join(ErrMutationNotApplied, cause)
}

// Version 返回本事务提交后的 Provider configuration_version。
func (m *Mutation) Version() int64 { return m.version }

// UpdateProvider 写入 Provider 主记录；版本已由事务入口推进。
func (m *Mutation) UpdateProvider(ctx context.Context, item Entity) error {
	result, err := m.exec(ctx, `
UPDATE provider
SET display_name = ?, auth_token = ?, base_url = ?, models_path = ?, enabled = ?,
    preset_key = ?, api_format = ?, provider_kind = ?, updated_at = ?
WHERE id = ?`,
		item.DisplayName, item.AuthToken, item.BaseURL, item.ModelsPath, item.Enabled,
		item.PresetKey, item.APIFormat, item.ProviderKind, item.UpdatedAt.UTC(), m.providerID)
	return requireAffected(result, err, 1, ErrProviderNotFound)
}

// ListModels 读取事务内目标 Provider 的模型快照。
func (m *Mutation) ListModels(ctx context.Context) ([]ModelEntity, error) {
	return storage.QueryAll(ctx, m.tx, m.repository.dialect,
		providerModelSelectSQL+` WHERE provider_id = ? ORDER BY enabled DESC, is_default DESC, display_name ASC, model_id ASC`,
		scanModelEntity, m.providerID)
}

// GetModel 读取事务内目标模型。
func (m *Mutation) GetModel(ctx context.Context, modelID string) (*ModelEntity, error) {
	return storage.QueryOne(ctx, m.tx, m.repository.dialect,
		providerModelSelectSQL+` WHERE provider_id = ? AND model_id = ? LIMIT 1`,
		scanModelEntity, m.providerID, strings.TrimSpace(modelID))
}

// UpsertModels 合并远端或手工模型卡，且只允许写当前 Provider。
func (m *Mutation) UpsertModels(ctx context.Context, items []ModelEntity) error {
	for _, item := range items {
		if strings.TrimSpace(item.ProviderID) != m.providerID {
			return fmt.Errorf("模型 %s 不属于当前 Provider", item.ModelID)
		}
		result, err := m.exec(ctx, `
INSERT INTO provider_models (
    id, provider_id, model_id, display_name, category, enabled,
    is_default, capabilities_auto_json, capabilities_override_json, context_window,
    max_output_tokens, provider_options_json, last_seen_at, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (provider_id, model_id) DO UPDATE SET
    display_name = excluded.display_name, category = excluded.category,
    capabilities_auto_json = excluded.capabilities_auto_json,
    context_window = excluded.context_window, max_output_tokens = excluded.max_output_tokens,
    last_seen_at = excluded.last_seen_at, updated_at = excluded.updated_at`,
			item.ID, m.providerID, item.ModelID, item.DisplayName, item.Category, item.Enabled,
			item.IsDefault, item.CapabilitiesAutoJSON, item.CapabilitiesOverrideJSON, item.ContextWindow,
			item.MaxOutputTokens, item.ProviderOptionsJSON, item.LastSeenAt.UTC(), item.CreatedAt.UTC(), item.UpdatedAt.UTC())
		if err = requireAffected(result, err, 1, nil); err != nil {
			return err
		}
	}
	return nil
}

// UpdateModel 更新已存在模型卡，并对不存在返回稳定错误。
func (m *Mutation) UpdateModel(ctx context.Context, item ModelEntity) error {
	if strings.TrimSpace(item.ProviderID) != m.providerID {
		return ErrModelNotFound
	}
	result, err := m.exec(ctx, `
UPDATE provider_models
SET model_id = ?, display_name = ?, enabled = ?, is_default = ?,
    capabilities_override_json = ?, context_window = ?, max_output_tokens = ?,
    provider_options_json = ?, updated_at = ?
WHERE id = ? AND provider_id = ?`,
		item.ModelID, item.DisplayName, item.Enabled, item.IsDefault,
		item.CapabilitiesOverrideJSON, item.ContextWindow, item.MaxOutputTokens,
		item.ProviderOptionsJSON, item.UpdatedAt.UTC(), item.ID, m.providerID)
	return requireAffected(result, err, 1, ErrModelNotFound)
}

// DeleteModel 删除当前 Provider 下的指定模型卡。
func (m *Mutation) DeleteModel(ctx context.Context, item ModelEntity) error {
	if strings.TrimSpace(item.ProviderID) != m.providerID {
		return ErrModelNotFound
	}
	result, err := m.exec(ctx, `DELETE FROM provider_models WHERE id = ? AND provider_id = ?`, item.ID, m.providerID)
	return requireAffected(result, err, 1, ErrModelNotFound)
}

// HasDefaultModelInScope 判断目标 Provider 的 owner/public + provider_kind 范围是否已有默认模型。
func (m *Mutation) HasDefaultModelInScope(ctx context.Context) (bool, error) {
	var count int
	err := m.queryRow(ctx, `
SELECT COUNT(*) FROM provider_models model
WHERE model.enabled = `+m.repository.trueValue()+`
  AND model.is_default = `+m.repository.trueValue()+`
  AND model.provider_id IN (`+sameScopeProviderSubquery+`)`, m.providerID).Scan(&count)
	return count > 0, err
}

// UpdateDefaultModel 原子切换同 scope/provider_kind 的默认模型，并推进所有受影响 Provider 版本。
func (m *Mutation) UpdateDefaultModel(ctx context.Context, modelID string, updatedAt time.Time) error {
	modelID = strings.TrimSpace(modelID)
	if modelID == "" {
		return ErrModelNotFound
	}
	if _, err := m.exec(ctx, `
UPDATE provider
SET configuration_version = configuration_version + 1, updated_at = ?
WHERE id <> ?
  AND EXISTS (SELECT 1 FROM provider_models current_default WHERE current_default.provider_id = provider.id AND current_default.is_default = `+m.repository.trueValue()+`)
  AND id IN (`+sameScopeProviderSubquery+`)`, updatedAt.UTC(), m.providerID, m.providerID); err != nil {
		return err
	}
	if _, err := m.exec(ctx, `
UPDATE provider_models
SET is_default = `+m.repository.falseValue()+`, updated_at = ?
WHERE is_default = `+m.repository.trueValue()+` AND provider_id IN (`+sameScopeProviderSubquery+`)`,
		updatedAt.UTC(), m.providerID); err != nil {
		return err
	}
	result, err := m.exec(ctx, `
UPDATE provider_models
SET is_default = `+m.repository.trueValue()+`, enabled = `+m.repository.trueValue()+`, updated_at = ?
WHERE provider_id = ? AND model_id = ?`, updatedAt.UTC(), m.providerID, modelID)
	return requireAffected(result, err, 1, ErrModelNotFound)
}

// UpdateTestState 写入测试状态；版本已在事务入口推进。
func (m *Mutation) UpdateTestState(ctx context.Context, item Entity) error {
	result, err := m.exec(ctx, `
UPDATE provider SET last_test_status = ?, last_test_error = ?, last_test_at = ? WHERE id = ?`,
		item.LastTestStatus, item.LastTestError, item.LastTestAt, m.providerID)
	return requireAffected(result, err, 1, ErrProviderNotFound)
}

// RuntimeBindingCount 返回事务内所有状态仍引用当前 Provider 的 Agent 数。
func (m *Mutation) RuntimeBindingCount(ctx context.Context, item Entity) (int, error) {
	providerName := strings.TrimSpace(item.Provider)
	var query string
	var args []any
	if item.Visibility == VisibilityPublic {
		query = `
SELECT COUNT(*) FROM runtimes rt JOIN agents a ON a.id = rt.agent_id
WHERE COALESCE(NULLIF(TRIM(rt.provider), ''), '') = ?
  AND NOT EXISTS (
      SELECT 1 FROM provider private_provider
      WHERE private_provider.visibility = 'private' AND private_provider.owner_user_id = a.owner_user_id AND private_provider.provider = ?
  )`
		args = []any{providerName, providerName}
	} else {
		query = `
SELECT COUNT(*) FROM runtimes rt JOIN agents a ON a.id = rt.agent_id
WHERE a.owner_user_id = ? AND COALESCE(NULLIF(TRIM(rt.provider), ''), '') = ?`
		args = []any{item.OwnerUserID, providerName}
	}
	var count int
	return count, m.queryRow(ctx, query, args...).Scan(&count)
}

// ValidateRuntimeReplacement 在重分配前确认替代 Provider/model 仍存在且启用。
func (m *Mutation) ValidateRuntimeReplacement(ctx context.Context, replacementProviderID string, modelID string, expectedVersion int64) error {
	replacementProviderID = strings.TrimSpace(replacementProviderID)
	lockResult, err := m.exec(ctx, `
UPDATE provider SET configuration_version = configuration_version
WHERE id = ? AND id <> ? AND configuration_version = ?`, replacementProviderID, m.providerID, expectedVersion)
	if err = requireAffected(lockResult, err, 1, nil); err != nil {
		return fmt.Errorf("替代 Provider 已变化；请重新 plan 后重试: %w", err)
	}
	var count int
	err = m.queryRow(ctx, `
SELECT COUNT(*) FROM provider replacement
JOIN provider_models model ON model.provider_id = replacement.id
WHERE replacement.id = ? AND replacement.id <> ?
  AND replacement.enabled = `+m.repository.trueValue()+`
  AND replacement.configuration_version = ?
  AND model.model_id = ?
  AND model.enabled = `+m.repository.trueValue(),
		replacementProviderID, m.providerID, expectedVersion, strings.TrimSpace(modelID)).Scan(&count)
	if err != nil {
		return err
	}
	if count != 1 {
		return fmt.Errorf("替代 Provider/model 已变化；请重新 plan 后重试")
	}
	return nil
}

// ReplaceRuntimeProvider 原子重定向受影响 Agent，并推进各自 runtime_version。
func (m *Mutation) ReplaceRuntimeProvider(ctx context.Context, deleting Entity, newProvider string, newModel string) ([]string, error) {
	providerName := strings.TrimSpace(deleting.Provider)
	var query string
	var args []any
	if deleting.Visibility == VisibilityPublic {
		query = `
UPDATE runtimes SET provider = ?, model = ?, runtime_version = runtime_version + 1, updated_at = ` + m.repository.currentTimestamp() + `
WHERE COALESCE(NULLIF(TRIM(provider), ''), '') = ?
  AND agent_id IN (
      SELECT a.id FROM agents a
      WHERE NOT EXISTS (
          SELECT 1 FROM provider private_provider
          WHERE private_provider.visibility = 'private' AND private_provider.owner_user_id = a.owner_user_id AND private_provider.provider = ?
      )
  )
RETURNING agent_id`
		args = []any{strings.TrimSpace(newProvider), strings.TrimSpace(newModel), providerName, providerName}
	} else {
		query = `
UPDATE runtimes SET provider = ?, model = ?, runtime_version = runtime_version + 1, updated_at = ` + m.repository.currentTimestamp() + `
WHERE COALESCE(NULLIF(TRIM(provider), ''), '') = ?
  AND agent_id IN (SELECT id FROM agents WHERE owner_user_id = ?)
RETURNING agent_id`
		args = []any{strings.TrimSpace(newProvider), strings.TrimSpace(newModel), providerName, deleting.OwnerUserID}
	}
	rawIDs, err := storage.QueryAll(ctx, m.tx, m.repository.dialect, query, func(s storage.RowScanner) (string, error) {
		var id string
		return id, s.Scan(&id)
	}, args...)
	if err != nil {
		return nil, err
	}
	agentIDs := make([]string, 0, len(rawIDs))
	for _, id := range rawIDs {
		if id = strings.TrimSpace(id); id != "" {
			agentIDs = append(agentIDs, id)
		}
	}
	sort.Strings(agentIDs)
	return agentIDs, nil
}

// DeleteProvider 删除事务目标，并要求恰好删除一行。
func (m *Mutation) DeleteProvider(ctx context.Context) error {
	result, err := m.exec(ctx, `DELETE FROM provider WHERE id = ?`, m.providerID)
	return requireAffected(result, err, 1, ErrProviderNotFound)
}

func requireAffected(result sql.Result, err error, expected int64, zeroErr error) error {
	if err != nil {
		return err
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if affected == expected {
		return nil
	}
	if affected == 0 && zeroErr != nil {
		return zeroErr
	}
	return fmt.Errorf("unexpected rows affected: got=%d want=%d", affected, expected)
}
