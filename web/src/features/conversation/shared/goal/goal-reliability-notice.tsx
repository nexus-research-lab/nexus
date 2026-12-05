/**
 * INPUT: one scope-fenced Goal reliability fact and the safe read-only reconciliation action.
 * OUTPUT: localized Problem / Impact / Recovery copy; stale success retains read-only recovery without downgrading write evidence.
 * POS: Goal panel reliability renderer; mutation evidence remains owned by use-goal-resource.
 */
"use client";

import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { cn } from "@/shared/ui/class-name";
import { UiReliabilityNotice } from "@/shared/ui/feedback/reliability-notice";

import type { GoalLifecycleOperation, GoalReliabilityKind, GoalReliabilityState } from "./goal-lifecycle-recovery";

type GoalTone = "error" | "info" | "warning";

const OPERATION_LABEL_KEYS: Record<GoalLifecycleOperation, TranslationKey> = {
  clear: "goal.reliability.operation_clear",
  pause: "goal.reliability.operation_pause",
  resume: "goal.reliability.operation_resume",
  update: "goal.reliability.operation_update",
};

const RECONCILABLE_KINDS = new Set<GoalReliabilityKind>([
  "access_lost", "binding_failed", "mutation_accepted", "mutation_committed_refresh_failed",
  "mutation_not_applied", "mutation_reconcile_failed", "mutation_target_not_current",
  "mutation_unknown", "mutation_unproven", "read_failed",
]);

/** 静态 kind 到 (impact, nextStep, problem, tone) 的单表映射；动态分支仅在 resolveGoalReliabilityCopy 中覆写。 */
const SIMPLE_COPY_TABLE: Partial<Record<GoalReliabilityKind, readonly [TranslationKey, TranslationKey, TranslationKey, GoalTone]>> = {
  binding_failed: ["goal.reliability.binding_impact", "goal.reliability.binding_next_step", "goal.reliability.binding_problem", "warning"],
  mutation_accepted: ["goal.reliability.accepted_impact", "goal.reliability.accepted_next_step", "goal.reliability.accepted_problem", "warning"],
  mutation_unknown: ["goal.reliability.unknown_impact", "goal.reliability.unknown_next_step", "goal.reliability.unknown_problem", "warning"],
  mutation_reconcile_failed: ["goal.reliability.reconcile_failed_impact", "goal.reliability.reconcile_failed_next_step", "goal.reliability.reconcile_failed_problem", "warning"],
  mutation_unproven: ["goal.reliability.unproven_impact", "goal.reliability.unproven_next_step", "goal.reliability.unproven_problem", "warning"],
  mutation_committed: ["goal.reliability.committed_impact", "goal.reliability.committed_next_step", "goal.reliability.committed_problem", "info"],
  runtime_failed: ["goal.reliability.runtime_impact", "goal.reliability.runtime_next_step", "goal.reliability.runtime_problem", "error"],
  runtime_budget_limited: ["goal.reliability.runtime_budget_impact", "goal.reliability.runtime_budget_next_step", "goal.reliability.runtime_budget_problem", "warning"],
  runtime_usage_limited: ["goal.reliability.runtime_usage_impact", "goal.reliability.runtime_usage_next_step", "goal.reliability.runtime_usage_problem", "warning"],
};

export function GoalReliabilityNotice({
  className,
  isRefreshing,
  mutationBlocked,
  onRefresh,
  state,
}: {
  className?: string;
  isRefreshing: boolean;
  mutationBlocked: boolean;
  onRefresh: () => void;
  state: GoalReliabilityState;
}) {
  const { t } = useI18n();
  const copy = resolveGoalReliabilityCopy(t, state);
  const canRefresh = state.stale || RECONCILABLE_KINDS.has(state.kind);
  return (
    <UiReliabilityNotice
      aria-label={copy.problem}
      className={cn("py-2", className)}
      dataAttributes={{
        "data-goal-mutation-blocked": mutationBlocked ? "true" : undefined,
        "data-goal-reliability-kind": state.kind,
      }}
      impact={copy.impact}
      nextStep={copy.nextStep}
      refreshAction={canRefresh
        ? { busy: isRefreshing, busyLabel: t("common.refresh"), label: t("common.refresh"), onClick: onRefresh }
        : undefined}
      title={copy.problem}
      tone={copy.tone}
      urgency="polite"
    />
  );
}

function accessNextStepKey(access: GoalReliabilityState["access"]): TranslationKey {
  return access === "authentication_required"
    ? "goal.reliability.authentication_next_step"
    : "goal.reliability.authorization_next_step";
}

function resolveGoalReliabilityCopy(t: I18nContextValue["t"], state: GoalReliabilityState) {
  const operation = state.operation ? t(OPERATION_LABEL_KEYS[state.operation]) : t("goal.reliability.operation_generic");
  if (state.kind === "mutation_not_applied" || state.kind === "mutation_committed_refresh_failed") {
    const isNotApplied = state.kind === "mutation_not_applied";
    return {
      impact: t(isNotApplied ? "goal.reliability.not_applied_impact" : "goal.reliability.committed_refresh_impact"),
      nextStep: t(state.access ? accessNextStepKey(state.access) : isNotApplied ? "goal.reliability.not_applied_next_step" : "goal.reliability.committed_refresh_next_step"),
      problem: t(isNotApplied ? "goal.reliability.not_applied_problem" : "goal.reliability.committed_refresh_problem", { operation }),
      tone: "warning" as const,
    };
  }
  if (state.access || state.kind === "access_lost") {
    return {
      impact: t(state.operation ? "goal.reliability.access_mutation_impact" : "goal.reliability.access_impact", { operation }),
      nextStep: t(state.access ? accessNextStepKey(state.access) : "goal.reliability.authorization_next_step"),
      problem: t("goal.reliability.access_problem"),
      tone: "error" as const,
    };
  }
  const simple = SIMPLE_COPY_TABLE[state.kind];
  if (simple) {
    return { impact: t(simple[0]), nextStep: t(simple[1]), problem: t(simple[2], { operation }), tone: simple[3] };
  }
  if (state.kind === "read_failed") {
    return {
      impact: t(state.stale ? "goal.reliability.read_stale_impact" : "goal.reliability.read_empty_impact"),
      nextStep: t("goal.reliability.read_next_step"),
      problem: t("goal.reliability.read_problem"),
      tone: "warning" as const,
    };
  }
  if (state.kind === "mutation_applied") {
    return {
      impact: t(state.stale ? "goal.reliability.applied_partial_impact" : "goal.reliability.applied_impact"),
      nextStep: t(state.stale ? "goal.reliability.binding_next_step" : "goal.reliability.applied_next_step"),
      problem: t("goal.reliability.applied_problem", { operation }),
      tone: "info" as const,
    };
  }
  return {
    impact: t(state.stale ? "goal.reliability.target_not_current_partial_impact" : "goal.reliability.target_not_current_impact"),
    nextStep: t(state.stale ? "goal.reliability.binding_next_step" : "goal.reliability.target_not_current_next_step"),
    problem: t("goal.reliability.target_not_current_problem"),
    tone: "warning" as const,
  };
}
