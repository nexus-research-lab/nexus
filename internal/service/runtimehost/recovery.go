// INPUT: Authoritative Execution, exact work/review bindings and queue recovery identity.
// OUTPUT: Reconciliation-only coordinator instructions, stale work/review checks and a best-effort queue scan.
// POS: Shared DM/Room recovery input semantics; no automatic tool replay.
package runtimehost

import (
	"context"
	"errors"
	"fmt"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	workspacestore "github.com/nexus-research-lab/nexus/internal/storage/workspace"
)

func ExecutionRecoveryInstruction(e protocol.Execution) string {
	return fmt.Sprintf("Host recovery for Execution %s. Inspect its authoritative current state, accepted work and pending submissions. A previous runtime ended or the host restarted; tool outcomes may be unknown. Reconcile files, sent messages and external side effects before any retry. Preserve accepted work. Use take_over_work only after reconciliation when a root Attempt failed or was interrupted. Continue coordinating the existing objective; do not create a replacement Execution or blindly replay tools.", e.ID)
}

func WorkRecoveryInstruction(e protocol.Execution, target protocol.ExecutionRecoveryTarget) string {
	return fmt.Sprintf("The user explicitly requested recovery of Work Item %s, root Attempt %s, in Execution %s. Inspect and reconcile this exact target before continuing or taking it over. Do not resume other stopped work or automatically resume Goal continuation. ", target.WorkItemID, target.AttemptID, e.ID) + ExecutionRecoveryInstruction(e)
}

// RecoveryInstruction 根据是否指定精确 Work target 返回对应的恢复指令。
func RecoveryInstruction(e protocol.Execution, target *protocol.ExecutionRecoveryTarget) string {
	if target != nil {
		return WorkRecoveryInstruction(e, *target)
	}
	return ExecutionRecoveryInstruction(e)
}

// FindAcceptedWorkRecovery 查找指定队列位置中已受理的 recovery target。
func (h *Host) FindAcceptedWorkRecovery(location workspacestore.InputQueueLocation, key string) (*protocol.ExecutionRecoveryTarget, error) {
	item, found, err := h.InputQueue.FindAcceptedEnqueue(location, key)
	if err != nil || !found {
		return nil, err
	}
	return item.RecoveryTarget, nil
}

type recoveryExecutionValidator interface {
	RecoveryExecutionCurrent(context.Context, string, string, string) (bool, error)
}

func (h *Host) RecoveryInputCurrent(ctx context.Context, item protocol.InputQueueItem) (bool, error) {
	sessionKey := item.SessionKey
	if item.Scope == protocol.InputQueueScopeRoom {
		sessionKey = protocol.BuildRoomSharedSessionKey(item.ConversationID)
	}
	if item.ReviewBinding != nil {
		validator, ok := h.ExecutionContext.(interface {
			RecoveryReviewInputCurrent(context.Context, string, string, protocol.ExecutionReviewBinding) (bool, error)
		})
		if !ok {
			return false, errors.New("review queue validator unavailable")
		}
		return validator.RecoveryReviewInputCurrent(ctx, item.OwnerUserID, sessionKey, *item.ReviewBinding)
	}
	if item.WorkBinding != nil {
		if validator, ok := h.ExecutionContext.(interface {
			RecoveryWorkInputCurrent(context.Context, string, string, protocol.ExecutionWorkBinding) (bool, error)
		}); ok {
			return validator.RecoveryWorkInputCurrent(ctx, item.OwnerUserID, sessionKey, *item.WorkBinding)
		}
	}
	if item.Source != protocol.InputQueueSourceHostRecovery {
		return true, nil
	}
	if item.RecoveryTarget != nil {
		validator, ok := h.ExecutionContext.(interface {
			RecoveryTargetCurrent(context.Context, string, string, protocol.ExecutionRecoveryTarget) (bool, error)
		})
		if !ok {
			return false, errors.New("exact work recovery validator unavailable")
		}
		return validator.RecoveryTargetCurrent(ctx, item.OwnerUserID, sessionKey, *item.RecoveryTarget)
	}
	validator, ok := h.ExecutionContext.(recoveryExecutionValidator)
	if !ok {
		return false, errors.New("execution recovery validator unavailable")
	}
	return validator.RecoveryExecutionCurrent(ctx, item.OwnerUserID, sessionKey, item.RecoveryExecutionID)
}

// VisitInputQueues scans only active owners' canonical workspaces. Services
// retain authority checks and serial dispatch admission inside the callback.
// A workspace or journal that cannot be read is skipped and reported in the
// joined error; every readable queue is still visited.
func (h *Host) VisitInputQueues(ctx context.Context, scope protocol.InputQueueScope, visit func(context.Context, workspacestore.InputQueueLocation)) error {
	agents, err := h.Agents.ListAllAgentRecordsForMaintenance(ctx)
	if err != nil {
		return err
	}
	var failures []error
	for _, agent := range agents {
		if err := ctx.Err(); err != nil {
			return errors.Join(append(failures, err)...)
		}
		locations, err := h.InputQueue.LocationsForWorkspace(agent.OwnerUserID, agent.WorkspacePath)
		if err != nil {
			failures = append(failures, fmt.Errorf("scan input queues for Agent %s: %w", agent.AgentID, err))
		}
		if agent.IsMain {
			// 项目协调者与项目线程是主智能体的会话，队列随会话目录在项目状态目录里。
			projectLocations, projectErr := h.InputQueue.LocationsForProjectSessions(agent.OwnerUserID, agent.AgentID, agent.WorkspacePath)
			if projectErr != nil {
				failures = append(failures, fmt.Errorf("scan project input queues for Agent %s: %w", agent.AgentID, projectErr))
			}
			locations = append(locations, projectLocations...)
		}
		for _, location := range locations {
			if location.Scope == scope {
				visit(ContextWithExactOwner(ctx, agent.OwnerUserID), location)
			}
		}
	}
	return errors.Join(failures...)
}

type queueRecoveryKey struct{}

// WithQueueRecovery distinguishes an unresolved prior dispatch from fresh input.
func WithQueueRecovery(ctx context.Context, pending bool) context.Context {
	return context.WithValue(ctx, queueRecoveryKey{}, pending)
}

// QueueRecoveryInputs prevents resuming a surviving dispatch claim as a blind send.
func QueueRecoveryInputs(ctx context.Context) []runtimectx.ContextualInputBlock {
	if ctx == nil {
		return nil
	}
	pending, _ := ctx.Value(queueRecoveryKey{}).(bool)
	if !pending {
		return nil
	}
	return []runtimectx.ContextualInputBlock{runtimectx.NewContextualInputBlock(
		runtimectx.ContextualInputNameRoundRecovery,
		"The host recovered this queued input after an interrupted dispatch. Its previous execution outcome is unknown. Inspect existing transcript, files, messages and authoritative receipts before proceeding. Preserve completed work and do not replay side effects merely because a result is missing.",
		runtimectx.ContextualInputPriorityRoundRecovery, nil,
	)}
}

// DeferRecoveryDispatch makes startup settlement complete before queue admission.
type deferRecoveryDispatchKey struct{}

func DeferRecoveryDispatch(ctx context.Context) context.Context {
	return context.WithValue(ctx, deferRecoveryDispatchKey{}, true)
}
func RecoveryDispatchDeferred(ctx context.Context) bool {
	value, _ := ctx.Value(deferRecoveryDispatchKey{}).(bool)
	return value
}
