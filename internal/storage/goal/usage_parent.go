// INPUT: Room parent slot 的终态 usage、provider usage presence 与 durable root scope。
// OUTPUT: source-round 幂等 ledger、open scope 暂存、bound Goal exactly-once 归属与 unavailable 证据。
// POS: Room parent usage 跨 handoff/重启回补及最终 precision barrier 的 SQL 边界。
package goal

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

type goalUsageParentLedgerRow struct {
	usage              protocol.GoalUsage
	tokenUsageObserved bool
	usageAttributed    bool
	discarded          bool
	attributedGoalID   sql.NullString
}

// IsGoalUsageUnavailable 为上层 service 提供不反向依赖 storage 的稳定错误分类。
func (r *Repository) IsGoalUsageUnavailable(err error) bool {
	return errors.Is(err, ErrGoalUsageUnavailable)
}

// RecordUsageParentSnapshot 持久化一个 Room parent slot 的终态 usage。
func (r *Repository) RecordUsageParentSnapshot(
	ctx context.Context,
	snapshot protocol.GoalUsageParentSnapshot,
) (protocol.GoalUsageParentResult, error) {
	snapshot = normalizeGoalUsageParentSnapshot(snapshot)
	if err := validateGoalUsageParentSnapshot(snapshot); err != nil {
		return protocol.GoalUsageParentResult{}, err
	}
	return withGoalUsageScopeRetry(func() (protocol.GoalUsageParentResult, error) {
		return r.recordUsageParentSnapshotOnce(ctx, snapshot)
	})
}

func (r *Repository) recordUsageParentSnapshotOnce(
	ctx context.Context,
	snapshot protocol.GoalUsageParentSnapshot,
) (protocol.GoalUsageParentResult, error) {
	key := goalUsageScopeKey{
		ownerUserID:    snapshot.OwnerUserID,
		goalSessionKey: snapshot.GoalSessionKey,
		sourceKind:     protocol.GoalUsageSourceKindNXSTask,
		scopeRoundID:   snapshot.ScopeRoundID,
	}
	peeked, err := r.peekGoalUsageScope(ctx, key)
	if err != nil {
		return protocol.GoalUsageParentResult{}, err
	}
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (protocol.GoalUsageParentResult, error) {
		scoped, err := r.resolveLockedGoalUsageScope(ctx, tx, key, peeked, snapshot.GoalID, snapshot.ObservedAt, snapshot.EventID, false, true)
		if err != nil {
			return protocol.GoalUsageParentResult{}, err
		}
		if scoped.resolution.closed {
			return protocol.GoalUsageParentResult{TokenUsageUnavailable: !snapshot.TokenUsageObserved}, nil
		}
		if scoped.goal == nil {
			if _, err := r.insertGoalUsageParentLedger(ctx, tx, snapshot); err != nil {
				return protocol.GoalUsageParentResult{}, err
			}
			return protocol.GoalUsageParentResult{TokenUsageUnavailable: !snapshot.TokenUsageObserved}, nil
		}
		if scoped.resolution.excludesFromNowSnapshot(snapshot.ObservedAt) {
			if _, err := r.insertGoalUsageParentLedger(ctx, tx, snapshot); err != nil {
				return protocol.GoalUsageParentResult{}, err
			}
			if err := r.discardGoalUsageParentSnapshot(ctx, tx, snapshot); err != nil {
				return protocol.GoalUsageParentResult{}, err
			}
			return protocol.GoalUsageParentResult{}, nil
		}
		if _, err := r.insertGoalUsageParentLedger(ctx, tx, snapshot); err != nil {
			return protocol.GoalUsageParentResult{}, err
		}
		row, err := r.lockGoalUsageParentLedgerRow(ctx, tx, snapshot)
		if err != nil {
			return protocol.GoalUsageParentResult{}, err
		}
		if row.discarded {
			return protocol.GoalUsageParentResult{}, nil
		}
		item := scoped.goal
		if row.usageAttributed {
			if strings.TrimSpace(row.attributedGoalID.String) != item.ID {
				return protocol.GoalUsageParentResult{}, fmt.Errorf("%w: Room parent round %q is already attributed to Goal %q", ErrGoalUsageScopeConflict, snapshot.SourceRoundID, row.attributedGoalID.String)
			}
			return protocol.GoalUsageParentResult{TokenUsageUnavailable: !row.tokenUsageObserved, Goal: item}, nil
		}
		if !isStoredGoalUsageZero(row.usage) {
			if snapshot.EventID == "" {
				return protocol.GoalUsageParentResult{}, fmt.Errorf("goal parent usage event id is required")
			}
			if err := r.addUsageSourceGoalUsage(ctx, tx, item, row.usage, snapshot.ObservedAt); err != nil {
				return protocol.GoalUsageParentResult{}, err
			}
		}
		if err := r.markGoalUsageParentLedgerAttributed(ctx, tx, snapshot, item.ID, snapshot.ObservedAt); err != nil {
			return protocol.GoalUsageParentResult{}, err
		}
		var event *protocol.GoalEvent
		if !isStoredGoalUsageZero(row.usage) {
			snapshot.TokenUsageObserved = row.tokenUsageObserved
			current := usageParentGoalEvent(snapshot, *item, row.usage)
			if err := r.insertGoalEvent(ctx, tx, current); err != nil {
				return protocol.GoalUsageParentResult{}, err
			}
			event = &current
		}
		updated, err := r.getUsageSourceGoal(ctx, tx, item.ID)
		if err != nil {
			return protocol.GoalUsageParentResult{}, err
		}
		return protocol.GoalUsageParentResult{
			AttributedUsage:       row.usage,
			TokenUsageUnavailable: !row.tokenUsageObserved,
			Goal:                  updated,
			Event:                 event,
		}, nil
	})
}

func normalizeGoalUsageParentSnapshot(snapshot protocol.GoalUsageParentSnapshot) protocol.GoalUsageParentSnapshot {
	snapshot.OwnerUserID = strings.TrimSpace(snapshot.OwnerUserID)
	snapshot.GoalSessionKey = strings.TrimSpace(snapshot.GoalSessionKey)
	snapshot.ScopeRoundID = strings.TrimSpace(snapshot.ScopeRoundID)
	snapshot.SourceRoundID = strings.TrimSpace(snapshot.SourceRoundID)
	snapshot.EventID = strings.TrimSpace(snapshot.EventID)
	snapshot.ObservedAt = snapshot.ObservedAt.UTC()
	snapshot.Usage = snapshot.Usage.NormalizeTotals()
	return snapshot
}

func validateGoalUsageParentSnapshot(snapshot protocol.GoalUsageParentSnapshot) error {
	if snapshot.OwnerUserID == "" || snapshot.GoalSessionKey == "" || snapshot.ScopeRoundID == "" || snapshot.SourceRoundID == "" {
		return fmt.Errorf("goal parent usage snapshot identity is incomplete")
	}
	if !snapshot.TokenUsageObserved && hasStoredGoalUsageTokens(snapshot.Usage) {
		return fmt.Errorf("goal parent usage snapshot has tokens without provider usage evidence")
	}
	return nil
}

func (r *Repository) insertGoalUsageParentLedger(ctx context.Context, tx *sql.Tx, snapshot protocol.GoalUsageParentSnapshot) (bool, error) {
	affected, err := r.execAffected(ctx, tx, `INSERT INTO goal_usage_parent_ledger (
    owner_user_id, goal_session_key, scope_round_id, source_round_id,
    token_used_input, token_used_output, token_used_cache_creation, token_used_cache_read,
    token_used_reasoning, token_used_total, token_used_actual_total, token_used_actual_estimated,
    runtime_seconds, token_usage_observed, usage_attributed, discarded, observed_at
) VALUES (`+storage.Placeholders(17)+`)
ON CONFLICT (owner_user_id, goal_session_key, scope_round_id, source_round_id) DO NOTHING`,
		snapshot.OwnerUserID, snapshot.GoalSessionKey, snapshot.ScopeRoundID, snapshot.SourceRoundID,
		snapshot.Usage.InputTokens, snapshot.Usage.OutputTokens, snapshot.Usage.CacheCreationInputTokens,
		snapshot.Usage.CacheReadInputTokens, snapshot.Usage.ReasoningTokens, snapshot.Usage.BudgetTokens(),
		snapshot.Usage.ActualTokens(), snapshot.Usage.ActualTokensAreEstimated(), snapshot.Usage.RuntimeSeconds,
		snapshot.TokenUsageObserved, false, false, snapshot.ObservedAt,
	)
	return affected == 1, err
}

func (r *Repository) lockGoalUsageParentLedgerRow(ctx context.Context, tx *sql.Tx, snapshot protocol.GoalUsageParentSnapshot) (goalUsageParentLedgerRow, error) {
	var row goalUsageParentLedgerRow
	err := r.queryRow(ctx, tx, `SELECT
    token_used_input, token_used_output, token_used_cache_creation, token_used_cache_read,
    token_used_reasoning, token_used_total, token_used_actual_total, token_used_actual_estimated,
    runtime_seconds, token_usage_observed, usage_attributed, discarded, attributed_goal_id
FROM goal_usage_parent_ledger
WHERE owner_user_id = ? AND goal_session_key = ? AND scope_round_id = ? AND source_round_id = ?`+r.forUpdate(""),
		snapshot.OwnerUserID, snapshot.GoalSessionKey, snapshot.ScopeRoundID, snapshot.SourceRoundID,
	).Scan(
		&row.usage.InputTokens, &row.usage.OutputTokens, &row.usage.CacheCreationInputTokens,
		&row.usage.CacheReadInputTokens, &row.usage.ReasoningTokens, &row.usage.BudgetTotalTokens,
		&row.usage.ActualTotalTokens, &row.usage.ActualTokensEstimated, &row.usage.RuntimeSeconds,
		&row.tokenUsageObserved, &row.usageAttributed, &row.discarded, &row.attributedGoalID,
	)
	row.usage.TotalTokens = row.usage.BudgetTotalTokens
	row.usage.BudgetTotalKnown = true
	normalizeStoredActualTotal(&row.usage)
	return row, err
}

func (r *Repository) markGoalUsageParentLedgerAttributed(ctx context.Context, tx *sql.Tx, snapshot protocol.GoalUsageParentSnapshot, goalID string, attributedAt time.Time) error {
	affected, err := r.execAffected(ctx, tx, `UPDATE goal_usage_parent_ledger
SET usage_attributed = ?, attributed_goal_id = ?, attributed_at = ?
WHERE owner_user_id = ? AND goal_session_key = ? AND scope_round_id = ? AND source_round_id = ?
  AND usage_attributed = ? AND discarded = ?`,
		true, goalID, attributedAt, snapshot.OwnerUserID, snapshot.GoalSessionKey,
		snapshot.ScopeRoundID, snapshot.SourceRoundID, false, false,
	)
	if err == nil && affected != 1 {
		return fmt.Errorf("goal parent usage attribution affected %d rows, want 1", affected)
	}
	return err
}

func (r *Repository) lockGoalUsageParentPending(ctx context.Context, tx *sql.Tx, binding protocol.GoalUsageScopeBinding) (int64, int64, protocol.GoalUsage, error) {
	type entry struct {
		usage         protocol.GoalUsage
		tokenObserved bool
	}
	items, err := storage.QueryAll(ctx, tx, r.dialect, `SELECT
    token_used_input, token_used_output, token_used_cache_creation, token_used_cache_read,
    token_used_reasoning, token_used_total, token_used_actual_total, token_used_actual_estimated,
    runtime_seconds, token_usage_observed
FROM goal_usage_parent_ledger
WHERE owner_user_id = ? AND goal_session_key = ? AND scope_round_id = ? AND usage_attributed = ? AND discarded = ?
ORDER BY source_round_id`+r.forUpdate(""),
		func(row storage.RowScanner) (entry, error) {
			var e entry
			err := row.Scan(
				&e.usage.InputTokens, &e.usage.OutputTokens, &e.usage.CacheCreationInputTokens,
				&e.usage.CacheReadInputTokens, &e.usage.ReasoningTokens, &e.usage.BudgetTotalTokens,
				&e.usage.ActualTotalTokens, &e.usage.ActualTokensEstimated, &e.usage.RuntimeSeconds,
				&e.tokenObserved,
			)
			e.usage.TotalTokens = e.usage.BudgetTotalTokens
			e.usage.BudgetTotalKnown = true
			normalizeStoredActualTotal(&e.usage)
			return e, err
		},
		binding.OwnerUserID, binding.GoalSessionKey, binding.ScopeRoundID, false, false,
	)
	if err != nil {
		return 0, 0, protocol.GoalUsage{}, err
	}
	var unavailable int64
	total := protocol.GoalUsage{}
	for _, item := range items {
		total = total.Add(item.usage)
		if !item.tokenObserved {
			unavailable++
		}
	}
	return int64(len(items)), unavailable, total.NormalizeTotals(), nil
}

func (r *Repository) markGoalUsageParentScopeAttributed(ctx context.Context, tx *sql.Tx, binding protocol.GoalUsageScopeBinding, expectedRows int64) error {
	affected, err := r.execAffected(ctx, tx, `UPDATE goal_usage_parent_ledger
SET usage_attributed = ?, attributed_goal_id = ?, attributed_at = ?
WHERE owner_user_id = ? AND goal_session_key = ? AND scope_round_id = ? AND usage_attributed = ? AND discarded = ?`,
		true, binding.GoalID, binding.BoundAt, binding.OwnerUserID, binding.GoalSessionKey, binding.ScopeRoundID, false, false,
	)
	if err == nil && affected != expectedRows {
		return fmt.Errorf("goal parent usage claim updated %d rows, expected %d", affected, expectedRows)
	}
	return err
}

func (r *Repository) discardGoalUsageParentPending(ctx context.Context, tx *sql.Tx, binding protocol.GoalUsageScopeBinding) (int64, error) {
	return r.execAffected(ctx, tx, `UPDATE goal_usage_parent_ledger SET discarded = ?
WHERE owner_user_id = ? AND goal_session_key = ? AND scope_round_id = ? AND usage_attributed = ? AND discarded = ?`,
		true, binding.OwnerUserID, binding.GoalSessionKey, binding.ScopeRoundID, false, false,
	)
}

func (r *Repository) discardGoalUsageParentSnapshot(ctx context.Context, tx *sql.Tx, snapshot protocol.GoalUsageParentSnapshot) error {
	_, err := r.exec(ctx, tx, `UPDATE goal_usage_parent_ledger SET discarded = ?
WHERE owner_user_id = ? AND goal_session_key = ? AND scope_round_id = ? AND source_round_id = ? AND usage_attributed = ?`,
		true, snapshot.OwnerUserID, snapshot.GoalSessionKey, snapshot.ScopeRoundID, snapshot.SourceRoundID, false,
	)
	return err
}

func (r *Repository) rejectGoalUsageParentFinalization(ctx context.Context, tx *sql.Tx, goalID string) error {
	type flags struct{ attributed, tokenObserved bool }
	trimmedGoalID := strings.TrimSpace(goalID)
	items, err := storage.QueryAll(ctx, tx, r.dialect, `SELECT l.usage_attributed, l.token_usage_observed
FROM goal_usage_parent_ledger l
LEFT JOIN goal_usage_scope_bindings b
  ON b.owner_user_id = l.owner_user_id AND b.goal_session_key = l.goal_session_key
 AND b.source_kind = ? AND b.scope_round_id = l.scope_round_id
WHERE l.discarded = ? AND ((l.usage_attributed = ? AND b.goal_id = ?) OR (l.usage_attributed = ? AND l.attributed_goal_id = ?))
ORDER BY l.owner_user_id, l.goal_session_key, l.scope_round_id, l.source_round_id`+r.forUpdate("l"),
		func(row storage.RowScanner) (flags, error) {
			var f flags
			return f, row.Scan(&f.attributed, &f.tokenObserved)
		},
		protocol.GoalUsageSourceKindNXSTask, false, false, trimmedGoalID, true, trimmedGoalID,
	)
	if err != nil {
		return err
	}
	var pendingCount, unavailableCount int64
	for _, item := range items {
		if !item.attributed {
			pendingCount++
		} else if !item.tokenObserved {
			unavailableCount++
		}
	}
	if pendingCount > 0 {
		return fmt.Errorf("%w: goal %q has %d unclaimed Room parent usage rows", ErrGoalUsagePending, goalID, pendingCount)
	}
	if unavailableCount > 0 {
		return fmt.Errorf("%w: goal %q has %d Room terminal rows without authoritative parent usage", ErrGoalUsageUnavailable, goalID, unavailableCount)
	}
	return nil
}

func (r *Repository) addUsageSourceGoalUsage(ctx context.Context, tx *sql.Tx, item *protocol.Goal, delta protocol.GoalUsage, observedAt time.Time) error {
	if item == nil {
		return fmt.Errorf("goal usage aggregate target is required")
	}
	delta = delta.NormalizeTotals()
	nextUsage := item.Usage.Add(delta)
	nextTime := item.TimeUsedSeconds + max(delta.RuntimeSeconds, int64(0))
	affected, err := r.execAffected(ctx, tx, `UPDATE session_goals
SET token_used_input = ?, token_used_output = ?, token_used_cache_creation = ?,
    token_used_cache_read = ?, token_used_reasoning = ?, token_used_total = ?,
    token_used_actual_total = ?, token_used_actual_estimated = ?, time_used_seconds = ?,
    version = version + 1, updated_at = ?
WHERE goal_id = ? AND version = ? AND usage_finalized = ?`,
		nextUsage.InputTokens, nextUsage.OutputTokens, nextUsage.CacheCreationInputTokens,
		nextUsage.CacheReadInputTokens, nextUsage.ReasoningTokens, nextUsage.BudgetTokens(),
		nextUsage.ActualTokens(), nextUsage.ActualTokensAreEstimated(), nextTime,
		observedAt, item.ID, item.Version, false,
	)
	if err != nil {
		return err
	}
	if affected == 0 {
		return fmt.Errorf("%w: goal %q", errGoalUsageSourceFinalized, item.ID)
	}
	item.Usage = nextUsage
	item.TimeUsedSeconds = nextTime
	item.Version++
	item.UpdatedAt = observedAt
	return nil
}

func usageParentGoalEvent(snapshot protocol.GoalUsageParentSnapshot, item protocol.Goal, usage protocol.GoalUsage) protocol.GoalEvent {
	return protocol.GoalEvent{
		ID:         snapshot.EventID,
		GoalID:     item.ID,
		SessionKey: item.SessionKey,
		EventType:  "usage_recorded",
		Source:     protocol.GoalUpdateSourceSystem,
		RoundID:    snapshot.SourceRoundID,
		Payload: map[string]any{
			"usage": usage.NormalizeTotals(),
			"usage_source": map[string]any{
				"source_kind":          "room_parent",
				"scope_round_id":       snapshot.ScopeRoundID,
				"source_round_id":      snapshot.SourceRoundID,
				"token_usage_observed": snapshot.TokenUsageObserved,
				"attribution":          "scope_bound_parent_terminal",
			},
		},
		CreatedAt: snapshot.ObservedAt,
	}
}

func hasStoredGoalUsageTokens(usage protocol.GoalUsage) bool {
	return usage.InputTokens > 0 || usage.OutputTokens > 0 || usage.CacheCreationInputTokens > 0 ||
		usage.CacheReadInputTokens > 0 || usage.ReasoningTokens > 0 ||
		usage.BudgetTokens() > 0 || usage.ActualTokens() > 0
}

// normalizeStoredActualTotal 兼容已把矛盾 provider total=0 落库的记录。
func normalizeStoredActualTotal(usage *protocol.GoalUsage) {
	if usage == nil {
		return
	}
	hasPositiveBreakdown := usage.InputTokens > 0 || usage.OutputTokens > 0 ||
		usage.CacheCreationInputTokens > 0 || usage.CacheReadInputTokens > 0 || usage.ReasoningTokens > 0
	usage.ActualTotalKnown = usage.ActualTotalTokens > 0 || !hasPositiveBreakdown
	if usage.ActualTotalTokens <= 0 && hasPositiveBreakdown {
		usage.ActualTokensEstimated = true
	}
}

func isStoredGoalUsageZero(usage protocol.GoalUsage) bool {
	return !hasStoredGoalUsageTokens(usage) && usage.RuntimeSeconds <= 0
}
