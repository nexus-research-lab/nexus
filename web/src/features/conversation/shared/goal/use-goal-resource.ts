"use client";

/**
 * INPUT: exact Session key, auth owner generation, owner-scoped Goal reads and one current lifecycle mutation intent.
 * OUTPUT: scope-fenced Goal/binding snapshot, conservative unknown-result lock and read-only reconciliation.
 * POS: Goal panel resource owner; it never replays a mutation or infers rejection from an unchanged read.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { getCurrentGoalApi, getGoalExecutionBindingApi } from "@/lib/api/conversation/goal-api";
import { ApiRequestError, UnauthorizedError } from "@/lib/api/core/http-error";
import {
  getResourceFailure,
  projectMutationFailure,
  type MutationFailureEffect,
  type ResourceAccessFailure,
} from "@/lib/error-message";
import { isAuthOwnerScopeGenerationCurrent } from "@/shared/auth/auth-owner-generation";
import { useAuthOwnerScopeGeneration } from "@/shared/lib/react/use-owner-fenced-request";
import type { Goal, GoalExecutionBinding } from "@/types/conversation/goal";

import {
  createGoalLifecycleIntent,
  reconcileGoalLifecycleIntent,
  type GoalLifecycleIntent,
  type GoalLifecycleMutationInput,
  type GoalLifecycleOperation,
  type GoalMutationBlockReason,
  type GoalReliabilityKind,
  type GoalReliabilityState,
} from "./goal-lifecycle-recovery";
import type { GoalCommandPhase } from "./goal-model";

interface GoalSnapshot {
  binding: GoalExecutionBinding | null;
  goal: Goal | null;
  loading: boolean;
  ownerScopeGeneration: number;
  sessionKey: string | null;
}

interface ActiveGoalCommand {
  id: number;
  ownerScopeGeneration: number;
  phase: GoalCommandPhase;
  sessionKey: string;
}

interface GoalCommandOutcome {
  goal: Goal | null;
  ok: boolean;
}

interface GoalCommandTransaction {
  command: ActiveGoalCommand;
  goalId: string;
  intent: GoalLifecycleIntent;
  operationVersion: number;
}

interface GoalMutationLock {
  detail: string;
  effect: Exclude<MutationFailureEffect, "not_applied">;
  intent: GoalLifecycleIntent;
  ownerScopeGeneration: number;
}

interface ScopedGoalReliabilityState extends GoalReliabilityState {
  blocksMutations: boolean;
  ownerScopeGeneration: number;
}

type GoalReadResult =
  | { binding: GoalExecutionBinding | null; goal: Goal | null; ok: true }
  | { error: unknown; goal: Goal | null; ok: false; stage: "binding" | "goal" | "scope" };

const COMMAND_PHASES: Record<GoalLifecycleOperation, GoalCommandPhase> = {
  clear: "clearing",
  pause: "pausing",
  resume: "resuming",
  update: "updating",
};

const REJECT_RELIABILITY_KINDS: Record<MutationFailureEffect, GoalReliabilityKind> = {
  accepted: "mutation_accepted",
  committed: "mutation_committed_refresh_failed",
  not_applied: "mutation_not_applied",
  unknown: "mutation_unknown",
};

function emptySnapshot(sessionKey: string | null, ownerScopeGeneration: number, loading = Boolean(sessionKey)): GoalSnapshot {
  return { binding: null, goal: null, loading, ownerScopeGeneration, sessionKey };
}

function hasStatus(error: unknown, status: number): boolean {
  return (error instanceof ApiRequestError || error instanceof UnauthorizedError) && error.status === status;
}

async function readGoalSnapshot(sessionKey: string): Promise<GoalReadResult> {
  let goal: Goal | null;
  try {
    goal = await getCurrentGoalApi(sessionKey);
  } catch (error) {
    return hasStatus(error, 404)
      ? { binding: null, goal: null, ok: true }
      : { error, goal: null, ok: false, stage: "goal" };
  }
  if (!goal) return { binding: null, goal: null, ok: true };
  if (goal.session_key !== sessionKey) {
    return { error: new Error("读取到的 Goal 不属于当前会话"), goal: null, ok: false, stage: "scope" };
  }
  try {
    return { binding: await getGoalExecutionBindingApi(goal.id), goal, ok: true };
  } catch (error) {
    return hasStatus(error, 404)
      ? { binding: null, goal: null, ok: true }
      : { error, goal, ok: false, stage: "binding" };
  }
}

function reliabilityState(
  input: Omit<ScopedGoalReliabilityState, "access"> & { access?: ResourceAccessFailure | null },
): ScopedGoalReliabilityState {
  return { access: input.access ?? null, ...input };
}

function validGoalCommandResult(transaction: GoalCommandTransaction, updated: Goal | null): boolean {
  return transaction.intent.operation === "clear"
    ? updated === null
    : updated?.id === transaction.goalId && updated.session_key === transaction.command.sessionKey;
}

export function useGoalResource({ sessionKey }: { sessionKey: string | null }) {
  const ownerScopeGeneration = useAuthOwnerScopeGeneration();
  const [snapshot, setSnapshot] = useState<GoalSnapshot>(() => emptySnapshot(sessionKey, ownerScopeGeneration));
  const [command, setCommand] = useState<ActiveGoalCommand | null>(null);
  const [mutationLock, setMutationLock] = useState<GoalMutationLock | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [reliability, setReliability] = useState<ScopedGoalReliabilityState | null>(null);

  const requestVersionRef = useRef(0);
  const commandSequenceRef = useRef(0);
  const activeCommandRef = useRef<ActiveGoalCommand | null>(null);
  const mutationLockRef = useRef<GoalMutationLock | null>(null);
  const reconcilingRef = useRef(false);
  const deferredRefreshRef = useRef<{ ownerScopeGeneration: number; sessionKey: string } | null>(null);
  const currentSessionKeyRef = useRef(sessionKey);
  const currentOwnerScopeGenerationRef = useRef(ownerScopeGeneration);
  const previousScopeRef = useRef({ ownerScopeGeneration, sessionKey });
  currentSessionKeyRef.current = sessionKey;
  currentOwnerScopeGenerationRef.current = ownerScopeGeneration;

  const matchesScope = (targetSessionKey: string | null, targetGen: number) => (
    targetSessionKey === sessionKey && targetGen === ownerScopeGeneration
  );
  const isFenceCurrent = useCallback((
    version: number,
    expectedSessionKey: string,
    expectedGen: number,
  ): boolean => (
    requestVersionRef.current === version
    && currentSessionKeyRef.current === expectedSessionKey
    && currentOwnerScopeGenerationRef.current === expectedGen
    && isAuthOwnerScopeGenerationCurrent(expectedGen)
  ), []);

  const visibleSnapshot = matchesScope(snapshot.sessionKey, snapshot.ownerScopeGeneration)
    ? snapshot
    : emptySnapshot(sessionKey, ownerScopeGeneration);
  const goal = visibleSnapshot.goal;
  const executionBinding = visibleSnapshot.binding;
  const currentCommand = command && matchesScope(command.sessionKey, command.ownerScopeGeneration) ? command : null;
  const currentMutationLock = mutationLock
    && matchesScope(mutationLock.intent.sessionKey, mutationLock.ownerScopeGeneration)
    ? mutationLock
    : null;
  const currentReliability = reliability
    && matchesScope(reliability.sessionKey, reliability.ownerScopeGeneration)
    ? reliability
    : null;

  const updateMutationLock = useCallback((next: GoalMutationLock | null) => {
    mutationLockRef.current = next;
    setMutationLock(next);
  }, []);

  const recordAccessLoss = useCallback((
    expectedSessionKey: string,
    expectedGen: number,
    access: ResourceAccessFailure | null,
    detail: string,
    operation: GoalLifecycleOperation | null,
    committed: boolean,
  ) => {
    setSnapshot(emptySnapshot(expectedSessionKey, expectedGen, false));
    setReliability(reliabilityState({
      access,
      blocksMutations: true,
      detail,
      kind: committed ? "mutation_committed_refresh_failed" : "access_lost",
      operation,
      ownerScopeGeneration: expectedGen,
      sessionKey: expectedSessionKey,
      stale: false,
    }));
  }, []);

  const refreshResource = useCallback(async (
    reason: { committedOperation?: GoalLifecycleOperation } = {},
  ): Promise<boolean> => {
    const expectedSessionKey = sessionKey;
    const expectedGen = ownerScopeGeneration;
    if (!expectedSessionKey) {
      requestVersionRef.current += 1;
      setSnapshot(emptySnapshot(null, expectedGen));
      setReliability(null);
      return true;
    }
    if (
      activeCommandRef.current?.sessionKey === expectedSessionKey
      && activeCommandRef.current.ownerScopeGeneration === expectedGen
    ) {
      deferredRefreshRef.current = { ownerScopeGeneration: expectedGen, sessionKey: expectedSessionKey };
      return false;
    }

    const requestVersion = ++requestVersionRef.current;
    setSnapshot((current) => ({
      binding: current.sessionKey === expectedSessionKey && current.ownerScopeGeneration === expectedGen
        ? current.binding
        : null,
      goal: current.sessionKey === expectedSessionKey && current.ownerScopeGeneration === expectedGen
        ? current.goal
        : null,
      loading: true,
      ownerScopeGeneration: expectedGen,
      sessionKey: expectedSessionKey,
    }));

    const result = await readGoalSnapshot(expectedSessionKey);
    if (!isFenceCurrent(requestVersion, expectedSessionKey, expectedGen)) return false;
    if (result.ok) {
      setSnapshot({
        binding: result.binding,
        goal: result.goal,
        loading: false,
        ownerScopeGeneration: expectedGen,
        sessionKey: expectedSessionKey,
      });
      setReliability(null);
      return true;
    }

    const failure = getResourceFailure(
      result.error,
      result.stage === "goal"
        ? "Goal 状态读取失败"
        : result.stage === "scope"
          ? "Goal 会话范围核对失败"
          : "Goal 与工作图绑定状态读取失败",
    );
    if (failure.access || result.stage === "scope") {
      recordAccessLoss(
        expectedSessionKey,
        expectedGen,
        failure.access,
        failure.message,
        reason.committedOperation ?? null,
        Boolean(reason.committedOperation),
      );
      return false;
    }

    setSnapshot((previous) => ({
      binding: null,
      goal: result.stage === "binding"
        ? result.goal
        : previous.sessionKey === expectedSessionKey && previous.ownerScopeGeneration === expectedGen
          ? previous.goal
          : null,
      loading: false,
      ownerScopeGeneration: expectedGen,
      sessionKey: expectedSessionKey,
    }));
    setReliability(reliabilityState({
      blocksMutations: result.stage !== "binding",
      detail: failure.message,
      kind: reason.committedOperation
        ? "mutation_committed_refresh_failed"
        : result.stage === "binding" ? "binding_failed" : "read_failed",
      operation: reason.committedOperation ?? null,
      ownerScopeGeneration: expectedGen,
      sessionKey: expectedSessionKey,
      stale: true,
    }));
    return false;
  }, [isFenceCurrent, ownerScopeGeneration, recordAccessLoss, sessionKey]);

  const reconcileLockedMutation = useCallback(async (): Promise<void> => {
    const locked = mutationLockRef.current;
    if (
      !locked
      || currentSessionKeyRef.current !== locked.intent.sessionKey
      || currentOwnerScopeGenerationRef.current !== locked.ownerScopeGeneration
      || !isAuthOwnerScopeGenerationCurrent(locked.ownerScopeGeneration)
      || reconcilingRef.current
    ) {
      return;
    }
    const expectedSessionKey = locked.intent.sessionKey;
    const expectedGen = locked.ownerScopeGeneration;
    const requestVersion = ++requestVersionRef.current;
    reconcilingRef.current = true;
    setReconciling(true);

    const result = await readGoalSnapshot(expectedSessionKey);
    if (!isFenceCurrent(requestVersion, expectedSessionKey, expectedGen) || mutationLockRef.current !== locked) {
      if (mutationLockRef.current === locked) {
        reconcilingRef.current = false;
        setReconciling(false);
      }
      return;
    }
    reconcilingRef.current = false;
    setReconciling(false);

    if (!result.ok && result.stage !== "binding") {
      const scopeMismatch = result.stage === "scope";
      const failure = getResourceFailure(
        result.error,
        scopeMismatch ? "Goal 会话范围核对失败" : "Goal 最新状态核对失败",
      );
      if (failure.access || scopeMismatch) {
        if (locked.effect === "committed" && !scopeMismatch) updateMutationLock(null);
        recordAccessLoss(
          expectedSessionKey,
          expectedGen,
          failure.access,
          failure.message,
          locked.intent.operation,
          locked.effect === "committed",
        );
        return;
      }
      setSnapshot((previous) => ({
        binding: null,
        goal: previous.sessionKey === expectedSessionKey && previous.ownerScopeGeneration === expectedGen
          ? previous.goal
          : null,
        loading: false,
        ownerScopeGeneration: expectedGen,
        sessionKey: expectedSessionKey,
      }));
      setReliability(reliabilityState({
        blocksMutations: true,
        detail: failure.message,
        kind: locked.effect === "committed" ? "mutation_committed_refresh_failed" : "mutation_reconcile_failed",
        operation: locked.intent.operation,
        ownerScopeGeneration: expectedGen,
        sessionKey: expectedSessionKey,
        stale: true,
      }));
      return;
    }

    const bindingFailure = !result.ok ? getResourceFailure(result.error, "Goal 与工作图绑定状态读取失败") : null;
    if (bindingFailure?.access) {
      if (locked.effect === "committed") updateMutationLock(null);
      recordAccessLoss(
        expectedSessionKey,
        expectedGen,
        bindingFailure.access,
        bindingFailure.message,
        locked.intent.operation,
        locked.effect === "committed",
      );
      return;
    }

    setSnapshot({
      binding: result.ok ? result.binding : null,
      goal: result.goal,
      loading: false,
      ownerScopeGeneration: expectedGen,
      sessionKey: expectedSessionKey,
    });

    const detail = result.ok ? locked.detail : bindingFailure?.message ?? locked.detail;
    if (locked.effect === "committed") {
      updateMutationLock(null);
      setReliability(reliabilityState({
        blocksMutations: false,
        detail,
        kind: result.ok ? "mutation_committed" : "mutation_committed_refresh_failed",
        operation: locked.intent.operation,
        ownerScopeGeneration: expectedGen,
        sessionKey: expectedSessionKey,
        stale: !result.ok,
      }));
      return;
    }

    const outcome = reconcileGoalLifecycleIntent(locked.intent, result.goal);
    const resolved = outcome === "applied" || outcome === "target_not_current";
    if (resolved) updateMutationLock(null);
    setReliability(reliabilityState({
      blocksMutations: !resolved,
      detail,
      kind: outcome === "applied"
        ? "mutation_applied"
        : outcome === "target_not_current"
          ? "mutation_target_not_current"
          : "mutation_unproven",
      operation: locked.intent.operation,
      ownerScopeGeneration: expectedGen,
      sessionKey: expectedSessionKey,
      stale: !result.ok,
    }));
  }, [isFenceCurrent, recordAccessLoss, updateMutationLock]);

  const refresh = useCallback(async (): Promise<void> => {
    if (
      mutationLockRef.current?.intent.sessionKey === sessionKey
      && mutationLockRef.current.ownerScopeGeneration === ownerScopeGeneration
    ) {
      await reconcileLockedMutation();
      return;
    }
    await refreshResource();
  }, [ownerScopeGeneration, reconcileLockedMutation, refreshResource, sessionKey]);

  const beginCommand = useCallback((input: GoalLifecycleMutationInput): GoalCommandTransaction | null => {
    if (
      !goal
      || !sessionKey
      || goal.session_key !== sessionKey
      || activeCommandRef.current
      || (
        mutationLockRef.current?.intent.sessionKey === sessionKey
        && mutationLockRef.current.ownerScopeGeneration === ownerScopeGeneration
      )
    ) {
      return null;
    }
    const nextCommand: ActiveGoalCommand = {
      id: ++commandSequenceRef.current,
      ownerScopeGeneration,
      phase: COMMAND_PHASES[input.operation],
      sessionKey,
    };
    const operationVersion = ++requestVersionRef.current;
    activeCommandRef.current = nextCommand;
    setCommand(nextCommand);
    setReliability(null);
    return {
      command: nextCommand,
      goalId: goal.id,
      intent: createGoalLifecycleIntent(goal, sessionKey, input),
      operationVersion,
    };
  }, [goal, ownerScopeGeneration, sessionKey]);

  const resolveCommand = useCallback((transaction: GoalCommandTransaction, updated: Goal | null): boolean => {
    const { ownerScopeGeneration: expectedGen, sessionKey: expectedSessionKey } = transaction.command;
    if (!isFenceCurrent(transaction.operationVersion, expectedSessionKey, expectedGen)) return false;
    setSnapshot((current) => ({
      binding: updated && current.ownerScopeGeneration === expectedGen && current.goal?.id === updated.id
        ? current.binding
        : null,
      goal: updated,
      loading: false,
      ownerScopeGeneration: expectedGen,
      sessionKey: expectedSessionKey,
    }));
    setReliability(null);
    return true;
  }, [isFenceCurrent]);

  const rejectCommand = useCallback((transaction: GoalCommandTransaction, error: unknown): boolean => {
    const { ownerScopeGeneration: expectedGen, sessionKey: expectedSessionKey } = transaction.command;
    if (!isFenceCurrent(transaction.operationVersion, expectedSessionKey, expectedGen)) return false;
    const mutationFailure = projectMutationFailure(error, "Goal 操作失败");
    const resourceFailure = getResourceFailure(error, "Goal 操作失败");
    const locked: GoalMutationLock | null = mutationFailure.effect === "not_applied"
      ? null
      : {
          detail: mutationFailure.message,
          effect: mutationFailure.effect,
          intent: transaction.intent,
          ownerScopeGeneration: expectedGen,
        };
    updateMutationLock(locked);
    if (resourceFailure.access) setSnapshot(emptySnapshot(expectedSessionKey, expectedGen, false));
    setReliability(reliabilityState({
      access: resourceFailure.access,
      blocksMutations: Boolean(resourceFailure.access),
      detail: mutationFailure.message,
      kind: REJECT_RELIABILITY_KINDS[mutationFailure.effect],
      operation: transaction.intent.operation,
      ownerScopeGeneration: expectedGen,
      sessionKey: expectedSessionKey,
      stale: mutationFailure.effect !== "not_applied",
    }));
    return locked !== null;
  }, [isFenceCurrent, updateMutationLock]);

  const finishCommand = useCallback((transaction: GoalCommandTransaction): boolean => {
    const finished = transaction.command;
    if (activeCommandRef.current?.id === finished.id) activeCommandRef.current = null;
    setCommand((current) => (current?.id === finished.id ? null : current));
    const deferred = deferredRefreshRef.current?.sessionKey === finished.sessionKey
      && deferredRefreshRef.current.ownerScopeGeneration === finished.ownerScopeGeneration;
    if (deferred) deferredRefreshRef.current = null;
    return deferred;
  }, []);

  const runCommand = useCallback(async (
    input: GoalLifecycleMutationInput,
    action: (goalId: string) => Promise<Goal | null>,
  ): Promise<GoalCommandOutcome> => {
    const transaction = beginCommand(input);
    if (!transaction) return { goal: null, ok: false };

    let outcome: GoalCommandOutcome = { goal: null, ok: false };
    let reconcileAfterFailure = false;
    let synchronizeAfterSuccess = false;
    try {
      const updated = await action(transaction.goalId);
      if (!validGoalCommandResult(transaction, updated)) {
        throw new Error("Goal 操作已返回，但无法确认它属于当前会话和目标");
      }
      if (resolveCommand(transaction, updated)) {
        outcome = { goal: updated, ok: true };
        synchronizeAfterSuccess = true;
      }
    } catch (error) {
      reconcileAfterFailure = rejectCommand(transaction, error);
    }
    const deferred = finishCommand(transaction);
    if (synchronizeAfterSuccess) {
      void refreshResource({ committedOperation: transaction.intent.operation });
    } else if (reconcileAfterFailure) {
      void reconcileLockedMutation();
    } else if (deferred) {
      void refreshResource();
    }
    return outcome;
  }, [beginCommand, finishCommand, reconcileLockedMutation, refreshResource, rejectCommand, resolveCommand]);

  useEffect(() => {
    if (
      previousScopeRef.current.sessionKey === sessionKey
      && previousScopeRef.current.ownerScopeGeneration === ownerScopeGeneration
    ) {
      return;
    }
    previousScopeRef.current = { ownerScopeGeneration, sessionKey };
    requestVersionRef.current += 1;
    activeCommandRef.current = null;
    deferredRefreshRef.current = null;
    mutationLockRef.current = null;
    reconcilingRef.current = false;
    setCommand(null);
    setMutationLock(null);
    setReconciling(false);
    setReliability(null);
    setSnapshot(emptySnapshot(sessionKey, ownerScopeGeneration));
  }, [ownerScopeGeneration, sessionKey]);

  const mutationBlockReason: GoalMutationBlockReason | null = currentMutationLock
    ? "unknown_mutation"
    : currentReliability?.blocksMutations ? "stale_read" : null;

  return {
    executionBinding,
    goal,
    isLoading: visibleSnapshot.loading || currentCommand !== null || reconciling,
    mutationBlockReason,
    mutationsBlocked: currentMutationLock !== null || Boolean(currentReliability?.blocksMutations),
    ownerScopeGeneration,
    phase: currentCommand?.phase ?? null,
    refresh,
    reliability: currentReliability,
    runCommand,
  };
}
