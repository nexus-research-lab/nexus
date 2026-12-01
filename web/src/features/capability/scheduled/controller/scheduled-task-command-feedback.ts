// INPUT: 写命令失败投影、在途/未确认命令集合、当前任务列表与权限决策回执。
// OUTPUT: 精简失败反馈、需人工复核的任务/变更目标、未确认删除任务、权限决策结果任务与提示文案。
// POS: Scheduled 写命令控制器的纯反馈与复核目标投影；不持有 React 状态，也不发起请求。

import { useI18n } from "@/shared/i18n/i18n-context";
import type { AutomationPermissionDecision } from "@/types/capability/scheduled-task/permission";
import type { AutomationPermissionDecisionResult } from "@/types/capability/scheduled-task/permission-decision";
import type { ScheduledTaskItem } from "@/types/capability/scheduled-task/task";

import {
  SCHEDULED_TASK_COMMAND_KINDS,
  scheduledTaskCommandKey,
  type ScheduledTaskCommandKind,
  type ScheduledTaskFeedback,
  type ScheduledTaskReconcileExpectation,
  type ScheduledTaskUnconfirmedCommands,
} from "./scheduled-task-directory-model";
import type { ScheduledTaskMutationFailureProjection } from "./scheduled-task-mutation-outcome";

export interface MutationFeedback {
  message: string;
  nextStep: string;
  title: string;
}

export interface CommandFailureFeedback {
  actionLabel?: string;
  expectation?: ScheduledTaskReconcileExpectation;
  fallbackMessage: string;
  nextStep?: string;
  onReconcile?: () => void;
  reconcileWhenNotApplied?: boolean;
  title: string;
}

export const ORIGINAL_DELETE_REVIEW_LOCK = new Set<ScheduledTaskCommandKind>(["delete"]);

export class ScheduledTaskCommandScopeSupersededError extends Error {
  constructor() {
    super("任务页面作用域已变化，已忽略旧响应");
    this.name = "ScheduledTaskCommandScopeSupersededError";
  }
}

type Translate = ReturnType<typeof useI18n>["t"];

export function buildMutationFailureFeedback(
  projection: ScheduledTaskMutationFailureProjection,
  failure: CommandFailureFeedback,
  onReconcile: () => void,
  t: Translate,
): ScheduledTaskFeedback {
  if (projection.effect === "not_applied") {
    return {
      action: failure.reconcileWhenNotApplied
        ? {
            label: failure.actionLabel ?? t("capability.scheduled_reconcile_action"),
            onClick: failure.onReconcile ?? onReconcile,
          }
        : undefined,
      impact: t("capability.scheduled_mutation_not_applied_impact"),
      message: projection.message,
      nextStep: t("capability.scheduled_mutation_not_applied_next_step"),
      title: failure.title,
      tone: "error",
    };
  }

  const copy = projection.effect === "accepted"
    ? {
        impact: t("capability.scheduled_mutation_accepted_impact"),
        title: t("capability.scheduled_mutation_accepted_title"),
      }
    : projection.effect === "committed"
      ? {
          impact: t("capability.scheduled_mutation_committed_impact"),
          title: t("capability.scheduled_mutation_committed_title"),
        }
      : {
          impact: t("capability.scheduled_mutation_unknown_impact"),
          title: t("capability.scheduled_mutation_unknown_title"),
        };
  return {
    action: {
      label: failure.actionLabel ?? t("capability.scheduled_reconcile_action"),
      onClick: onReconcile,
    },
    impact: copy.impact,
    message: projection.message,
    nextStep: failure.nextStep ?? t("capability.scheduled_mutation_unknown_next_step"),
    title: copy.title,
    tone: "warning",
  };
}

export interface ManualReviewTarget {
  command: "permission" | "retryDelivery" | "run";
  targetId: string;
}

export interface ManualMutationReviewTarget {
  command:
    | "confirmDeletionStopped"
    | "delete"
    | "permission"
    | "toggle"
    | "update";
  targetId: string;
}

export function findManualReviewTarget(
  unconfirmed: ScheduledTaskUnconfirmedCommands,
  expectations: ReadonlyMap<string, ScheduledTaskReconcileExpectation>,
  jobId?: string,
): ManualReviewTarget | null {
  for (const command of ["run", "retryDelivery"] as const) {
    const targetId = [...(unconfirmed.get(command) ?? [])].find((candidate) => (
      !jobId || candidate === jobId || candidate.startsWith(`${jobId}:`)
    ));
    if (targetId) {
      return { command, targetId };
    }
  }
  const permissionTargetId = [...(unconfirmed.get("permission") ?? [])].find(
    (candidate) => {
      if (jobId && candidate !== jobId && !candidate.startsWith(`${jobId}:`)) {
        return false;
      }
      return expectations.get(
        scheduledTaskCommandKey("permission", candidate),
      )?.kind === "permission_resume";
    },
  );
  return permissionTargetId
    ? { command: "permission", targetId: permissionTargetId }
    : null;
}

export function findManualMutationReviewTarget(
  unconfirmed: ScheduledTaskUnconfirmedCommands,
  expectations: ReadonlyMap<string, ScheduledTaskReconcileExpectation>,
  commands: ReadonlySet<ManualMutationReviewTarget["command"]>,
  itemsById?: ReadonlyMap<string, ScheduledTaskItem>,
): ManualMutationReviewTarget | null {
  for (const command of [
    "confirmDeletionStopped",
    "delete",
    "toggle",
    "update",
    "permission",
  ] as const) {
    if (!commands.has(command)) {
      continue;
    }
    const targetId = [...(unconfirmed.get(command) ?? [])].find((candidate) => {
      const expectation = expectations.get(scheduledTaskCommandKey(command, candidate));
      if (command === "permission") {
        return expectation?.kind === "permission_decision";
      }
      if (command === "confirmDeletionStopped") {
        return expectation?.kind === "confirm_deletion_stopped";
      }
      if (
        command === "delete"
        && expectation?.kind === "delete"
        && Boolean(itemsById?.get(expectation.jobId)?.deletion_state?.trim())
      ) {
        // durable claim 已证明删除被受理；收尾期间不能提供“解除保护”。
        return false;
      }
      return expectation?.kind === command;
    });
    if (targetId) {
      return { command, targetId };
    }
  }
  return null;
}

export function findDeletingTaskForUnconfirmedDelete(
  unconfirmed: ScheduledTaskUnconfirmedCommands,
  expectations: ReadonlyMap<string, ScheduledTaskReconcileExpectation>,
  itemsById: ReadonlyMap<string, ScheduledTaskItem>,
): ScheduledTaskItem | null {
  for (const targetId of unconfirmed.get("delete") ?? []) {
    const expectation = expectations.get(
      scheduledTaskCommandKey("delete", targetId),
    );
    if (expectation?.kind !== "delete") {
      continue;
    }
    const task = itemsById.get(expectation.jobId);
    if (task?.deletion_state?.trim()) {
      return task;
    }
  }
  return null;
}

export function hasUnconfirmedCommands(
  unconfirmed: ScheduledTaskUnconfirmedCommands,
): boolean {
  return SCHEDULED_TASK_COMMAND_KINDS.some((command) => (
    (unconfirmed.get(command)?.size ?? 0) > 0
  ));
}

export function taskFromPermissionResult(
  result: AutomationPermissionDecisionResult,
): ScheduledTaskItem {
  const request = result.request;
  return {
    ...result.task,
    pending_permission_request: result.task.pending_permission_request_id &&
      request?.request_id === result.task.pending_permission_request_id
      ? request
      : null,
  };
}

export function permissionDecisionMessage(decision: AutomationPermissionDecision): string {
  switch (decision) {
    case "allow_once":
      return "已仅授权本次运行";
    case "allow_task":
      return "已授权该任务后续使用此能力";
    case "retry":
      return "已重新检查连接并继续运行";
    default:
      return "已拒绝本次权限请求";
  }
}
