// INPUT: Goal usage scope 身份、规范化 pending delta 与可选 Goal 绑定。
// OUTPUT: scope 级串行化、共享事务/锁/owner校验/重试引擎、跨 runtime pending 认领与 finalization barrier。
// POS: usage_source.go、usage_parent.go 与 usage_finalization.go 共享的 durable scope SQL 原语。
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

type goalUsageScopeKey struct {
	ownerUserID    string
	goalSessionKey string
	sourceKind     string
	scopeRoundID   string
}

type goalUsageScopeRow struct {
	state        string
	goalID       sql.NullString
	boundAt      sql.NullTime
	closedAt     sql.NullTime
	usageEventID sql.NullString
}

type goalUsageScopeResolution struct {
	goalID       string
	closed       bool
	boundAt      time.Time
	usageEventID string
}

type lockedGoalUsageScope struct {
	resolution goalUsageScopeResolution
	goal       *protocol.Goal
	binding    *protocol.GoalUsageScopeBinding
	newlyBound bool
}

// withGoalUsageScopeRetry 在并发 scope 绑定状态变化时重试事务（最多 3 次）。
func withGoalUsageScopeRetry[T any](fn func() (T, error)) (T, error) {
	var zero T
	for attempt := 0; attempt < 3; attempt++ {
		result, err := fn()
		if !errors.Is(err, errGoalUsageScopeRetry) {
			return result, err
		}
	}
	return zero, fmt.Errorf("%w after retries", errGoalUsageScopeRetry)
}

// discardGoalUsageScopeBacklog 清理首次显式绑定前积压的 pending/evidence/parent 行。
func (r *Repository) discardGoalUsageScopeBacklog(ctx context.Context, tx *sql.Tx, binding protocol.GoalUsageScopeBinding) error {
	if _, err := r.discardGoalUsageSourcePending(ctx, tx, binding); err != nil {
		return err
	}
	if _, err := r.discardTerminalGoalUsageSourceEvidence(ctx, tx, binding); err != nil {
		return err
	}
	_, err := r.discardGoalUsageParentPending(ctx, tx, binding)
	return err
}

// resolveLockedGoalUsageScope 在事务内按固定锁序解析并锁定 scope 与关联 Goal：
// 先锁 Goal 行再锁 scope 行（防止与 Claim/Delete 死锁），并完成 session/finalized/owner 校验与首次绑定清理。
func (r *Repository) resolveLockedGoalUsageScope(
	ctx context.Context,
	tx *sql.Tx,
	key goalUsageScopeKey,
	peeked goalUsageScopeResolution,
	explicitGoalID string,
	observedAt time.Time,
	eventID string,
	requireEventID bool,
	validateOwnerOnResolved bool,
) (lockedGoalUsageScope, error) {
	if peeked.closed {
		locked, err := r.lockGoalUsageScope(ctx, tx, key)
		if err != nil {
			return lockedGoalUsageScope{}, err
		}
		if !locked.closed {
			return lockedGoalUsageScope{}, errGoalUsageScopeRetry
		}
		return lockedGoalUsageScope{resolution: locked}, nil
	}

	explicit := explicitGoalID != ""
	goalID := explicitGoalID
	if !explicit {
		goalID = peeked.goalID
	}
	if goalID == "" {
		locked, err := r.lockGoalUsageScope(ctx, tx, key)
		if err != nil {
			return lockedGoalUsageScope{}, err
		}
		if locked.goalID != "" {
			return lockedGoalUsageScope{}, errGoalUsageScopeRetry
		}
		return lockedGoalUsageScope{resolution: locked}, nil
	}

	item, err := r.lockUsageSourceGoal(ctx, tx, goalID)
	if errors.Is(err, sql.ErrNoRows) && (!explicit || peeked.goalID == goalID) {
		return lockedGoalUsageScope{}, errGoalUsageScopeRetry
	}
	if err != nil {
		return lockedGoalUsageScope{}, err
	}
	if err := validateUsageSourceGoal(*item, key.goalSessionKey); err != nil {
		return lockedGoalUsageScope{}, err
	}
	if requireEventID && eventID == "" {
		return lockedGoalUsageScope{}, fmt.Errorf("goal usage source event id is required")
	}
	if explicit || validateOwnerOnResolved {
		if err := r.validateGoalUsageScopeOwner(ctx, tx, item.ID, key.ownerUserID); err != nil {
			return lockedGoalUsageScope{}, err
		}
	}

	binding := protocol.GoalUsageScopeBinding{
		OwnerUserID:    key.ownerUserID,
		GoalSessionKey: key.goalSessionKey,
		SourceKind:     key.sourceKind,
		ScopeRoundID:   key.scopeRoundID,
		GoalID:         item.ID,
		BoundAt:        observedAt,
		UsageEventID:   eventID,
	}
	newlyBound := false
	if explicit {
		newlyBound, err = r.establishGoalUsageScopeBindingWithStatus(ctx, tx, binding)
		if err != nil {
			return lockedGoalUsageScope{}, err
		}
		if newlyBound {
			if err := r.discardGoalUsageScopeBacklog(ctx, tx, binding); err != nil {
				return lockedGoalUsageScope{}, err
			}
		}
	} else {
		locked, lockErr := r.lockExistingGoalUsageScope(ctx, tx, key, goalID)
		if lockErr != nil {
			return lockedGoalUsageScope{}, lockErr
		}
		if !locked {
			return lockedGoalUsageScope{}, errGoalUsageScopeRetry
		}
	}
	return lockedGoalUsageScope{
		resolution: peeked,
		goal:       item,
		binding:    &binding,
		newlyBound: newlyBound,
	}, nil
}

func goalUsageScopeKeyFromSnapshot(snapshot protocol.GoalUsageSourceSnapshot) goalUsageScopeKey {
	return goalUsageScopeKey{
		ownerUserID:    snapshot.OwnerUserID,
		goalSessionKey: snapshot.GoalSessionKey,
		sourceKind:     snapshot.SourceKind,
		scopeRoundID:   snapshot.ScopeRoundID,
	}
}

func goalUsageScopeKeyFromBinding(binding protocol.GoalUsageScopeBinding) goalUsageScopeKey {
	return goalUsageScopeKey{
		ownerUserID:    binding.OwnerUserID,
		goalSessionKey: binding.GoalSessionKey,
		sourceKind:     binding.SourceKind,
		scopeRoundID:   binding.ScopeRoundID,
	}
}

func (r *Repository) peekGoalUsageScope(ctx context.Context, key goalUsageScopeKey) (goalUsageScopeResolution, error) {
	var state string
	var goalID, usageEventID sql.NullString
	var boundAt sql.NullTime
	err := r.queryRow(ctx, r.db, `
SELECT state, goal_id, bound_at, usage_event_id FROM goal_usage_scope_bindings
WHERE owner_user_id = ? AND goal_session_key = ? AND source_kind = ? AND scope_round_id = ?`,
		key.ownerUserID, key.goalSessionKey, key.sourceKind, key.scopeRoundID,
	).Scan(&state, &goalID, &boundAt, &usageEventID)
	if err == sql.ErrNoRows {
		return goalUsageScopeResolution{}, nil
	}
	if err != nil {
		return goalUsageScopeResolution{}, err
	}
	return goalUsageScopeResolution{
		goalID:       strings.TrimSpace(goalID.String),
		closed:       state == "closed" || (state == "bound" && !goalID.Valid),
		boundAt:      boundAt.Time.UTC(),
		usageEventID: strings.TrimSpace(usageEventID.String),
	}, nil
}

func normalizeGoalUsageScopeBinding(binding protocol.GoalUsageScopeBinding) protocol.GoalUsageScopeBinding {
	binding.OwnerUserID = strings.TrimSpace(binding.OwnerUserID)
	binding.GoalSessionKey = strings.TrimSpace(binding.GoalSessionKey)
	binding.SourceKind = strings.TrimSpace(binding.SourceKind)
	binding.ScopeRoundID = strings.TrimSpace(binding.ScopeRoundID)
	binding.GoalID = strings.TrimSpace(binding.GoalID)
	binding.UsageEventID = strings.TrimSpace(binding.UsageEventID)
	binding.BoundAt = binding.BoundAt.UTC()
	return binding
}

func validateGoalUsageScopeBinding(binding protocol.GoalUsageScopeBinding) error {
	if binding.OwnerUserID == "" || binding.GoalSessionKey == "" || binding.ScopeRoundID == "" || binding.GoalID == "" {
		return fmt.Errorf("goal usage scope binding identity is incomplete")
	}
	if binding.SourceKind != protocol.GoalUsageSourceKindNXSTask {
		return fmt.Errorf("unsupported goal usage source kind %q", binding.SourceKind)
	}
	return nil
}

func (r *Repository) lockGoalUsageScope(ctx context.Context, tx *sql.Tx, key goalUsageScopeKey) (goalUsageScopeResolution, error) {
	row, err := r.ensureAndLockGoalUsageScope(ctx, tx, key)
	if err != nil {
		return goalUsageScopeResolution{}, err
	}
	if row.state == "open" {
		return goalUsageScopeResolution{}, nil
	}
	return goalUsageScopeResolution{
		goalID:       strings.TrimSpace(row.goalID.String),
		closed:       row.state == "closed" || !row.goalID.Valid,
		boundAt:      row.boundAt.Time.UTC(),
		usageEventID: strings.TrimSpace(row.usageEventID.String),
	}, nil
}

// excludesFromNowSnapshot 区分 external Reset 与 model round-start claim。
func (resolution goalUsageScopeResolution) excludesFromNowSnapshot(observedAt time.Time) bool {
	return resolution.goalID != "" && resolution.usageEventID == "" && !resolution.boundAt.IsZero() && !observedAt.After(resolution.boundAt)
}

func (r *Repository) lockExistingGoalUsageScope(ctx context.Context, tx *sql.Tx, key goalUsageScopeKey, expectedGoalID string) (bool, error) {
	var state string
	var goalID sql.NullString
	err := r.queryRow(ctx, tx, `
SELECT state, goal_id FROM goal_usage_scope_bindings
WHERE owner_user_id = ? AND goal_session_key = ? AND source_kind = ? AND scope_round_id = ?`+r.forUpdate(""),
		key.ownerUserID, key.goalSessionKey, key.sourceKind, key.scopeRoundID,
	).Scan(&state, &goalID)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return state == "bound" && strings.TrimSpace(goalID.String) == strings.TrimSpace(expectedGoalID), nil
}

func (r *Repository) ensureAndLockGoalUsageScope(ctx context.Context, tx *sql.Tx, key goalUsageScopeKey) (goalUsageScopeRow, error) {
	if _, err := r.exec(ctx, tx, r.dialect.InsertIgnoreInto("goal_usage_scope_bindings")+
		` (owner_user_id, goal_session_key, source_kind, scope_round_id, state) VALUES (?,?,?,?,?)`+
		r.dialect.InsertIgnoreSuffix(),
		key.ownerUserID, key.goalSessionKey, key.sourceKind, key.scopeRoundID, "open",
	); err != nil {
		return goalUsageScopeRow{}, err
	}
	var row goalUsageScopeRow
	err := r.queryRow(ctx, tx, `
SELECT state, goal_id, bound_at, closed_at, usage_event_id FROM goal_usage_scope_bindings
WHERE owner_user_id = ? AND goal_session_key = ? AND source_kind = ? AND scope_round_id = ?`+r.forUpdate(""),
		key.ownerUserID, key.goalSessionKey, key.sourceKind, key.scopeRoundID,
	).Scan(&row.state, &row.goalID, &row.boundAt, &row.closedAt, &row.usageEventID)
	return row, err
}

func (r *Repository) establishGoalUsageScopeBinding(ctx context.Context, tx *sql.Tx, binding protocol.GoalUsageScopeBinding) error {
	_, err := r.establishGoalUsageScopeBindingWithStatus(ctx, tx, binding)
	return err
}

func (r *Repository) establishGoalUsageScopeBindingWithStatus(ctx context.Context, tx *sql.Tx, binding protocol.GoalUsageScopeBinding) (bool, error) {
	binding = normalizeGoalUsageScopeBinding(binding)
	if err := validateGoalUsageScopeBinding(binding); err != nil {
		return false, err
	}
	row, err := r.ensureAndLockGoalUsageScope(ctx, tx, goalUsageScopeKeyFromBinding(binding))
	if err != nil {
		return false, err
	}
	if row.state != "open" {
		if row.state == "closed" || !row.goalID.Valid || strings.TrimSpace(row.goalID.String) != binding.GoalID {
			return false, fmt.Errorf(
				"%w: owner=%q session=%q kind=%q scope=%q state=%q goal=%q cannot bind %q",
				ErrGoalUsageScopeConflict, binding.OwnerUserID, binding.GoalSessionKey,
				binding.SourceKind, binding.ScopeRoundID, row.state, row.goalID.String, binding.GoalID,
			)
		}
		return false, nil
	}
	affected, err := r.execAffected(ctx, tx, `
UPDATE goal_usage_scope_bindings
SET state = 'bound', goal_id = ?, bound_at = ?, closed_at = NULL, usage_event_id = ?
WHERE owner_user_id = ? AND goal_session_key = ? AND source_kind = ? AND scope_round_id = ? AND state = 'open'`,
		binding.GoalID, binding.BoundAt, nullString(binding.UsageEventID),
		binding.OwnerUserID, binding.GoalSessionKey, binding.SourceKind, binding.ScopeRoundID,
	)
	if err == nil && affected != 1 {
		return false, fmt.Errorf("goal usage scope binding update affected %d rows, want 1", affected)
	}
	return err == nil, err
}

func (r *Repository) validateGoalUsageScopeOwner(ctx context.Context, tx *sql.Tx, goalID, ownerUserID string) error {
	owners, err := storage.QueryAll(ctx, tx, r.dialect,
		`SELECT DISTINCT owner_user_id FROM goal_usage_scope_bindings WHERE goal_id = ? AND state = 'bound' ORDER BY owner_user_id`,
		func(row storage.RowScanner) (string, error) {
			var owner string
			return owner, row.Scan(&owner)
		}, strings.TrimSpace(goalID),
	)
	if err != nil {
		return err
	}
	for _, storedOwner := range owners {
		if strings.TrimSpace(storedOwner) != strings.TrimSpace(ownerUserID) {
			return fmt.Errorf("%w: goal %q is owned by usage scope owner %q, not %q", ErrGoalUsageScopeConflict, goalID, storedOwner, ownerUserID)
		}
	}
	return nil
}

func (r *Repository) addGoalUsageSourcePending(ctx context.Context, tx *sql.Tx, snapshot protocol.GoalUsageSourceSnapshot, delta int64) error {
	_, err := r.exec(ctx, tx, `INSERT INTO goal_usage_source_pending (
    owner_user_id, runtime_session_key, source_kind, source_id,
    goal_session_key, scope_round_id, source_round_id, pending_actual_tokens, last_observed_at
) VALUES (`+storage.Placeholders(9)+`)
ON CONFLICT (owner_user_id, runtime_session_key, source_kind, source_id, goal_session_key, scope_round_id, source_round_id)
DO UPDATE SET
    pending_actual_tokens = goal_usage_source_pending.pending_actual_tokens + excluded.pending_actual_tokens,
    last_observed_at = excluded.last_observed_at`,
		snapshot.OwnerUserID, snapshot.RuntimeSessionKey, snapshot.SourceKind, snapshot.SourceID,
		snapshot.GoalSessionKey, snapshot.ScopeRoundID, snapshot.RoundID, delta, snapshot.ObservedAt,
	)
	return err
}

func (r *Repository) discardGoalUsageSourcePending(ctx context.Context, tx *sql.Tx, binding protocol.GoalUsageScopeBinding) (int64, error) {
	return r.execAffected(ctx, tx, `DELETE FROM goal_usage_source_pending
WHERE owner_user_id = ? AND goal_session_key = ? AND source_kind = ? AND scope_round_id = ?`,
		binding.OwnerUserID, binding.GoalSessionKey, binding.SourceKind, binding.ScopeRoundID,
	)
}

func (r *Repository) lockGoalUsageScopePending(ctx context.Context, tx *sql.Tx, binding protocol.GoalUsageScopeBinding) (int64, int64, error) {
	values, err := storage.QueryAll(ctx, tx, r.dialect, `SELECT pending_actual_tokens FROM goal_usage_source_pending
WHERE owner_user_id = ? AND goal_session_key = ? AND source_kind = ? AND scope_round_id = ?
ORDER BY runtime_session_key, source_id, source_round_id`+r.forUpdate(""),
		func(row storage.RowScanner) (int64, error) {
			var current int64
			return current, row.Scan(&current)
		},
		binding.OwnerUserID, binding.GoalSessionKey, binding.SourceKind, binding.ScopeRoundID,
	)
	if err != nil {
		return 0, 0, err
	}
	var total int64
	for _, v := range values {
		total += v
	}
	return int64(len(values)), total, nil
}

func (r *Repository) deleteGoalUsageScopePending(ctx context.Context, tx *sql.Tx, binding protocol.GoalUsageScopeBinding, expectedRows int64) error {
	if _, err := r.exec(ctx, tx, `UPDATE goal_usage_source_checkpoints
SET last_attributed_goal_id = ?, last_attributed_round_id = ?
WHERE EXISTS (
    SELECT 1 FROM goal_usage_source_pending p
    WHERE p.owner_user_id = goal_usage_source_checkpoints.owner_user_id
      AND p.runtime_session_key = goal_usage_source_checkpoints.runtime_session_key
      AND p.source_kind = goal_usage_source_checkpoints.source_kind
      AND p.source_id = goal_usage_source_checkpoints.source_id
      AND p.owner_user_id = ? AND p.goal_session_key = ? AND p.source_kind = ? AND p.scope_round_id = ?
)`,
		binding.GoalID, binding.ScopeRoundID, binding.OwnerUserID, binding.GoalSessionKey, binding.SourceKind, binding.ScopeRoundID,
	); err != nil {
		return err
	}
	affected, err := r.discardGoalUsageSourcePending(ctx, tx, binding)
	if err == nil && affected != expectedRows {
		return fmt.Errorf("goal usage scope claim deleted %d pending rows, expected %d", affected, expectedRows)
	}
	return err
}

func (r *Repository) rejectGoalUsageFinalizationWithPending(ctx context.Context, tx *sql.Tx, goalID string) error {
	trimmedGoalID := strings.TrimSpace(goalID)
	if _, err := storage.QueryAll(ctx, tx, r.dialect, `SELECT owner_user_id, goal_session_key, source_kind, scope_round_id
FROM goal_usage_scope_bindings WHERE goal_id = ?
ORDER BY owner_user_id, goal_session_key, source_kind, scope_round_id`+r.forUpdate(""),
		func(row storage.RowScanner) (goalUsageScopeKey, error) {
			var k goalUsageScopeKey
			return k, row.Scan(&k.ownerUserID, &k.goalSessionKey, &k.sourceKind, &k.scopeRoundID)
		}, trimmedGoalID,
	); err != nil {
		return err
	}
	pendingValues, err := storage.QueryAll(ctx, tx, r.dialect, `SELECT p.pending_actual_tokens
FROM goal_usage_source_pending p
JOIN goal_usage_scope_bindings b
  ON b.owner_user_id = p.owner_user_id AND b.goal_session_key = p.goal_session_key
 AND b.source_kind = p.source_kind AND b.scope_round_id = p.scope_round_id
WHERE b.goal_id = ?
ORDER BY p.owner_user_id, p.runtime_session_key, p.source_kind, p.source_id, p.scope_round_id, p.source_round_id`+r.forUpdate("p"),
		func(row storage.RowScanner) (int64, error) {
			var current int64
			return current, row.Scan(&current)
		}, trimmedGoalID,
	)
	if err != nil {
		return err
	}
	var pendingTokens int64
	for _, v := range pendingValues {
		pendingTokens += v
	}
	if pendingTokens > 0 {
		return fmt.Errorf("%w: goal %q has %d unclaimed child tokens", ErrGoalUsagePending, goalID, pendingTokens)
	}
	if err := r.rejectGoalUsageSourceEvidenceFinalization(ctx, tx, goalID); err != nil {
		return err
	}
	return r.rejectGoalUsageParentFinalization(ctx, tx, goalID)
}
