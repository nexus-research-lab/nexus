// INPUT: 共享工作区目录读取结果、权限修改证据和当前语言。
// OUTPUT: 区分未应用、结果未知、已保存但刷新失败的共享工作区管理反馈。
// POS: SharedWorkspace Admin 的纯失败展示模型；不执行刷新或重复 mutation。
import { projectMutationFailure } from "@/lib/error-message";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { SharedWorkspaceAccess, SharedWorkspace } from "@/types/settings/shared-workspace";

interface SharedWorkspaceFeedbackBase {
  blocksMutation?: boolean;
  recoveryAction?: "refresh";
  title: string;
}

export type SharedWorkspaceFeedback =
  | SharedWorkspaceFeedbackBase & {
    impact: string;
    message?: never;
    nextStep: string;
    tone: "error" | "warning";
  }
  | SharedWorkspaceFeedbackBase & {
    impact?: never;
    message: string;
    nextStep?: never;
    tone: "success";
  };

export interface SharedWorkspaceAdminViewModel {
  canManageMembers: boolean;
  feedback: SharedWorkspaceFeedback | null;
  loading: boolean;
  memberDrafts: Record<string, string>;
  mutationsBlocked: boolean;
  newSharedWorkspaceId: string;
  pendingKey: string | null;
  workspaces: SharedWorkspace[];
}

export type SharedWorkspaceFeedbackEvent =
  | "create-invalid"
  | "create-failed"
  | "create-succeeded"
  | "grant-failed"
  | "grant-refresh-failed"
  | "grant-succeeded"
  | "load-failed";

export const SHARED_WORKSPACE_ACCESS_VALUES: readonly SharedWorkspaceAccess[] = [
  "read",
  "write",
  "none",
];

const FEEDBACK_COPY: Record<
  SharedWorkspaceFeedbackEvent,
  {
    impact?: TranslationKey;
    message?: TranslationKey;
    nextStep?: TranslationKey;
    recoveryAction?: "refresh";
    title: TranslationKey;
    tone: "success" | "error" | "warning";
  }
> = {
  "create-invalid": {
    impact: "settings.shared_workspaces.create_invalid_impact",
    nextStep: "settings.shared_workspaces.create_invalid_next_step",
    title: "settings.shared_workspaces.create_invalid_title",
    tone: "error",
  },
  "create-failed": {
    title: "settings.shared_workspaces.create_failed_title",
    tone: "error",
  },
  "create-succeeded": {
    message: "settings.shared_workspaces.create_success_message",
    title: "settings.shared_workspaces.create_success_title",
    tone: "success",
  },
  "grant-failed": {
    title: "settings.shared_workspaces.grant_failed_title",
    tone: "error",
  },
  "grant-refresh-failed": {
    impact: "settings.shared_workspaces.grant_refresh_failed_impact",
    nextStep: "settings.shared_workspaces.grant_refresh_failed_next_step",
    recoveryAction: "refresh",
    title: "settings.shared_workspaces.grant_refresh_failed_title",
    tone: "warning",
  },
  "grant-succeeded": {
    message: "settings.shared_workspaces.grant_success_message",
    title: "settings.shared_workspaces.grant_success_title",
    tone: "success",
  },
  "load-failed": {
    impact: "state.read_failure_impact",
    nextStep: "state.retry_next_step",
    recoveryAction: "refresh",
    title: "settings.shared_workspaces.load_failed_title",
    tone: "error",
  },
};

const SHARED_WORKSPACE_MUTATION_COPY = {
  create: {
    accepted: {
      impact: "settings.shared_workspaces.create_accepted_impact",
      nextStep: "settings.shared_workspaces.create_accepted_next_step",
      title: "settings.shared_workspaces.create_accepted_title",
    },
    committed: {
      impact: "settings.shared_workspaces.create_committed_impact",
      nextStep: "settings.shared_workspaces.create_committed_next_step",
      title: "settings.shared_workspaces.create_committed_title",
    },
    not_applied: {
      impact: "settings.shared_workspaces.create_not_applied_impact",
      nextStep: "settings.shared_workspaces.create_not_applied_next_step",
      title: "settings.shared_workspaces.create_not_applied_title",
    },
    unknown: {
      impact: "settings.shared_workspaces.create_unknown_impact",
      nextStep: "settings.shared_workspaces.create_unknown_next_step",
      title: "settings.shared_workspaces.create_unknown_title",
    },
  },
  grant: {
    accepted: {
      impact: "settings.shared_workspaces.grant_accepted_impact",
      nextStep: "settings.shared_workspaces.grant_accepted_next_step",
      title: "settings.shared_workspaces.grant_accepted_title",
    },
    committed: {
      impact: "settings.shared_workspaces.grant_committed_impact",
      nextStep: "settings.shared_workspaces.grant_committed_next_step",
      title: "settings.shared_workspaces.grant_committed_title",
    },
    not_applied: {
      impact: "settings.shared_workspaces.grant_not_applied_impact",
      nextStep: "settings.shared_workspaces.grant_not_applied_next_step",
      title: "settings.shared_workspaces.grant_not_applied_title",
    },
    unknown: {
      impact: "settings.shared_workspaces.grant_unknown_impact",
      nextStep: "settings.shared_workspaces.grant_unknown_next_step",
      title: "settings.shared_workspaces.grant_unknown_title",
    },
  },
} as const satisfies Record<
  "create" | "grant",
  Record<"accepted" | "committed" | "not_applied" | "unknown", {
    impact: TranslationKey;
    nextStep: TranslationKey;
    title: TranslationKey;
  }>
>;

export function buildSharedWorkspaceFeedback(
  translate: (key: TranslationKey) => string,
  event: SharedWorkspaceFeedbackEvent,
  _error?: unknown,
): SharedWorkspaceFeedback {
  const copy = FEEDBACK_COPY[event];
  if (copy.tone === "success") {
    return {
      message: translate(copy.message ?? copy.title),
      title: translate(copy.title),
      tone: "success",
    };
  }
  return {
    impact: translate(copy.impact ?? "state.local_failure_impact"),
    nextStep: translate(copy.nextStep ?? "state.local_failure_next_step"),
    recoveryAction: copy.recoveryAction,
    title: translate(copy.title),
    tone: copy.tone,
  };
}

export function buildSharedWorkspaceMutationFeedback(
  translate: (key: TranslationKey) => string,
  operation: "create" | "grant",
  error: unknown,
): SharedWorkspaceFeedback {
  const fallback = translate(operation === "create"
    ? "settings.shared_workspaces.create_failed_message"
    : "settings.shared_workspaces.grant_failed_message");
  const failure = projectMutationFailure(error, fallback);
  const outcome = failure.effect === "accepted"
    || failure.effect === "committed"
    || failure.effect === "not_applied"
    ? failure.effect
    : "unknown";
  const notApplied = outcome === "not_applied";
  const copy = SHARED_WORKSPACE_MUTATION_COPY[operation][outcome];
  return {
    blocksMutation: !notApplied,
    impact: translate(copy.impact),
    nextStep: translate(copy.nextStep),
    recoveryAction: notApplied ? undefined : "refresh",
    title: translate(copy.title),
    tone: notApplied ? "error" : "warning",
  };
}

export function workspaceMemberEntries(workspace: SharedWorkspace) {
  return Object.entries(workspace.members).sort(([left], [right]) =>
    left.localeCompare(right),
  );
}

export function workspaceMemberDraftKey(workspaceId: string): string {
  return `member:${workspaceId}`;
}
