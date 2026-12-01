/**
 * INPUT: Graph 节点、Work Item、负责人名称、边类别与当前翻译器。
 * OUTPUT: 画布节点与检查器共用的节点标题/标头文案，以及边类别标签与说明的翻译键。
 * POS: WorkGraph 画布与检查器共享的纯展示文案投影；不持有 React 状态。
 */

import type { TranslationKey } from "@/shared/i18n/messages";
import type {
  ExecutionGraphEdgeKind,
  ExecutionGraphNodeView,
  ExecutionWorkItemView,
} from "@/types/conversation/execution";

export const EDGE_KIND_LABEL_KEY: Record<ExecutionGraphEdgeKind, TranslationKey> = {
  coordination: "execution.edge_coordination",
  dependency: "execution.edge_dependency",
  dispatch: "execution.edge_dispatch",
  guard: "execution.edge_guard",
  invoke: "execution.edge_invoke",
  loop_back: "execution.edge_loop_back",
  retry: "execution.edge_retry",
  review: "execution.edge_review",
  spawn: "execution.edge_spawn",
};

export const EDGE_KIND_DETAIL_KEY: Record<ExecutionGraphEdgeKind, TranslationKey> = {
  coordination: "execution.edge_coordination_detail",
  dependency: "execution.edge_dependency_detail",
  dispatch: "execution.edge_dispatch_detail",
  guard: "execution.edge_guard_detail",
  invoke: "execution.edge_invoke_detail",
  loop_back: "execution.edge_loop_back_detail",
  retry: "execution.edge_retry_detail",
  review: "execution.edge_review_detail",
  spawn: "execution.edge_spawn_detail",
};

export function graphNodeTitle(
  node: ExecutionGraphNodeView,
  item: ExecutionWorkItemView | null,
  ownerName: string | undefined,
  t: (key: TranslationKey) => string,
): string {
  if (node.kind === "tool") {
    return node.name?.trim() || t("execution.node_tool");
  }
  if (node.kind === "gate") {
    const subject = item?.subject ?? node.description?.trim();
    const gate = node.name === "objective_alignment"
      ? t("execution.node_alignment_gate")
      : t("execution.node_gate");
    return ownerName
      ? `${subject ? `${subject} · ` : ""}${gate} · ${ownerName}`
      : `${subject ? `${subject} · ` : ""}${gate}`;
  }
  if (node.kind === "subagent") {
    const identity = ownerName || t("execution.attempt_subagent");
    return item?.subject ? `${identity} · ${item.subject}` : identity;
  }
  const subject = item?.subject
    ?? node.description?.trim()
    ?? ownerName
    ?? t("execution.owner_unassigned");
  return ownerName ? `${subject} · ${ownerName}` : subject;
}

export function graphNodeHeading(
  node: ExecutionGraphNodeView,
  item: ExecutionWorkItemView | null,
  t: (key: TranslationKey) => string,
): string {
  if (node.kind === "tool") {
    return node.name?.trim() || t("execution.node_tool");
  }
  if (node.kind === "gate") {
    return node.name === "objective_alignment"
      ? t("execution.node_alignment_gate")
      : t("execution.node_gate");
  }
  if (node.kind === "subagent") {
    return node.name?.trim() || t("execution.attempt_subagent");
  }
  return item?.subject
    ?? node.description?.trim()
    ?? node.name?.trim()
    ?? t("execution.owner_unassigned");
}
