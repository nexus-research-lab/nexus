// INPUT: Provider 聚合标识、模型卡与默认模型目标。
// OUTPUT: 模型快照读取，以及统一进入 configuration_version CAS 事务的模型写入。
// POS: Provider 模型持久化入口；禁止绕过 Mutation 直接改写 provider_models。
package provider

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/storage"
)

const providerModelSelectSQL = `SELECT
    id, provider_id, model_id, display_name, category, enabled, is_default,
    capabilities_auto_json, capabilities_override_json, context_window,
    max_output_tokens, provider_options_json, last_seen_at, created_at, updated_at
FROM provider_models`

func (r *Repository) ListModelsByProviderID(ctx context.Context, providerID string) ([]ModelEntity, error) {
	models, err := r.ListModelsByProviderIDs(ctx, []string{providerID})
	if err != nil {
		return nil, err
	}
	return models[strings.TrimSpace(providerID)], nil
}

// ListModelsByProviderIDs 一次读取多个 Provider 的模型快照，组内顺序与单个读取一致。
func (r *Repository) ListModelsByProviderIDs(ctx context.Context, providerIDs []string) (map[string][]ModelEntity, error) {
	ids := uniqueNonEmptyStrings(providerIDs)
	result := make(map[string][]ModelEntity, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	args := make([]any, 0, len(ids))
	for _, id := range ids {
		args = append(args, id)
	}
	items, err := storage.QueryAll(ctx, r.db, r.dialect, providerModelSelectSQL+`
WHERE provider_id IN (`+storage.Placeholders(len(ids))+`)
ORDER BY provider_id, enabled DESC, is_default DESC, display_name ASC, model_id ASC`, scanModelEntity, args...)
	if err != nil {
		return nil, err
	}
	for _, item := range items {
		result[item.ProviderID] = append(result[item.ProviderID], item)
	}
	return result, nil
}

func (r *Repository) GetModel(ctx context.Context, providerID string, modelID string) (*ModelEntity, error) {
	return storage.QueryOne(ctx, r.db, r.dialect, providerModelSelectSQL+`
WHERE provider_id = ? AND model_id = ? LIMIT 1`, scanModelEntity, strings.TrimSpace(providerID), strings.TrimSpace(modelID))
}

func (r *Repository) UpsertModels(ctx context.Context, items []ModelEntity) error {
	if len(items) == 0 {
		return nil
	}
	providerID := strings.TrimSpace(items[0].ProviderID)
	for _, item := range items[1:] {
		if strings.TrimSpace(item.ProviderID) != providerID {
			return errors.New("一次模型写入只能属于一个 Provider")
		}
	}
	return r.withLatestProviderMutation(ctx, providerID, func(m *Mutation) error { return m.UpsertModels(ctx, items) })
}

func (r *Repository) UpdateModel(ctx context.Context, item ModelEntity) error {
	return r.withLatestProviderMutation(ctx, item.ProviderID, func(m *Mutation) error { return m.UpdateModel(ctx, item) })
}

func (r *Repository) UpdateDefaultModel(ctx context.Context, providerID, modelID string, updatedAt time.Time) error {
	return r.withLatestProviderMutation(ctx, providerID, func(m *Mutation) error { return m.UpdateDefaultModel(ctx, modelID, updatedAt) })
}
