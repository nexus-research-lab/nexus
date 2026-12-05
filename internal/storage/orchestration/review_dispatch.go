// INPUT: 跨 Agent Room Submission 的 review-return outbox、consumer lease、delivery receipt 与 retry schedule。
// OUTPUT: 跨 Agent review 与 Submission 同事务创建、可恢复 claim/deliver/retry/cancel；自审不制造回投。
// POS: review 回交不复用 worker Assignment Dispatch，也不伪造 reviewer Attempt。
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

var reviewDispatchOutboxSpec = outboxSpec[protocol.ExecutionReviewDispatch]{
	table:          "execution_review_dispatches",
	idCol:          "review_dispatch_id",
	alias:          "review_dispatch",
	selectFn:       (*Repository).reviewDispatchSelect,
	scanFn:         scanReviewDispatch,
	listFromExtra:  "JOIN executions execution ON execution.execution_id = review_dispatch.execution_id",
	listExtraWhere: "execution.status IN ('active', 'waiting')",
	claimExtraWhere: `EXISTS (
      SELECT 1
      FROM executions execution
      JOIN execution_plan_revisions plan
        ON plan.plan_id = execution_review_dispatches.plan_id
       AND plan.execution_id = execution.execution_id
       AND plan.status = 'active'
      JOIN execution_work_assignments assignment
        ON assignment.assignment_id = execution_review_dispatches.assignment_id
       AND assignment.execution_id = execution_review_dispatches.execution_id
       AND assignment.plan_id = execution_review_dispatches.plan_id
       AND assignment.work_item_id = execution_review_dispatches.work_item_id
       AND assignment.spec_id = execution_review_dispatches.spec_id
       AND assignment.return_to_agent_id = execution_review_dispatches.target_agent_id
       AND assignment.status = 'active'
      WHERE execution.execution_id = execution_review_dispatches.execution_id
        AND execution.status IN ('active', 'waiting')
        AND NOT EXISTS (
            SELECT 1 FROM execution_acceptances acceptance
            WHERE acceptance.submission_id = execution_review_dispatches.submission_id
        )
  )`,
	pendingStatuses: "'pending', 'failed'",
	maxListLimit:    256,
	clearErrOnClaim: true,
	requireLeaseExp: true,
	isRetryTerminal: func(item protocol.ExecutionReviewDispatch) bool {
		return item.Status == protocol.ExecutionReviewDispatchStatusDelivered ||
			item.Status == protocol.ExecutionReviewDispatchStatusCancelled
	},
}

func (r *Repository) normalizeReviewDispatch(
	source *protocol.ExecutionReviewDispatch,
	submission protocol.WorkSubmission,
	assignment protocol.WorkAssignment,
	meta CommandMeta,
	now time.Time,
) (*protocol.ExecutionReviewDispatch, error) {
	crossAgentReview := strings.TrimSpace(assignment.ReturnToAgentID) != strings.TrimSpace(assignment.OwnerAgentID)
	if source == nil {
		if assignment.Metadata["dispatch_policy"] == true {
			return nil, fmt.Errorf("%w: scheduled work requires review dispatch", ErrInvariant)
		}
		// self 同时用于 DM 与 Room，只有服务层提供的回投才能证明这是 Room 跨 Agent 审核。
		if assignment.Strategy != protocol.AssignmentStrategyRoomMember || !crossAgentReview {
			return nil, nil
		}
		return nil, fmt.Errorf("%w: cross-Agent Room Submission requires a review-return Dispatch", ErrInvariant)
	}
	if !crossAgentReview && assignment.Metadata["dispatch_policy"] != true {
		return nil, fmt.Errorf("%w: self-review Assignment must not create a review-return Dispatch", ErrInvariant)
	}
	item := *source
	item.ID = strings.TrimSpace(item.ID)
	item.ExecutionID = submission.ExecutionID
	item.PlanID = submission.PlanID
	item.WorkItemID = submission.WorkItemID
	item.SpecID = submission.SpecID
	item.AssignmentID = submission.AssignmentID
	item.SubmissionID = submission.ID
	item.CommandID = strings.TrimSpace(meta.CommandID)
	requestedTarget := strings.TrimSpace(item.TargetAgentID)
	item.TargetAgentID = strings.TrimSpace(assignment.ReturnToAgentID)
	if requestedTarget != "" && requestedTarget != item.TargetAgentID {
		return nil, fmt.Errorf("%w: review-return target differs from Assignment return target", ErrInvariant)
	}
	item.DedupeKey = strings.TrimSpace(item.DedupeKey)
	item.Instruction = strings.TrimSpace(item.Instruction)
	if item.DedupeKey == "" {
		item.DedupeKey = "review-return:" + submission.ID
	}
	if item.ID == "" || item.CommandID == "" || item.TargetAgentID == "" || item.Instruction == "" {
		return nil, fmt.Errorf("%w: review-return Dispatch identity, target and instruction are required", ErrInvariant)
	}
	if item.Status == "" {
		item.Status = protocol.ExecutionReviewDispatchStatusPending
	}
	if item.Status != protocol.ExecutionReviewDispatchStatusPending {
		return nil, fmt.Errorf("%w: new review-return Dispatch must be pending", ErrInvariant)
	}
	item.DeliveryAttempts = 0
	item.Version = 1
	item.AvailableAt = timeOr(item.AvailableAt, now)
	item.CreatedAt = timeOr(item.CreatedAt, now)
	item.UpdatedAt = item.CreatedAt
	item.HandoffID = ""
	item.QueueItemID = ""
	item.LeaseOwner = ""
	item.LeaseExpiresAt = nil
	item.ClaimedAt = nil
	item.DeliveredAt = nil
	item.LastError = ""
	return &item, nil
}

func (r *Repository) insertReviewDispatch(ctx context.Context, tx *sql.Tx, item protocol.ExecutionReviewDispatch) error {
	metadataJSON, err := marshalMap(item.Metadata)
	if err != nil {
		return err
	}
	_, err = r.exec(ctx, tx, `
INSERT INTO execution_review_dispatches (
    review_dispatch_id, execution_id, plan_id, work_item_id, spec_id,
    assignment_id, submission_id, command_id, dedupe_key, target_agent_id,
    status, instruction, handoff_id, queue_item_id, delivery_attempts, version,
    available_at, lease_owner, lease_expires_at, created_at, updated_at,
    claimed_at, delivered_at, last_error, metadata_json
) VALUES (`+storage.Placeholders(24)+`,`+r.jsonPlaceholder()+`)`,
		item.ID, item.ExecutionID, item.PlanID, item.WorkItemID, item.SpecID,
		item.AssignmentID, item.SubmissionID, item.CommandID, item.DedupeKey,
		item.TargetAgentID, item.Status, item.Instruction, nullString(item.HandoffID),
		nullString(item.QueueItemID), item.DeliveryAttempts, item.Version,
		r.timestamp(item.AvailableAt), nullString(item.LeaseOwner),
		nullTime(item.LeaseExpiresAt), r.timestamp(item.CreatedAt),
		r.timestamp(item.UpdatedAt), nullTime(item.ClaimedAt),
		nullTime(item.DeliveredAt), nullString(item.LastError), metadataJSON,
	)
	return err
}

// ListAvailableReviewDispatches 返回 active/waiting Room Execution 当前可 claim 的回交项。
func (r *Repository) ListAvailableReviewDispatches(ctx context.Context, limit int) ([]protocol.ExecutionReviewDispatch, error) {
	return listAvailableOutbox(ctx, r, reviewDispatchOutboxSpec, limit)
}

// ClaimReviewDispatch 用 lease + row version 认领一个仍待 review 的 Submission 回交。
func (r *Repository) ClaimReviewDispatch(
	ctx context.Context,
	dispatchID string,
	expectedVersion int64,
	leaseOwner string,
	leaseDuration time.Duration,
) (*protocol.ExecutionReviewDispatch, error) {
	return claimOutbox(ctx, r, reviewDispatchOutboxSpec, dispatchID, expectedVersion, leaseOwner, leaseDuration,
		"review dispatch id, expected version and lease owner are required")
}

// MarkReviewDispatchDelivered ACK 已同步落入 Room durable handoff/queue。
func (r *Repository) MarkReviewDispatchDelivered(
	ctx context.Context,
	dispatchID string,
	expectedVersion int64,
	leaseOwner string,
	handoffID string,
	queueItemID string,
) (*protocol.ExecutionReviewDispatch, error) {
	dispatchID = strings.TrimSpace(dispatchID)
	leaseOwner = strings.TrimSpace(leaseOwner)
	handoffID = strings.TrimSpace(handoffID)
	queueItemID = strings.TrimSpace(queueItemID)
	if dispatchID == "" || expectedVersion <= 0 || leaseOwner == "" || queueItemID == "" {
		return nil, fmt.Errorf("%w: review delivery identity and receipt are required", ErrInvariant)
	}
	if handoffID == "" {
		var scope protocol.ExecutionScopeKind
		if err := r.queryRow(ctx, r.db, `SELECT e.scope_kind FROM execution_review_dispatches d JOIN executions e ON e.execution_id = d.execution_id WHERE d.review_dispatch_id = ?`, dispatchID).Scan(&scope); err != nil {
			return nil, err
		}
		if scope != protocol.ExecutionScopeDM {
			return nil, fmt.Errorf("%w: Room review requires a handoff receipt", ErrInvariant)
		}
	}
	return markDeliveredOutbox(ctx, r, reviewDispatchOutboxSpec, dispatchID, expectedVersion, leaseOwner,
		handoffID, queueItemID,
		func(cur protocol.ExecutionReviewDispatch) bool {
			return cur.Status == protocol.ExecutionReviewDispatchStatusDelivered &&
				cur.HandoffID == handoffID && cur.QueueItemID == queueItemID
		},
	)
}

// RetryReviewDispatch 释放当前 lease 并按同一 outbox row 重试。
func (r *Repository) RetryReviewDispatch(
	ctx context.Context,
	dispatchID string,
	expectedVersion int64,
	leaseOwner string,
	retryAt time.Time,
	cause string,
) (*protocol.ExecutionReviewDispatch, error) {
	return retryOutbox(ctx, r, reviewDispatchOutboxSpec, dispatchID, expectedVersion, leaseOwner, retryAt, cause,
		"review retry identity, lease owner and cause are required")
}

// CancelReviewDispatch 收束已 claim 但不再允许投递的迟到回交。
func (r *Repository) CancelReviewDispatch(
	ctx context.Context,
	dispatchID string,
	expectedVersion int64,
	leaseOwner string,
	reason string,
) (*protocol.ExecutionReviewDispatch, error) {
	dispatchID = strings.TrimSpace(dispatchID)
	leaseOwner = strings.TrimSpace(leaseOwner)
	reason = strings.TrimSpace(reason)
	if dispatchID == "" || expectedVersion <= 0 || leaseOwner == "" || reason == "" {
		return nil, fmt.Errorf("%w: review cancellation identity, lease owner and reason are required", ErrInvariant)
	}
	now := r.currentTime()
	affected, err := r.execAffected(ctx, r.db, `
UPDATE execution_review_dispatches
SET status = 'cancelled', version = version + 1, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?, last_error = ?
WHERE review_dispatch_id = ? AND version = ? AND status = 'claimed' AND lease_owner = ?`,
		r.timestamp(now), reason, dispatchID, expectedVersion, leaseOwner,
	)
	if err != nil {
		return nil, err
	}
	if affected != 1 {
		current, getErr := getOutbox(ctx, r, r.db, reviewDispatchOutboxSpec, dispatchID)
		if getErr != nil {
			return nil, getErr
		}
		if current != nil && reviewDispatchOutboxSpec.isRetryTerminal(*current) {
			return current, nil
		}
		return nil, ErrDispatchLease
	}
	return getOutbox(ctx, r, r.db, reviewDispatchOutboxSpec, dispatchID)
}
