// INPUT: Execution aggregate root、Goal binding 与 completion command。
// OUTPUT: Execution 创建/查询、managed WorkGraph 当前/历史选择、无损 Goal 绑定及 completion receipt 同事务终结。
// POS: Execution 生命周期的 SQL 真相边界。
package orchestration

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

// Create 原子创建 Execution 与 execution_created event。
func (r *Repository) Create(ctx context.Context, command CreateCommand) (*protocol.ExecutionSnapshot, error) {
	if err := validateMeta(command.Meta); err != nil {
		return nil, err
	}
	item := command.Execution
	item.ID = strings.TrimSpace(item.ID)
	item.OwnerUserID = strings.TrimSpace(item.OwnerUserID)
	item.SessionKey = strings.TrimSpace(item.SessionKey)
	item.Objective = strings.TrimSpace(item.Objective)
	if item.ID == "" || item.OwnerUserID == "" || item.SessionKey == "" || item.Objective == "" {
		return nil, fmt.Errorf("%w: execution identity, owner, session and objective are required", ErrInvariant)
	}
	if err := protocol.ValidateExecutionProjectionLimit("completion_criteria", len(item.CompletionCriteria)); err != nil {
		return nil, err
	}
	switch item.ScopeKind {
	case protocol.ExecutionScopeDM:
		if strings.TrimSpace(item.RoomID) != "" || strings.TrimSpace(item.ConversationID) != "" {
			return nil, fmt.Errorf("%w: DM execution cannot carry Room identity", ErrInvariant)
		}
	case protocol.ExecutionScopeRoom:
		if strings.TrimSpace(item.RoomID) == "" || strings.TrimSpace(item.ConversationID) == "" {
			return nil, fmt.Errorf("%w: Room execution requires room and conversation identity", ErrInvariant)
		}
	default:
		return nil, fmt.Errorf("%w: execution scope %q is invalid", ErrInvariant, item.ScopeKind)
	}
	if item.Version != 0 && item.Version != 1 {
		return nil, fmt.Errorf("%w: new execution version must be 1", ErrInvariant)
	}
	item.Version = 1
	now := r.currentTime()
	item.CreatedAt = timeOr(item.CreatedAt, now)
	item.UpdatedAt = timeOr(item.UpdatedAt, item.CreatedAt)
	criteriaJSON, err := marshalSlice(item.CompletionCriteria)
	if err != nil {
		return nil, err
	}
	metadataJSON, err := marshalMap(item.Metadata)
	if err != nil {
		return nil, err
	}
	if existing, findErr := r.findEventByCommand(ctx, r.db, item.ID, command.Meta.CommandID); findErr != nil {
		return nil, findErr
	} else if existing != nil {
		if existing.Type != protocol.ExecutionEventCreated {
			return nil, ErrCommandConflict
		}
		return r.GetSnapshot(ctx, item.ID)
	}

	err = storage.WithTx(ctx, r.db, func(tx *sql.Tx) error {
		if err := r.insertExecutionRow(ctx, tx, item, criteriaJSON, metadataJSON); err != nil {
			return err
		}
		if err := r.ensureGoalConfirmationReceiptTx(ctx, tx, item); err != nil {
			return err
		}
		return r.insertEvent(ctx, tx, r.commandEvent(item.ID, protocol.ExecutionEventCreated, command.Meta, protocol.ExecutionEvent{
			EntityType:    protocol.ExecutionEntityExecution,
			EntityID:      item.ID,
			EntityVersion: item.Version,
			GoalID:        item.GoalID,
		}))
	})
	if err != nil {
		if existing, findErr := r.findEventByCommand(ctx, r.db, item.ID, command.Meta.CommandID); findErr == nil && existing != nil {
			if existing.Type == protocol.ExecutionEventCreated {
				return r.GetSnapshot(ctx, item.ID)
			}
			return nil, ErrCommandConflict
		}
		return nil, err
	}
	return r.GetSnapshot(ctx, item.ID)
}

// Get 按稳定 ID 读取 Execution。
func (r *Repository) Get(ctx context.Context, executionID string) (*protocol.Execution, error) {
	return r.getExecution(ctx, r.db, executionID)
}

// FindCurrent 返回 session 最近的未终结 Execution。
func (r *Repository) FindCurrent(ctx context.Context, ownerUserID string, sessionKey string) (*protocol.Execution, error) {
	return storage.QueryOne(ctx, r.db, r.dialect, r.executionSelect()+`
WHERE owner_user_id = ? AND session_key = ? AND status IN ('active', 'waiting', 'paused')
ORDER BY updated_at DESC, execution_id DESC LIMIT 1`,
		scanExecution, strings.TrimSpace(ownerUserID), strings.TrimSpace(sessionKey),
	)
}

// FindCurrentManaged 返回 session 最近的未终结 managed Execution。只有 active
// Plan 已包含 Work Item 时才算正式 WorkGraph，transient Execution 不得替换旧图。
func (r *Repository) FindCurrentManaged(ctx context.Context, ownerUserID string, sessionKey string) (*protocol.Execution, error) {
	return r.findManagedExecution(ctx, ownerUserID, sessionKey, true)
}

// FindLatestManaged 返回 session 最近一次正式 WorkGraph，包含 terminal 结果供 UI
// 回看；后续 transient Execution 或 planless runtime round 不参与替换。
func (r *Repository) FindLatestManaged(ctx context.Context, ownerUserID string, sessionKey string) (*protocol.Execution, error) {
	return r.findManagedExecution(ctx, ownerUserID, sessionKey, false)
}

const managedExecutionExistsSQL = `
  AND EXISTS (
      SELECT 1 FROM execution_plan_revisions plan
      JOIN execution_plan_items item ON item.plan_id = plan.plan_id AND item.execution_id = plan.execution_id
      WHERE plan.execution_id = executions.execution_id AND plan.status = 'active'
  )`

// ListManaged 返回 session 的 managed Execution 历史，供用户回看并提炼 Workflow。
func (r *Repository) ListManaged(ctx context.Context, ownerUserID string, sessionKey string, limit int) ([]protocol.Execution, error) {
	return r.listManaged(ctx, r.db, ownerUserID, sessionKey, limit)
}

func (r *Repository) listManaged(ctx context.Context, queryer sqlQueryer, ownerUserID, sessionKey string, limit int) ([]protocol.Execution, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	return storage.QueryAll(ctx, queryer, r.dialect, r.executionSelect()+`
WHERE executions.owner_user_id = ? AND executions.session_key = ?`+managedExecutionExistsSQL+`
ORDER BY executions.updated_at DESC, executions.execution_id DESC LIMIT ?`,
		scanExecution, strings.TrimSpace(ownerUserID), strings.TrimSpace(sessionKey), limit,
	)
}

func (r *Repository) findManagedExecution(ctx context.Context, ownerUserID string, sessionKey string, currentOnly bool) (*protocol.Execution, error) {
	statusPredicate := ""
	if currentOnly {
		statusPredicate = ` AND executions.status IN ('active', 'waiting', 'paused')`
	}
	return storage.QueryOne(ctx, r.db, r.dialect, r.executionSelect()+`
WHERE executions.owner_user_id = ? AND executions.session_key = ?`+statusPredicate+managedExecutionExistsSQL+`
ORDER BY executions.updated_at DESC, executions.execution_id DESC LIMIT 1`,
		scanExecution, strings.TrimSpace(ownerUserID), strings.TrimSpace(sessionKey),
	)
}

// FindCurrentByGoal 返回与指定 Goal objective revision 绑定的唯一未终结 Execution。
func (r *Repository) FindCurrentByGoal(ctx context.Context, goalID string, goalObjectiveRevision int64) (*protocol.Execution, error) {
	return storage.QueryOne(ctx, r.db, r.dialect, r.executionSelect()+`
WHERE goal_id = ? AND goal_objective_revision = ? AND status IN ('active', 'waiting', 'paused') LIMIT 1`,
		scanExecution, strings.TrimSpace(goalID), goalObjectiveRevision,
	)
}

// FindByGoalRevision 返回与指定 Goal objective revision 绑定的最近 Execution，
// 包含 terminal 状态，供 Goal binding inspector 校验历史双向绑定。
func (r *Repository) FindByGoalRevision(ctx context.Context, goalID string, goalObjectiveRevision int64) (*protocol.Execution, error) {
	return storage.QueryOne(ctx, r.db, r.dialect, r.executionSelect()+`
WHERE goal_id = ? AND goal_objective_revision = ? ORDER BY updated_at DESC, execution_id DESC LIMIT 1`,
		scanExecution, strings.TrimSpace(goalID), goalObjectiveRevision,
	)
}

// BindGoal 无损绑定 Goal identity，不重建 Plan 或 Work Item。
func (r *Repository) BindGoal(ctx context.Context, command BindGoalCommand) (*protocol.ExecutionSnapshot, error) {
	item := command.Execution
	item.ID = strings.TrimSpace(item.ID)
	item.GoalID = strings.TrimSpace(item.GoalID)
	if item.ID == "" || item.GoalID == "" || item.GoalObjectiveRevision <= 0 ||
		item.GoalActivationOrigin == "" || item.GoalActivationReason == "" {
		return nil, fmt.Errorf("%w: complete Goal binding is required", ErrInvariant)
	}
	return r.runMutation(ctx, item.ID, command.ExpectedExecutionVersion, command.Meta, protocol.ExecutionEventPromoted,
		func(tx *sql.Tx) (protocol.ExecutionEvent, error) {
			// 与 CreateWithPlan 共享同一 Goal-revision 唯一占坑，避免并发绑定同一 Goal revision。
			storedExecution, err := r.getExecution(ctx, tx, item.ID)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if storedExecution == nil {
				return protocol.ExecutionEvent{}, sql.ErrNoRows
			}
			claimExecution := item
			claimExecution.OwnerUserID = storedExecution.OwnerUserID
			if err = r.claimGoalExecutionMaterialization(ctx, tx, claimExecution, command.Meta.CommandID, timeOr(command.Meta.CreatedAt, r.currentTime())); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			result, err := r.exec(ctx, tx, `
UPDATE executions
SET goal_id = ?, goal_objective_revision = ?, goal_activation_origin = ?, goal_activation_reason = ?
WHERE execution_id = ? AND version = ? AND goal_id IS NULL`,
				item.GoalID, item.GoalObjectiveRevision, item.GoalActivationOrigin,
				item.GoalActivationReason, item.ID, command.ExpectedExecutionVersion+1,
			)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if err = requireOne(result); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			storedExecution.GoalID = item.GoalID
			storedExecution.GoalObjectiveRevision = item.GoalObjectiveRevision
			storedExecution.GoalActivationOrigin = item.GoalActivationOrigin
			storedExecution.GoalActivationReason = item.GoalActivationReason
			if err = r.ensureGoalConfirmationReceiptTx(ctx, tx, *storedExecution); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			return protocol.ExecutionEvent{
				EntityType:    protocol.ExecutionEntityExecution,
				EntityID:      item.ID,
				EntityVersion: command.ExpectedExecutionVersion + 1,
				GoalID:        item.GoalID,
			}, nil
		},
	)
}

// Complete 在全部 CompletionBlockers 消失后完成 Execution。
func (r *Repository) Complete(ctx context.Context, command CompleteCommand) (*protocol.ExecutionSnapshot, error) {
	return r.runMutation(ctx, command.ExecutionID, command.ExpectedExecutionVersion, command.Meta, protocol.ExecutionEventCompleted,
		func(tx *sql.Tx) (protocol.ExecutionEvent, error) {
			snapshot, err := r.getSnapshot(ctx, tx, command.ExecutionID)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if snapshot == nil {
				return protocol.ExecutionEvent{}, sql.ErrNoRows
			}
			if len(snapshot.CompletionBlockers) > 0 {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: %s", ErrCompletionBlocked, strings.Join(snapshot.CompletionBlockers, ", "))
			}
			completedAt := timeOr(command.CompletedAt, r.currentTime())
			result, err := r.exec(ctx, tx, `
UPDATE executions SET status = 'completed', completed_at = ?
WHERE execution_id = ? AND version = ? AND status IN ('active', 'waiting')`,
				r.timestamp(completedAt), command.ExecutionID, command.ExpectedExecutionVersion+1,
			)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if err = requireOne(result); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			if err = r.completeCompletionAuditTx(ctx, tx, command.ExecutionID, completedAt); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			return protocol.ExecutionEvent{
				EntityType:    protocol.ExecutionEntityExecution,
				EntityID:      command.ExecutionID,
				EntityVersion: command.ExpectedExecutionVersion + 1,
			}, nil
		},
	)
}

func requireOne(result sql.Result) error {
	affected, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if affected != 1 {
		return ErrVersionConflict
	}
	return nil
}
