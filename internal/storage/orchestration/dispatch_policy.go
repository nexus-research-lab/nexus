// INPUT: Coordinator-authorized policy replacement or a ready exact policy claim.
// OUTPUT: CAS policy receipts and atomic Assignment/Attempt/outbox admission.
// POS: Declarative routing persistence; waiting and queue delivery never replay business effects.
package orchestration

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"github.com/nexus-research-lab/nexus/internal/protocol"
	"github.com/nexus-research-lab/nexus/internal/storage"
)

type ConfigureDispatchCommand struct {
	ExecutionID, PlanID, RequestDigest string
	ExpectedExecutionVersion           int64
	Policies                           []protocol.ExecutionDispatchPolicy
	Meta                               CommandMeta
}

type ActivateDispatchPolicyCommand struct {
	PolicyID   string
	Assignment AssignCommand
}

func (r *Repository) ConfigureDispatch(ctx context.Context, command ConfigureDispatchCommand) (*protocol.ExecutionSnapshot, error) {
	m, err := r.beginMutation(ctx, command.ExecutionID, command.ExpectedExecutionVersion, command.Meta, protocol.ExecutionEventDispatchConfigured)
	if err != nil {
		return nil, err
	}
	defer r.abortMutation(m)
	if m.replayed {
		var q sqlQueryer = r.db
		if m.tx != nil {
			q = m.tx
		}
		receipt, err := r.findEventByCommand(ctx, q, command.ExecutionID, command.Meta.CommandID)
		if err != nil {
			return nil, err
		}
		if receipt == nil || receipt.ActorID != command.Meta.ActorID || receipt.Payload["request_digest"] != command.RequestDigest {
			return nil, ErrCommandConflict
		}
		return r.finishMutation(ctx, m, command.Meta, protocol.ExecutionEvent{})
	}
	active, err := r.getActivePlan(ctx, m.tx, command.ExecutionID)
	if err != nil {
		return nil, err
	}
	if active == nil || active.ID != command.PlanID {
		return nil, ErrWorkNotReady
	}
	if len(command.Policies) > protocol.ExecutionProjectionCollectionLimit {
		return nil, ErrInvariant
	}
	if _, err = r.exec(ctx, m.tx, `UPDATE execution_dispatch_policies SET state = 'cancelled', reason = 'policy_replaced' WHERE execution_id = ? AND state = 'pending'`, command.ExecutionID); err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	for _, p := range command.Policies {
		if p.ID == "" || p.ExecutionID != command.ExecutionID || p.PlanID != command.PlanID || seen[p.WorkItemID] || p.TargetAgentID == "" || p.ReturnToAgentID == "" {
			return nil, ErrInvariant
		}
		seen[p.WorkItemID] = true
		var member int
		if err = r.queryRow(ctx, m.tx, `SELECT COUNT(*) FROM execution_plan_items WHERE plan_id = ? AND work_item_id = ? AND spec_id = ?`, p.PlanID, p.WorkItemID, p.SpecID).Scan(&member); err != nil {
			return nil, err
		}
		if member != 1 {
			return nil, ErrInvariant
		}
		p.State, p.Reason, p.AssignmentID, p.AttemptID = "pending", "", "", ""
		raw, err := json.Marshal(p)
		if err != nil {
			return nil, err
		}
		now := r.timestamp(r.currentTime())
		if _, err = r.exec(ctx, m.tx, `INSERT INTO execution_dispatch_policies (policy_id,execution_id,plan_id,work_item_id,spec_id,intent_json,state,next_attempt_at,created_at) VALUES (?,?,?,?,?,?,'pending',?,?)`,
			p.ID, p.ExecutionID, p.PlanID, p.WorkItemID, p.SpecID, string(raw), now, now); err != nil {
			return nil, err
		}
	}
	command.Meta.Payload = map[string]any{"request_digest": command.RequestDigest}
	return r.finishMutation(ctx, m, command.Meta, protocol.ExecutionEvent{
		EntityType: protocol.ExecutionEntityExecution, EntityID: command.ExecutionID,
		EntityVersion: command.ExpectedExecutionVersion + 1, PlanID: command.PlanID,
	})
}

const dispatchPolicySelect = `SELECT intent_json,state,reason,assignment_id,attempt_id FROM execution_dispatch_policies `

func scanDispatchPolicy(row storage.RowScanner) (protocol.ExecutionDispatchPolicy, error) {
	var p protocol.ExecutionDispatchPolicy
	var raw, state, reason, assignment, attempt string
	if err := row.Scan(&raw, &state, &reason, &assignment, &attempt); err != nil {
		return p, err
	}
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		return p, err
	}
	p.State, p.Reason, p.AssignmentID, p.AttemptID = state, reason, assignment, attempt
	return p, nil
}

func (r *Repository) listDispatchPolicies(ctx context.Context, q sqlQueryer, planID string) ([]protocol.ExecutionDispatchPolicy, error) {
	return storage.QueryAll(ctx, q, r.dialect, dispatchPolicySelect+`WHERE plan_id = ? AND state != 'cancelled' ORDER BY created_at, policy_id`, scanDispatchPolicy, planID)
}

func (r *Repository) ListDueDispatchPolicies(ctx context.Context, now time.Time, limit int) ([]protocol.ExecutionDispatchPolicy, error) {
	return storage.QueryAll(ctx, r.db, r.dialect, dispatchPolicySelect+`WHERE state IN ('pending','assigned') AND next_attempt_at <= ? ORDER BY next_attempt_at, policy_id LIMIT ?`, scanDispatchPolicy, r.timestamp(now), limit)
}

func (r *Repository) DeferDispatchPolicy(ctx context.Context, id, expected, state, reason string, next time.Time) error {
	_, err := r.exec(ctx, r.db, `UPDATE execution_dispatch_policies SET state = ?, reason = ?, next_attempt_at = ? WHERE policy_id = ? AND state = ?`, state, reason, r.timestamp(next), id, expected)
	return err
}

// WakeDispatchPolicies 立即唤醒单个 Execution 的待执行调度策略。
func (r *Repository) WakeDispatchPolicies(ctx context.Context, executionID string, now time.Time) (int64, error) {
	return r.execAffected(ctx, r.db, `UPDATE execution_dispatch_policies SET next_attempt_at = ? WHERE execution_id = ? AND state = 'pending' AND next_attempt_at > ?`, r.timestamp(now), executionID, r.timestamp(now))
}

func (r *Repository) ActivateDispatchPolicy(ctx context.Context, c ActivateDispatchPolicyCommand) (*protocol.ExecutionSnapshot, error) {
	command := c.Assignment
	if err := normalizeAssignment(&command.Assignment, r.currentTime()); err != nil {
		return nil, err
	}
	return r.runMutation(ctx, command.Assignment.ExecutionID, command.ExpectedExecutionVersion, command.Meta, protocol.ExecutionEventWorkAssigned,
		func(tx *sql.Tx) (protocol.ExecutionEvent, error) {
			var state, raw string
			if err := r.queryRow(ctx, tx, `SELECT state, intent_json FROM execution_dispatch_policies WHERE policy_id = ?`, c.PolicyID).Scan(&state, &raw); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			var p protocol.ExecutionDispatchPolicy
			if err := json.Unmarshal([]byte(raw), &p); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			a := command.Assignment
			if state != "pending" || a.ExecutionID != p.ExecutionID || a.PlanID != p.PlanID || a.WorkItemID != p.WorkItemID || a.SpecID != p.SpecID || a.OwnerAgentID != p.TargetAgentID || a.ReturnToAgentID != p.ReturnToAgentID {
				return protocol.ExecutionEvent{}, fmt.Errorf("%w: dispatch policy changed", ErrWorkNotReady)
			}
			event, err := r.insertAssignmentChain(ctx, tx, command)
			if err != nil {
				return protocol.ExecutionEvent{}, err
			}
			nextState := "assigned"
			if command.Dispatch != nil {
				nextState = "queued"
			}
			if _, err = r.exec(ctx, tx, `UPDATE execution_dispatch_policies SET state = ?, reason = '', assignment_id = ?, attempt_id = ? WHERE policy_id = ?`, nextState, a.ID, command.RootAttempt.ID, p.ID); err != nil {
				return protocol.ExecutionEvent{}, err
			}
			return event, nil
		},
	)
}

func (r *Repository) insertContinuationPolicy(ctx context.Context, tx *sql.Tx, a protocol.WorkAssignment, attempt protocol.WorkAttempt, instruction string) error {
	p := protocol.ExecutionDispatchPolicy{
		ID: "continue:" + a.ID, ExecutionID: a.ExecutionID, PlanID: a.PlanID,
		WorkItemID: a.WorkItemID, SpecID: a.SpecID, TargetAgentID: a.OwnerAgentID,
		ReturnToAgentID: a.ReturnToAgentID, Instruction: instruction,
	}
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	now := r.timestamp(r.currentTime())
	_, err = r.exec(ctx, tx, `INSERT INTO execution_dispatch_policies (policy_id,execution_id,plan_id,work_item_id,spec_id,intent_json,state,assignment_id,attempt_id,next_attempt_at,created_at) VALUES (?,?,?,?,?,?,'assigned',?,?,?,?)`,
		p.ID, p.ExecutionID, p.PlanID, p.WorkItemID, p.SpecID, string(raw), a.ID, attempt.ID, now, now)
	return err
}
