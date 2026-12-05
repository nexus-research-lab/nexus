// INPUT: pending Room Dispatch、consumer lease、delivery receipt 与 retry schedule。
// OUTPUT: 可恢复的 outbox claim/deliver/retry CAS，以及永久失效 contract 的 terminal cancel；显式续跑保留可再次恢复的责任。
// POS: Assignment 事务之后的可靠 Room 投递状态机；不依赖 realtime 服务。
package orchestration

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

var dispatchOutboxSpec = outboxSpec[protocol.ExecutionDispatch]{
	table:           "execution_dispatches",
	idCol:           "dispatch_id",
	alias:           "dispatch",
	selectFn:        (*Repository).dispatchSelect,
	scanFn:          scanDispatch,
	listExtraWhere:  "dispatch.kind IN ('room_public', 'room_directed')",
	claimExtraWhere: "kind IN ('room_public', 'room_directed')",
	pendingStatuses: "'pending', 'failed'",
	maxListLimit:    256,
	clearErrOnClaim: true,
	requireLeaseExp: true,
	isRetryTerminal: func(item protocol.ExecutionDispatch) bool {
		return item.Status == protocol.ExecutionDispatchStatusDelivered
	},
}

// ListAvailableRoomDispatches 返回当前可 claim 的 Room outbox 项。
// 返回结果只是候选快照；真正互斥由 ClaimDispatch 的单行 CAS 保证。
func (r *Repository) ListAvailableRoomDispatches(ctx context.Context, limit int) ([]protocol.ExecutionDispatch, error) {
	return listAvailableOutbox(ctx, r, dispatchOutboxSpec, limit)
}

// ClaimDispatch 通过 lease + row version 原子认领一个候选 Dispatch。
func (r *Repository) ClaimDispatch(
	ctx context.Context,
	dispatchID string,
	expectedVersion int64,
	leaseOwner string,
	leaseDuration time.Duration,
) (*protocol.ExecutionDispatch, error) {
	return claimOutbox(ctx, r, dispatchOutboxSpec, dispatchID, expectedVersion, leaseOwner, leaseDuration,
		"dispatch id, expected version and lease owner are required")
}

// MarkDispatchDelivered 仅允许当前 lease owner ACK 自己 claim 的 row version。
// 同一 receipt 的重复 ACK 返回当前 delivered row，不产生第二次变化。
func (r *Repository) MarkDispatchDelivered(
	ctx context.Context,
	dispatchID string,
	expectedVersion int64,
	leaseOwner string,
	handoffID string,
	queueItemID string,
) (*protocol.ExecutionDispatch, error) {
	dispatchID = strings.TrimSpace(dispatchID)
	leaseOwner = strings.TrimSpace(leaseOwner)
	handoffID = strings.TrimSpace(handoffID)
	queueItemID = strings.TrimSpace(queueItemID)
	if dispatchID == "" || leaseOwner == "" || expectedVersion <= 0 {
		return nil, fmt.Errorf("%w: dispatch id, expected version and lease owner are required", ErrInvariant)
	}
	return markDeliveredOutbox(ctx, r, dispatchOutboxSpec, dispatchID, expectedVersion, leaseOwner,
		nullString(handoffID), nullString(queueItemID),
		func(cur protocol.ExecutionDispatch) bool {
			return cur.Status == protocol.ExecutionDispatchStatusDelivered &&
				cur.HandoffID == handoffID && cur.QueueItemID == queueItemID
		},
	)
}

// RetryDispatch 释放当前 lease，并把同一 outbox row 安排到未来重试。
func (r *Repository) RetryDispatch(
	ctx context.Context,
	dispatchID string,
	expectedVersion int64,
	leaseOwner string,
	retryAt time.Time,
	cause string,
) (*protocol.ExecutionDispatch, error) {
	return retryOutbox(ctx, r, dispatchOutboxSpec, dispatchID, expectedVersion, leaseOwner, retryAt, cause,
		"dispatch id, expected version, lease owner and cause are required")
}

// CancelDispatch 终止一个已 claim、但无法完成权威 Room 投递的 Dispatch。
//
// 若它仍是尚未启动的 current responsibility，取消必须在同一事务释放
// Assignment、终结 pending Attempt、推进 Execution version 并记录审计事件；
// 否则仅终结 outbox row，避免误伤已经开始或已被其他控制路径收束的执行。
func (r *Repository) CancelDispatch(
	ctx context.Context,
	dispatchID string,
	expectedVersion int64,
	leaseOwner string,
	reason string,
) (*protocol.ExecutionDispatch, error) {
	dispatchID = strings.TrimSpace(dispatchID)
	leaseOwner = strings.TrimSpace(leaseOwner)
	reason = strings.TrimSpace(reason)
	if dispatchID == "" || expectedVersion <= 0 || leaseOwner == "" || reason == "" {
		return nil, fmt.Errorf("%w: dispatch cancellation identity, lease owner and reason are required", ErrInvariant)
	}
	existing, err := storage.WithTxValue(ctx, r.db, func(tx *sql.Tx) (*protocol.ExecutionDispatch, error) {
		current, err := r.getDispatch(ctx, tx, dispatchID)
		if err != nil {
			return nil, err
		}
		if current == nil {
			return nil, ErrDispatchLease
		}
		if current.Status == protocol.ExecutionDispatchStatusCancelled ||
			current.Status == protocol.ExecutionDispatchStatusDelivered {
			return current, nil
		}
		if current.Status != protocol.ExecutionDispatchStatusClaimed ||
			current.Version != expectedVersion ||
			current.LeaseOwner != leaseOwner {
			return nil, ErrDispatchLease
		}
		now := r.currentTime()
		assignment, err := r.getAssignment(ctx, tx, current.AssignmentID)
		if err != nil {
			return nil, err
		}
		releaseResponsibility := assignment != nil &&
			assignment.ExecutionID == current.ExecutionID &&
			assignment.PlanID == current.PlanID &&
			assignment.WorkItemID == current.WorkItemID &&
			assignment.SpecID == current.SpecID &&
			assignment.Status == protocol.WorkAssignmentStatusAssigned
		if releaseResponsibility {
			var runningAttempts int
			if err = r.queryRow(ctx, tx, `SELECT COUNT(1) FROM execution_attempts WHERE assignment_id = ? AND status = 'running'`, current.AssignmentID).Scan(&runningAttempts); err != nil {
				return nil, err
			}
			releaseResponsibility = runningAttempts == 0
		}
		if releaseResponsibility {
			affected, updateErr := r.execAffected(ctx, tx, `
UPDATE executions
SET version = version + 1, updated_at = ?
WHERE execution_id = ?
  AND status IN ('active', 'waiting', 'paused')
  AND EXISTS (
      SELECT 1 FROM execution_plan_revisions plan
      WHERE plan.execution_id = executions.execution_id AND plan.plan_id = ? AND plan.status = 'active'
  )
  AND EXISTS (
      SELECT 1 FROM execution_plan_items item
      JOIN execution_work_item_states state
        ON state.execution_id = item.execution_id AND state.work_item_id = item.work_item_id
      WHERE item.execution_id = executions.execution_id
        AND item.plan_id = ? AND item.work_item_id = ? AND item.spec_id = ?
        AND state.current_spec_id = item.spec_id AND state.status = 'open'
  )`,
				r.timestamp(now), current.ExecutionID, current.PlanID,
				current.PlanID, current.WorkItemID, current.SpecID,
			)
			if updateErr != nil {
				return nil, updateErr
			}
			releaseResponsibility = affected == 1
		}
		affected, err := r.execAffected(ctx, tx, `
UPDATE execution_dispatches
SET status = 'cancelled', version = version + 1, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?, last_error = ?
WHERE dispatch_id = ? AND version = ? AND status = 'claimed' AND lease_owner = ?`,
			r.timestamp(now), reason, dispatchID, expectedVersion, leaseOwner,
		)
		if err != nil {
			return nil, err
		}
		if affected != 1 {
			return nil, ErrDispatchLease
		}
		if releaseResponsibility {
			attemptStatus := protocol.WorkAttemptStatusCancelled
			assignmentStatus := protocol.WorkAssignmentStatusReleased
			assignmentVersion := assignment.Version + 1
			if assignment.Metadata["user_continuation"] == true {
				// 显式续跑在投递取消后保持可恢复责任，包括新 stop 覆盖 durable outbox 的场景。
				attemptStatus = protocol.WorkAttemptStatusInterrupted
				assignmentStatus = assignment.Status
				assignmentVersion = assignment.Version
			}
			if _, err = r.exec(ctx, tx, `
UPDATE execution_attempts
SET status = ?, failure_reason = ?, version = version + 1, finished_at = ?
WHERE assignment_id = ? AND dispatch_id = ? AND status = 'pending'`,
				attemptStatus, "permanent dispatch failure: "+reason, r.timestamp(now), current.AssignmentID, current.ID,
			); err != nil {
				return nil, err
			}
			if assignmentStatus == protocol.WorkAssignmentStatusReleased {
				assignmentResult, updateErr := r.exec(ctx, tx, `
UPDATE execution_work_assignments
SET status = 'released', version = version + 1, released_at = ?
WHERE assignment_id = ? AND version = ? AND status = 'assigned'`,
					r.timestamp(now), assignment.ID, assignment.Version,
				)
				if updateErr != nil {
					return nil, updateErr
				}
				if err = requireOne(assignmentResult); err != nil {
					return nil, err
				}
			}
			if err = r.insertEvent(ctx, tx, protocol.ExecutionEvent{
				ID:            "event-dispatch-cancel-" + current.ID,
				ExecutionID:   current.ExecutionID,
				Type:          protocol.ExecutionEventStatusChanged,
				EntityType:    protocol.ExecutionEntityAssignment,
				EntityID:      assignment.ID,
				EntityVersion: assignmentVersion,
				ActorKind:     protocol.ExecutionActorSystem,
				ActorID:       leaseOwner,
				CommandID:     "cancel-dispatch-" + current.ID,
				PlanID:        current.PlanID,
				WorkItemID:    current.WorkItemID,
				SpecID:        current.SpecID,
				AssignmentID:  assignment.ID,
				DispatchID:    current.ID,
				Payload: map[string]any{
					"reason":            reason,
					"dispatch_status":   protocol.ExecutionDispatchStatusCancelled,
					"assignment_status": assignmentStatus,
					"attempt_status":    attemptStatus,
				},
				CreatedAt: now,
			}); err != nil {
				return nil, err
			}
		}
		return nil, nil
	})
	if err != nil {
		return nil, err
	}
	if existing != nil {
		return existing, nil
	}
	return r.getDispatch(ctx, r.db, dispatchID)
}

func (r *Repository) getDispatch(ctx context.Context, queryer sqlQueryer, dispatchID string) (*protocol.ExecutionDispatch, error) {
	return getOutbox(ctx, r, queryer, dispatchOutboxSpec, dispatchID)
}
