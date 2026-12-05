/**
 * INPUT: Room 删除的结构化结果事实与权威目录核对状态。
 * OUTPUT: 是否允许再次 DELETE，以及确认框所需的本地化文案键。
 * POS: Home 侧栏 Room 删除的纯恢复模型；不得展示 FailureCore 内部字段。
 */
import type { MutationFailure } from "@/lib/error-message";
import type { TranslationKey } from "@/shared/i18n/messages";
import { classifyDeletionEffect } from "@/shared/lib/recovery/mutation-recovery";

export interface RoomDeletionFailure {
  directoryCheck: "failed" | "not_checked" | "target_absent" | "target_present";
  kind: "committed_cleanup_incomplete" | "not_applied" | "outcome_unknown" | "resource_absent";
}

export type RoomDeletionCommand = "delete" | "dismiss" | "reconcile";

interface RoomDeletionRecoveryPresentation {
  confirmTextKey: TranslationKey;
  failure: { impactKey: TranslationKey; nextStepKey: TranslationKey; titleKey: TranslationKey };
  variant: "danger" | "default";
}

type RoomDeletionRecoveryState =
  | "committed_confirmed" | "committed_failed" | "committed_pending" | "not_applied"
  | "resource_absent_conflict" | "resource_absent_failed" | "resource_absent_pending"
  | "unknown_failed" | "unknown_pending" | "unknown_present";

export function projectRoomDeletionFailure(
  failure: Pick<MutationFailure, "code" | "effect">,
): RoomDeletionFailure {
  const kind: RoomDeletionFailure["kind"] = failure.code === "room.not_found"
    ? "resource_absent"
    : classifyDeletionEffect(failure.effect, "committed_cleanup_incomplete");
  return { directoryCheck: "not_checked", kind };
}

export function getRoomDeletionCommand(failure: RoomDeletionFailure | null): RoomDeletionCommand {
  if (failure === null || failure.kind === "not_applied") return "delete";
  return failure.kind === "committed_cleanup_incomplete" && failure.directoryCheck === "target_absent"
    ? "dismiss"
    : "reconcile";
}

const STATE_BY_KIND_AND_CHECK: Record<Exclude<RoomDeletionFailure["kind"], "not_applied">, Record<RoomDeletionFailure["directoryCheck"], RoomDeletionRecoveryState>> = {
  committed_cleanup_incomplete: {
    failed: "committed_failed", not_checked: "committed_pending",
    target_absent: "committed_confirmed", target_present: "committed_pending",
  },
  resource_absent: {
    failed: "resource_absent_failed", not_checked: "resource_absent_pending",
    target_absent: "resource_absent_pending", target_present: "resource_absent_conflict",
  },
  outcome_unknown: {
    failed: "unknown_failed", not_checked: "unknown_pending",
    target_absent: "unknown_pending", target_present: "unknown_present",
  },
};

export function getRoomDeletionRecoveryPresentation(
  failure: RoomDeletionFailure,
): RoomDeletionRecoveryPresentation {
  const state: RoomDeletionRecoveryState = failure.kind === "not_applied"
    ? "not_applied"
    : STATE_BY_KIND_AND_CHECK[failure.kind][failure.directoryCheck];
  const confirm = state === "not_applied" ? "delete_again" : state === "committed_confirmed" ? "close" : "check_list";
  const prefix = `home.room_delete_recovery.${state}` as const;
  return {
    confirmTextKey: `home.room_delete_recovery.action_${confirm}`,
    failure: { impactKey: `${prefix}.impact`, nextStepKey: `${prefix}.next_step`, titleKey: `${prefix}.title` },
    variant: state === "not_applied" ? "danger" : "default",
  };
}
