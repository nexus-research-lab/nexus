// INPUT: runtime source 的单调累计 actual token、durable scope、固定 Goal 绑定与审计事件身份。
// OUTPUT: checkpoint 高水位、scope pending/绑定、finalized fence、Goal actual usage/version 和审计事件的单事务结果。
// POS: nxs child usage 跨进程去重并原子归属 Goal 的 SQL 边界。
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

var (
	errGoalUsageSourceFinalized = errors.New("goal usage source attribution rejected because goal usage is finalized")
	errGoalUsageScopeRetry      = errors.New("goal usage scope changed while snapshot was starting")

	// ErrGoalUsageScopeConflict 表示 durable scope 已绑定到另一个 Goal。
	ErrGoalUsageScopeConflict = errors.New("goal usage scope is already bound to another goal")
	// ErrGoalUsagePending 表示 Goal 的 durable scope 下仍有未归属的 child usage。
	ErrGoalUsagePending = errors.New("goal usage cannot be finalized while child usage is pending")
	// ErrGoalUsageUnavailable 表示至少一个 parent/child terminal 未提供 provider usage。
	ErrGoalUsageUnavailable = errors.New("goal usage cannot be finalized because terminal token usage is unavailable")
)

type goalUsageSourceCheckpoint struct {
	cumulativeActualTokens int64
}

// ApplyUsageSourceSnapshot 原子推进 source checkpoint。无显式 Goal 时先解析
// durable scope binding；未绑定的 delta 写入规范化 pending，已绑定的 delta 直接归属。
func (r *Repository) ApplyUsageSourceSnapshot(
	ctx context.Context,
	snapshot protocol.GoalUsageSourceSnapshot,
) (protocol.GoalUsageSourceResult, error) {
	snapshot = normalizeGoalUsageSourceSnapshot(snapshot)
	if err := validateGoalUsageSourceSnapshot(snapshot); err != nil {
		return protocol.GoalUsageSourceResult{}, err
	}
	return withGoalUsageScopeRetry(func() (protocol.GoalUsageSourceResult, error) {
		return r.applyUsageSourceSnapshotOnce(ctx, snapshot)
	})
}

func (r *Repository) applyUsageSourceSnapshotOnce(
	ctx context.Context,
	snapshot protocol.GoalUsageSourceSnapshot,
) (protocol.GoalUsageSourceResult, error) {
	key := goalUsageScopeKeyFromSnapshot(snapshot)
	peeked, err := r.peekGoalUsageScope(ctx, key)
	if err != nil {
		return protocol.GoalUsageSourceResult{}, err
	}
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (protocol.GoalUsageSourceResult, error) {
		scoped, err := r.resolveLockedGoalUsageScope(ctx, tx, key, peeked, snapshot.GoalID, snapshot.ObservedAt, snapshot.EventID, true, false)
		if err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		resolution := scoped.resolution
		item := scoped.goal
		if resolution.closed {
			snapshot.GoalID = ""
		} else if item != nil {
			snapshot.GoalID = item.ID
		}

		preBindingFromNow := resolution.excludesFromNowSnapshot(snapshot.ObservedAt)
		baselineUnavailable := false
		if !resolution.closed && snapshot.EvidenceRequired {
			if err := r.upsertGoalUsageSourceEvidence(ctx, tx, snapshot); err != nil {
				return protocol.GoalUsageSourceResult{}, err
			}
			if preBindingFromNow {
				if snapshot.Terminal {
					if err := r.discardGoalUsageSourceSnapshotEvidence(ctx, tx, snapshot); err != nil {
						return protocol.GoalUsageSourceResult{}, err
					}
				} else if err := r.markGoalUsageSourceSnapshotBaselineUnavailable(ctx, tx, snapshot); err != nil {
					return protocol.GoalUsageSourceResult{}, err
				}
			}
			baselineUnavailable, err = r.goalUsageSourceBaselineUnavailable(ctx, tx, snapshot)
			if err != nil {
				return protocol.GoalUsageSourceResult{}, err
			}
		}
		if err := r.ensureGoalUsageSourceCheckpoint(ctx, tx, snapshot); err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		previous, err := r.lockGoalUsageSourceCheckpoint(ctx, tx, snapshot)
		if err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		delta := int64(0)
		if snapshot.CumulativeActualTokens > previous.cumulativeActualTokens {
			delta = snapshot.CumulativeActualTokens - previous.cumulativeActualTokens
			if err := r.advanceGoalUsageSourceCheckpoint(ctx, tx, snapshot); err != nil {
				return protocol.GoalUsageSourceResult{}, err
			}
		}
		tokenUsageUnavailable := snapshot.Terminal && (!snapshot.TokenUsageObserved || baselineUnavailable)
		if delta == 0 {
			return protocol.GoalUsageSourceResult{TokenUsageUnavailable: tokenUsageUnavailable}, nil
		}

		result := protocol.GoalUsageSourceResult{
			ObservedDelta:         delta,
			TokenUsageUnavailable: tokenUsageUnavailable,
		}
		if preBindingFromNow || baselineUnavailable || resolution.closed {
			return result, nil
		}
		if item == nil {
			if err := r.addGoalUsageSourcePending(ctx, tx, snapshot, delta); err != nil {
				return protocol.GoalUsageSourceResult{}, err
			}
			return result, nil
		}

		if err := r.addUsageSourceGoalActualTokens(ctx, tx, item.ID, delta, snapshot.ObservedAt); err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		if err := r.markGoalUsageSourceAttributed(ctx, tx, snapshot); err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		event := usageSourceGoalEvent(snapshot, *item, delta)
		if err := r.insertGoalEvent(ctx, tx, event); err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		updated, err := r.getUsageSourceGoal(ctx, tx, item.ID)
		if err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		result.AttributedDelta = delta
		result.AttributedUsage = (protocol.GoalUsage{
			ActualTotalTokens: delta,
			ActualTotalKnown:  true,
			BudgetTotalKnown:  true,
		}).NormalizeTotals()
		result.Goal = updated
		result.Event = &event
		return result, nil
	})
}

// ClaimUsageSourceRound 建立 scope 到 Goal 的 durable 绑定，并跨所有 runtime
// session 认领该 scope 的 pending。重复认领同一绑定是 no-op，scope 不可改绑。
func (r *Repository) ClaimUsageSourceRound(
	ctx context.Context,
	claim protocol.GoalUsageSourceRoundClaim,
) (protocol.GoalUsageSourceResult, error) {
	claim = normalizeGoalUsageSourceRoundClaim(claim)
	if err := validateGoalUsageSourceRoundClaim(claim); err != nil {
		return protocol.GoalUsageSourceResult{}, err
	}
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (protocol.GoalUsageSourceResult, error) {
		binding := protocol.GoalUsageScopeBinding{
			OwnerUserID:    claim.OwnerUserID,
			GoalSessionKey: claim.GoalSessionKey,
			SourceKind:     claim.SourceKind,
			ScopeRoundID:   claim.ScopeRoundID,
			GoalID:         claim.GoalID,
			BoundAt:        claim.ClaimedAt,
			UsageEventID:   claim.EventID,
		}
		item, err := r.lockUsageSourceGoal(ctx, tx, claim.GoalID)
		if err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		if err := validateUsageSourceGoal(*item, claim.GoalSessionKey); err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		if err := r.validateGoalUsageScopeOwner(ctx, tx, item.ID, claim.OwnerUserID); err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		if err := r.establishGoalUsageScopeBinding(ctx, tx, binding); err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		pendingCount, pendingTokens, err := r.lockGoalUsageScopePending(ctx, tx, binding)
		if err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		parentCount, parentUnavailable, parentUsage, err := r.lockGoalUsageParentPending(ctx, tx, binding)
		if err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		childUsage := (protocol.GoalUsage{
			ActualTotalTokens: pendingTokens,
			ActualTotalKnown:  true,
			BudgetTotalKnown:  true,
		}).NormalizeTotals()
		attributedUsage := parentUsage.Add(childUsage)
		if pendingCount == 0 && parentCount == 0 {
			return protocol.GoalUsageSourceResult{}, nil
		}
		if !isStoredGoalUsageZero(attributedUsage) {
			if claim.EventID == "" {
				return protocol.GoalUsageSourceResult{}, fmt.Errorf("goal usage source claim event id is required")
			}
			if err := r.addUsageSourceGoalUsage(ctx, tx, item, attributedUsage, claim.ClaimedAt); err != nil {
				return protocol.GoalUsageSourceResult{}, err
			}
		}
		if pendingCount > 0 {
			if err := r.deleteGoalUsageScopePending(ctx, tx, binding, pendingCount); err != nil {
				return protocol.GoalUsageSourceResult{}, err
			}
		}
		if parentCount > 0 {
			if err := r.markGoalUsageParentScopeAttributed(ctx, tx, binding, parentCount); err != nil {
				return protocol.GoalUsageSourceResult{}, err
			}
		}
		var event *protocol.GoalEvent
		if !isStoredGoalUsageZero(attributedUsage) {
			current := usageSourceScopeClaimEvent(binding, *item, claim.RoundID, attributedUsage, pendingCount, parentCount, parentUnavailable, "scope_claim_backfill")
			if err := r.insertGoalEvent(ctx, tx, current); err != nil {
				return protocol.GoalUsageSourceResult{}, err
			}
			event = &current
		}
		updated, err := r.getUsageSourceGoal(ctx, tx, item.ID)
		if err != nil {
			return protocol.GoalUsageSourceResult{}, err
		}
		return protocol.GoalUsageSourceResult{
			AttributedDelta:       pendingTokens,
			AttributedUsage:       attributedUsage,
			TokenUsageUnavailable: parentUnavailable > 0,
			Goal:                  updated,
			Event:                 event,
		}, nil
	})
}

func normalizeGoalUsageSourceSnapshot(snapshot protocol.GoalUsageSourceSnapshot) protocol.GoalUsageSourceSnapshot {
	snapshot.OwnerUserID = strings.TrimSpace(snapshot.OwnerUserID)
	snapshot.RuntimeSessionKey = strings.TrimSpace(snapshot.RuntimeSessionKey)
	snapshot.SourceKind = strings.TrimSpace(snapshot.SourceKind)
	snapshot.SourceID = strings.TrimSpace(snapshot.SourceID)
	snapshot.GoalID = strings.TrimSpace(snapshot.GoalID)
	snapshot.GoalSessionKey = strings.TrimSpace(snapshot.GoalSessionKey)
	snapshot.RoundID = strings.TrimSpace(snapshot.RoundID)
	snapshot.ScopeRoundID = strings.TrimSpace(snapshot.ScopeRoundID)
	if snapshot.ScopeRoundID == "" {
		snapshot.ScopeRoundID = snapshot.RoundID
	}
	if snapshot.RoundID == "" {
		snapshot.RoundID = snapshot.ScopeRoundID
	}
	snapshot.EventID = strings.TrimSpace(snapshot.EventID)
	snapshot.ObservedAt = snapshot.ObservedAt.UTC()
	snapshot.EvidenceRequired = snapshot.EvidenceRequired || snapshot.Terminal || snapshot.TokenUsageObserved
	return snapshot
}

func validateGoalUsageSourceSnapshot(snapshot protocol.GoalUsageSourceSnapshot) error {
	if snapshot.OwnerUserID == "" || snapshot.RuntimeSessionKey == "" || snapshot.SourceID == "" ||
		snapshot.GoalSessionKey == "" || snapshot.ScopeRoundID == "" || snapshot.RoundID == "" {
		return fmt.Errorf("goal usage source snapshot identity is incomplete")
	}
	if snapshot.SourceKind != protocol.GoalUsageSourceKindNXSTask {
		return fmt.Errorf("unsupported goal usage source kind %q", snapshot.SourceKind)
	}
	if snapshot.CumulativeActualTokens < 0 {
		return fmt.Errorf("goal usage source cumulative tokens must be non-negative")
	}
	if snapshot.TokenUsageObserved && (!snapshot.Terminal || snapshot.CumulativeActualTokens <= 0) {
		return fmt.Errorf("goal usage source token evidence requires a positive terminal snapshot")
	}
	return nil
}

func normalizeGoalUsageSourceRoundClaim(claim protocol.GoalUsageSourceRoundClaim) protocol.GoalUsageSourceRoundClaim {
	claim.OwnerUserID = strings.TrimSpace(claim.OwnerUserID)
	claim.RuntimeSessionKey = strings.TrimSpace(claim.RuntimeSessionKey)
	claim.SourceKind = strings.TrimSpace(claim.SourceKind)
	claim.RoundID = strings.TrimSpace(claim.RoundID)
	claim.ScopeRoundID = strings.TrimSpace(claim.ScopeRoundID)
	if claim.ScopeRoundID == "" {
		claim.ScopeRoundID = claim.RoundID
	}
	if claim.RoundID == "" {
		claim.RoundID = claim.ScopeRoundID
	}
	claim.GoalID = strings.TrimSpace(claim.GoalID)
	claim.GoalSessionKey = strings.TrimSpace(claim.GoalSessionKey)
	claim.EventID = strings.TrimSpace(claim.EventID)
	claim.ClaimedAt = claim.ClaimedAt.UTC()
	return claim
}

func validateGoalUsageSourceRoundClaim(claim protocol.GoalUsageSourceRoundClaim) error {
	if claim.OwnerUserID == "" || claim.GoalSessionKey == "" || claim.ScopeRoundID == "" || claim.GoalID == "" {
		return fmt.Errorf("goal usage source claim identity is incomplete")
	}
	if claim.SourceKind != protocol.GoalUsageSourceKindNXSTask {
		return fmt.Errorf("unsupported goal usage source kind %q", claim.SourceKind)
	}
	return nil
}

func (r *Repository) ensureGoalUsageSourceCheckpoint(ctx context.Context, tx *sql.Tx, snapshot protocol.GoalUsageSourceSnapshot) error {
	_, err := r.exec(ctx, tx, r.dialect.InsertIgnoreInto("goal_usage_source_checkpoints")+
		` (owner_user_id, runtime_session_key, source_kind, source_id, cumulative_actual_tokens, last_observed_at) VALUES (`+storage.Placeholders(6)+`)`+
		r.dialect.InsertIgnoreSuffix(),
		snapshot.OwnerUserID, snapshot.RuntimeSessionKey, snapshot.SourceKind, snapshot.SourceID, int64(0), snapshot.ObservedAt,
	)
	return err
}

func (r *Repository) lockGoalUsageSourceCheckpoint(ctx context.Context, tx *sql.Tx, snapshot protocol.GoalUsageSourceSnapshot) (goalUsageSourceCheckpoint, error) {
	var checkpoint goalUsageSourceCheckpoint
	err := r.queryRow(ctx, tx, `SELECT cumulative_actual_tokens FROM goal_usage_source_checkpoints
WHERE owner_user_id = ? AND runtime_session_key = ? AND source_kind = ? AND source_id = ?`+r.forUpdate(""),
		snapshot.OwnerUserID, snapshot.RuntimeSessionKey, snapshot.SourceKind, snapshot.SourceID,
	).Scan(&checkpoint.cumulativeActualTokens)
	return checkpoint, err
}

func (r *Repository) advanceGoalUsageSourceCheckpoint(ctx context.Context, tx *sql.Tx, snapshot protocol.GoalUsageSourceSnapshot) error {
	_, err := r.exec(ctx, tx, `UPDATE goal_usage_source_checkpoints
SET cumulative_actual_tokens = ?, last_observed_at = ?
WHERE owner_user_id = ? AND runtime_session_key = ? AND source_kind = ? AND source_id = ?`,
		snapshot.CumulativeActualTokens, snapshot.ObservedAt,
		snapshot.OwnerUserID, snapshot.RuntimeSessionKey, snapshot.SourceKind, snapshot.SourceID,
	)
	return err
}

func (r *Repository) lockUsageSourceGoal(ctx context.Context, tx *sql.Tx, goalID string) (*protocol.Goal, error) {
	item, err := scanGoal(r.queryRow(ctx, tx, goalSelectQuery("goal_id = ?"+r.forUpdate("")), goalID))
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func validateUsageSourceGoal(item protocol.Goal, goalSessionKey string) error {
	if strings.TrimSpace(item.SessionKey) != strings.TrimSpace(goalSessionKey) {
		return fmt.Errorf("goal usage source session mismatch: goal %q belongs to %q, usage scope uses %q", item.ID, item.SessionKey, goalSessionKey)
	}
	if item.UsageFinalized {
		return fmt.Errorf("%w: goal %q", errGoalUsageSourceFinalized, item.ID)
	}
	return nil
}

func (r *Repository) addUsageSourceGoalActualTokens(ctx context.Context, tx *sql.Tx, goalID string, delta int64, observedAt time.Time) error {
	affected, err := r.execAffected(ctx, tx, `UPDATE session_goals
SET token_used_actual_total = token_used_actual_total + ?, version = version + 1, updated_at = ?
WHERE goal_id = ? AND usage_finalized = ?`, delta, observedAt, goalID, false)
	if err == nil && affected == 0 {
		return fmt.Errorf("%w: goal %q", errGoalUsageSourceFinalized, goalID)
	}
	return err
}

func (r *Repository) markGoalUsageSourceAttributed(ctx context.Context, tx *sql.Tx, snapshot protocol.GoalUsageSourceSnapshot) error {
	_, err := r.exec(ctx, tx, `UPDATE goal_usage_source_checkpoints
SET last_attributed_goal_id = ?, last_attributed_round_id = ?
WHERE owner_user_id = ? AND runtime_session_key = ? AND source_kind = ? AND source_id = ?`,
		snapshot.GoalID, snapshot.ScopeRoundID,
		snapshot.OwnerUserID, snapshot.RuntimeSessionKey, snapshot.SourceKind, snapshot.SourceID,
	)
	return err
}

func usageSourceGoalEvent(snapshot protocol.GoalUsageSourceSnapshot, item protocol.Goal, delta int64) protocol.GoalEvent {
	usage := (protocol.GoalUsage{ActualTotalTokens: delta, ActualTotalKnown: true, BudgetTotalKnown: true}).NormalizeTotals()
	return protocol.GoalEvent{
		ID:         snapshot.EventID,
		GoalID:     item.ID,
		SessionKey: item.SessionKey,
		EventType:  "usage_recorded",
		Source:     protocol.GoalUpdateSourceSystem,
		RoundID:    snapshot.RoundID,
		Payload: map[string]any{
			"usage": usage,
			"usage_source": map[string]any{
				"runtime_session_key": snapshot.RuntimeSessionKey,
				"source_kind":         snapshot.SourceKind,
				"source_id":           snapshot.SourceID,
				"scope_round_id":      snapshot.ScopeRoundID,
			},
		},
		CreatedAt: snapshot.ObservedAt,
	}
}

func usageSourceScopeClaimEvent(
	binding protocol.GoalUsageScopeBinding,
	item protocol.Goal,
	sourceRoundID string,
	usage protocol.GoalUsage,
	childPendingCount, parentPendingCount, parentUnavailableCount int64,
	attribution string,
) protocol.GoalEvent {
	return protocol.GoalEvent{
		ID:         binding.UsageEventID,
		GoalID:     item.ID,
		SessionKey: item.SessionKey,
		EventType:  "usage_recorded",
		Source:     protocol.GoalUpdateSourceSystem,
		RoundID:    strings.TrimSpace(sourceRoundID),
		Payload: map[string]any{
			"usage": usage.NormalizeTotals(),
			"usage_source": map[string]any{
				"source_kind":              binding.SourceKind,
				"scope_round_id":           binding.ScopeRoundID,
				"pending_count":            childPendingCount + parentPendingCount,
				"child_pending_count":      childPendingCount,
				"parent_pending_count":     parentPendingCount,
				"parent_unavailable_count": parentUnavailableCount,
				"attribution":              attribution,
			},
		},
		CreatedAt: binding.BoundAt,
	}
}

func (r *Repository) getUsageSourceGoal(ctx context.Context, tx *sql.Tx, goalID string) (*protocol.Goal, error) {
	item, err := scanGoal(r.queryRow(ctx, tx, goalSelectQuery("goal_id = ?"), goalID))
	if err != nil {
		return nil, err
	}
	return &item, nil
}
