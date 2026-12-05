/**
 * INPUT: exact owner generation + 记忆来源 + Memory path 的删除结果证据与目录核对状态。
 * OUTPUT: 是否允许重试、核对或显式开始新删除意图的纯恢复投影。
 * POS: Memory Catalog 删除可靠性模型；普通目录刷新不得自行解除 outcome_unknown。
 */
import type { MutationFailure } from "@/lib/error-message";
import { classifyDeletionEffect } from "@/shared/lib/recovery/mutation-recovery";

export type MemoryDeletionDirectoryCheck = "failed" | "not_checked" | "target_present";
export type MemoryDeletionIssueKind = "committed_refresh" | "not_applied" | "outcome_unknown";

export interface MemoryDeletionIssue {
  sourceKey: string;
  directoryCheck: MemoryDeletionDirectoryCheck;
  kind: MemoryDeletionIssueKind;
  ownerGeneration: number;
  path: string;
  title: string;
}

export type MemoryDeletionRecoveryAction = "reconcile" | "retry" | "start_new_intent";

type MemoryDeletionCopyStem =
  | "committed_checking" | "committed_refresh_failed" | "committed_target_present"
  | "not_applied" | "unknown" | "unknown_check_failed" | "unknown_target_present";

export interface MemoryDeletionRecoveryPresentation {
  impactKey: `capability.memory_delete_${MemoryDeletionCopyStem}_impact`;
  nextStepKey: `capability.memory_delete_${MemoryDeletionCopyStem}_next_step`;
  primaryAction: MemoryDeletionRecoveryAction;
  titleKey: `capability.memory_delete_${MemoryDeletionCopyStem}_title`;
  tone: "error" | "warning";
}

type MemoryDeletionIdentity = Pick<MemoryDeletionIssue, "sourceKey" | "ownerGeneration" | "path" | "title">;

export function projectMemoryDeletionFailure(
  failure: Pick<MutationFailure, "effect">,
  identity: MemoryDeletionIdentity,
): MemoryDeletionIssue {
  return {
    ...identity,
    directoryCheck: "not_checked",
    kind: classifyDeletionEffect(failure.effect, "committed_refresh"),
  };
}

export function projectCommittedMemoryDeletion(identity: MemoryDeletionIdentity): MemoryDeletionIssue {
  return { ...identity, directoryCheck: "not_checked", kind: "committed_refresh" };
}

const PRESENTATION_BY_KIND: Record<Exclude<MemoryDeletionIssueKind, "not_applied">, Record<MemoryDeletionDirectoryCheck, readonly [MemoryDeletionCopyStem, MemoryDeletionRecoveryAction]>> = {
  committed_refresh: {
    failed: ["committed_refresh_failed", "reconcile"],
    not_checked: ["committed_checking", "reconcile"],
    target_present: ["committed_target_present", "start_new_intent"],
  },
  outcome_unknown: {
    failed: ["unknown_check_failed", "reconcile"],
    not_checked: ["unknown", "reconcile"],
    target_present: ["unknown_target_present", "start_new_intent"],
  },
};

export function getMemoryDeletionRecoveryPresentation(
  issue: MemoryDeletionIssue,
): MemoryDeletionRecoveryPresentation {
  const [stem, primaryAction]: readonly [MemoryDeletionCopyStem, MemoryDeletionRecoveryAction] =
    issue.kind === "not_applied"
      ? ["not_applied", "retry"]
      : PRESENTATION_BY_KIND[issue.kind][issue.directoryCheck];
  return {
    impactKey: `capability.memory_delete_${stem}_impact`,
    nextStepKey: `capability.memory_delete_${stem}_next_step`,
    primaryAction,
    titleKey: `capability.memory_delete_${stem}_title`,
    tone: issue.kind === "not_applied" ? "error" : "warning",
  };
}

export function canStartNewMemoryDeletionIntent(issue: MemoryDeletionIssue): boolean {
  return issue.directoryCheck === "target_present";
}

export function upsertMemoryDeletionIssue(
  issues: MemoryDeletionIssue[],
  issue: MemoryDeletionIssue,
): MemoryDeletionIssue[] {
  return [...issues.filter((candidate) => candidate.path !== issue.path), issue];
}

export function removeMemoryDeletionIssue(issues: MemoryDeletionIssue[], path: string): MemoryDeletionIssue[] {
  return issues.filter((issue) => issue.path !== path);
}
