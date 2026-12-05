// INPUT: Goal 领域对象、optimistic version 与 SQL 方言。
// OUTPUT: session_goals 的持久化读写结果。
// POS: Goal service 与关系数据库之间的仓储边界。
package goal

import (
	"context"
	"database/sql"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// Repository 封装 Goal 领域 SQL 读写。
type Repository struct {
	db         *sql.DB
	isPostgres bool
	dialect    storage.SQLDialect
}

// NewRepository 创建 Goal SQL 仓储。
func NewRepository(cfg config.Config, db *sql.DB) *Repository {
	return &Repository{
		db:         db,
		isPostgres: storage.NormalizeSQLDriver(cfg.DatabaseDriver) == "pgx",
		dialect:    storage.NewSQLDialect(cfg.DatabaseDriver),
	}
}

func (r *Repository) exec(ctx context.Context, executor storage.Executor, query string, args ...any) (sql.Result, error) {
	return storage.Exec(ctx, executor, r.dialect, query, args...)
}

func (r *Repository) execAffected(ctx context.Context, executor storage.Executor, query string, args ...any) (int64, error) {
	return storage.ExecAffected(ctx, executor, r.dialect, query, args...)
}

func (r *Repository) query(ctx context.Context, queryer storage.Queryer, query string, args ...any) (*sql.Rows, error) {
	return queryer.QueryContext(ctx, r.dialect.Rebind(query), args...)
}

func (r *Repository) queryRow(ctx context.Context, queryer storage.Queryer, query string, args ...any) *sql.Row {
	return queryer.QueryRowContext(ctx, r.dialect.Rebind(query), args...)
}

func (r *Repository) forUpdate(alias string) string {
	if !r.isPostgres {
		return ""
	}
	if alias == "" {
		return "\nFOR UPDATE"
	}
	return "\nFOR UPDATE OF " + alias
}

// CreateGoal 创建 Goal。
func (r *Repository) CreateGoal(ctx context.Context, goal protocol.Goal) (*protocol.Goal, error) {
	goal.Usage = goal.Usage.NormalizeTotals()
	if err := r.insertGoal(ctx, r.db, goal); err != nil {
		return nil, err
	}
	return r.GetGoal(ctx, goal.ID)
}

func (r *Repository) insertGoal(ctx context.Context, executor goalEventExecutor, goal protocol.Goal) error {
	goal.Usage = goal.Usage.NormalizeTotals()
	_, err := r.exec(ctx, executor, `INSERT INTO session_goals (
    goal_id, session_key, objective, status, token_budget,
    token_used_input, token_used_output, token_used_cache_creation, token_used_cache_read,
    token_used_reasoning, token_used_total, token_used_actual_total, token_used_actual_estimated,
    usage_finalized, usage_finalized_at, time_used_seconds, continuation_count, empty_progress_count,
    version, created_by, created_at, updated_at, completed_at, blocked_at, last_error, metadata_json
) VALUES (`+storage.Placeholders(26)+`)`,
		goal.ID, goal.SessionKey, goal.Objective, goal.Status, nullInt64Pointer(goal.TokenBudget),
		goal.Usage.InputTokens, goal.Usage.OutputTokens, goal.Usage.CacheCreationInputTokens,
		goal.Usage.CacheReadInputTokens, goal.Usage.ReasoningTokens, goal.Usage.TotalTokens,
		goal.Usage.ActualTotalTokens, goal.Usage.ActualTokensEstimated, goal.UsageFinalized,
		nullableTime(goal.UsageFinalizedAt), goal.TimeUsedSeconds, goal.ContinuationCount,
		goal.EmptyProgressCount, goal.Version, nullString(goal.CreatedBy), goal.CreatedAt.UTC(),
		goal.UpdatedAt.UTC(), nullableTime(goal.CompletedAt), nullableTime(goal.BlockedAt),
		nullString(goal.LastError), marshalMap(goal.Metadata),
	)
	return err
}

// GetGoal 读取指定 Goal。
func (r *Repository) GetGoal(ctx context.Context, goalID string) (*protocol.Goal, error) {
	return storage.QueryOne(ctx, r.db, r.dialect, goalSelectQuery("goal_id = ?"), scanGoal, strings.TrimSpace(goalID))
}

// GetCurrentGoal 读取 session 当前 Goal。
func (r *Repository) GetCurrentGoal(ctx context.Context, sessionKey string) (*protocol.Goal, error) {
	return storage.QueryOne(ctx, r.db, r.dialect,
		goalSelectQuery("session_key = ? AND status IN ('active', 'paused', 'blocked', 'budget_limited', 'usage_limited')"),
		scanGoal, strings.TrimSpace(sessionKey),
	)
}

// ListGoals 返回全部 Goal，用于资源删除时按结构化 session_key 做级联清理。
func (r *Repository) ListGoals(ctx context.Context) ([]protocol.Goal, error) {
	return r.listGoalsWhere(ctx, "1 = 1")
}

// ListCurrentGoals 返回每个 session 当前未终结的 Goal，用于启动投影恢复。
func (r *Repository) ListCurrentGoals(ctx context.Context) ([]protocol.Goal, error) {
	return r.listGoalsWhere(ctx, "status IN ('active', 'paused', 'blocked', 'budget_limited', 'usage_limited')")
}

func (r *Repository) listGoalsWhere(ctx context.Context, predicate string, args ...any) ([]protocol.Goal, error) {
	return storage.QueryAll(ctx, r.db, r.dialect, goalSelectQuery(predicate+" ORDER BY updated_at ASC, goal_id ASC"), scanGoal, args...)
}

// ListRunnableGoals 只返回 continuation controller 可运行的 active Goal。
func (r *Repository) ListRunnableGoals(ctx context.Context, limit int) ([]protocol.Goal, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	return storage.QueryAll(ctx, r.db, r.dialect,
		goalSelectQuery("status = ? AND empty_progress_count < ? AND TRIM(COALESCE(last_error, '')) = '' ORDER BY updated_at ASC, goal_id ASC LIMIT ?"),
		scanGoal, protocol.GoalStatusActive, protocol.GoalContinuationSuppressionThreshold, limit,
	)
}

// UpdateGoal 以 optimistic version 更新 Goal。
func (r *Repository) UpdateGoal(ctx context.Context, goal protocol.Goal, expectedVersion int64) (*protocol.Goal, error) {
	goal.Usage = goal.Usage.NormalizeTotals()
	err := storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		if err := r.updateGoal(ctx, tx, goal, expectedVersion); err != nil {
			return err
		}
		keepRevision := int64(0)
		if protocol.NormalizeGoalStatus(goal.Status) == protocol.GoalStatusActive {
			keepRevision = goal.ObjectiveRevision()
		}
		return r.cancelGoalContinuations(ctx, tx, goal.ID, keepRevision, "Goal lifecycle or objective revision advanced", goal.UpdatedAt)
	})
	if err != nil {
		return nil, err
	}
	return &goal, nil
}

func (r *Repository) updateGoal(ctx context.Context, executor goalEventExecutor, goal protocol.Goal, expectedVersion int64) error {
	goal.Usage = goal.Usage.NormalizeTotals()
	affected, err := r.execAffected(ctx, executor, `UPDATE session_goals
SET objective = ?, status = ?, token_budget = ?,
    token_used_input = ?, token_used_output = ?, token_used_cache_creation = ?,
    token_used_cache_read = ?, token_used_reasoning = ?, token_used_total = ?,
    token_used_actual_total = ?, token_used_actual_estimated = ?,
    usage_finalized = ?, usage_finalized_at = ?, time_used_seconds = ?,
    continuation_count = ?, empty_progress_count = ?, version = ?,
    updated_at = ?, completed_at = ?, blocked_at = ?, last_error = ?, metadata_json = ?
WHERE goal_id = ? AND version = ?`,
		goal.Objective, goal.Status, nullInt64Pointer(goal.TokenBudget),
		goal.Usage.InputTokens, goal.Usage.OutputTokens, goal.Usage.CacheCreationInputTokens,
		goal.Usage.CacheReadInputTokens, goal.Usage.ReasoningTokens, goal.Usage.TotalTokens,
		goal.Usage.ActualTotalTokens, goal.Usage.ActualTokensEstimated, goal.UsageFinalized,
		nullableTime(goal.UsageFinalizedAt), goal.TimeUsedSeconds, goal.ContinuationCount,
		goal.EmptyProgressCount, goal.Version, goal.UpdatedAt.UTC(),
		nullableTime(goal.CompletedAt), nullableTime(goal.BlockedAt),
		nullString(goal.LastError), marshalMap(goal.Metadata), goal.ID, expectedVersion,
	)
	if err == nil && affected == 0 {
		return sql.ErrNoRows
	}
	return err
}

// DeleteGoal 删除指定 Goal。
func (r *Repository) DeleteGoal(ctx context.Context, goalID string) (bool, error) {
	goalID = strings.TrimSpace(goalID)
	return storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (bool, error) {
		if _, err := r.lockUsageSourceGoal(ctx, tx, goalID); err == sql.ErrNoRows {
			return false, nil
		} else if err != nil {
			return false, err
		}
		for _, table := range []string{"goal_usage_source_pending", "goal_usage_source_evidence"} {
			if _, err := r.exec(ctx, tx, `DELETE FROM `+table+`
WHERE EXISTS (
    SELECT 1 FROM goal_usage_scope_bindings b
    WHERE b.owner_user_id = `+table+`.owner_user_id
      AND b.goal_session_key = `+table+`.goal_session_key
      AND b.source_kind = `+table+`.source_kind
      AND b.scope_round_id = `+table+`.scope_round_id
      AND b.goal_id = ?
)`, goalID); err != nil {
				return false, err
			}
		}
		if _, err := r.exec(ctx, tx, `DELETE FROM goal_usage_parent_ledger
WHERE attributed_goal_id = ?
   OR EXISTS (
    SELECT 1 FROM goal_usage_scope_bindings b
    WHERE b.owner_user_id = goal_usage_parent_ledger.owner_user_id
      AND b.goal_session_key = goal_usage_parent_ledger.goal_session_key
      AND b.scope_round_id = goal_usage_parent_ledger.scope_round_id
      AND b.goal_id = ?
)`, goalID, goalID); err != nil {
			return false, err
		}
		if _, err := r.exec(ctx, tx, `UPDATE goal_usage_scope_bindings SET state = 'closed', goal_id = NULL, closed_at = CURRENT_TIMESTAMP WHERE goal_id = ?`, goalID); err != nil {
			return false, err
		}
		if _, err := r.exec(ctx, tx, `DELETE FROM goal_events WHERE goal_id = ?`, goalID); err != nil {
			return false, err
		}
		affected, err := r.execAffected(ctx, tx, `DELETE FROM session_goals WHERE goal_id = ?`, goalID)
		return affected > 0, err
	})
}

func (r *Repository) bind(position int) string {
	return r.dialect.Bind(position)
}

func (r *Repository) bindList(count int) string {
	return r.dialect.BindList(count)
}
