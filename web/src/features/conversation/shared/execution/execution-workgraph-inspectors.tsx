/**
 * INPUT: 选中的 Graph 节点/边布局、Work Item、Attempt、精确 Task run、节点详情读取结果与恢复动作。
 * OUTPUT: 节点与边检查器正文：负责人、目标、运行历史、局部 Task、结构化文件引用与边的来源/目标/观测语义。
 * POS: ExecutionWorkGraphCanvas 的检查器内容层；外壳归 execution-graph-inspector，几何与选择状态归画布。
 */
"use client";

import type { CSSProperties, ReactNode } from "react";
import { LoaderCircle } from "lucide-react";

import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { UiListRow } from "@/shared/ui/list/list-row";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type {
  ExecutionAttemptView,
  ExecutionGraphEdgeView,
  ExecutionGraphNodeDetailView,
  ExecutionGraphNodeView,
  ExecutionView,
  ExecutionWorkItemStatus,
  ExecutionWorkItemView,
} from "@/types/conversation/execution";
import { UiButton } from "@/shared/ui/button/button";

import type { ExecutionRecoveryAction } from "./use-execution-recovery";
import { ExecutionGraphInspector } from "./execution-graph-inspector";
import { ExecutionNodeAvatar } from "./execution-node-avatar";
import { formatExecutionDuration, getExecutionRunStatusLabel } from "./execution-run-presentation";
import { ExecutionNodeRunHistory } from "./execution-node-run-history";
import { ExecutionNodeTaskList } from "./execution-node-task-list";
import { useExecutionNodeDetail, type ExecutionNodeDetailLoader } from "./use-execution-node-detail";
import {
  compactExecutionNodeObjective,
  normalizeExecutionNodeDisplayText,
  resolveExecutionGraphNodeAgent,
  resolveExecutionGraphNodeStatus,
  type ExecutionAgentDirectory,
  WORK_ITEM_STATUS_LABEL_KEY,
} from "./execution-process-model";
import {
  EDGE_KIND_DETAIL_KEY,
  EDGE_KIND_LABEL_KEY,
  graphNodeHeading,
} from "./execution-workgraph-labels";

export function ExecutionNodeInspector({
  recovery,
  attempt,
  directory,
  execution,
  item,
  loadNodeDetail,
  node: structuralNode,
  onClose,
  onOpenWorkspaceFile,
  style,
  taskRun,
}: {
  recovery?: ExecutionRecoveryAction;
  attempt: ExecutionAttemptView | null;
  directory: ExecutionAgentDirectory;
  execution: ExecutionView;
  item: ExecutionWorkItemView | null;
  loadNodeDetail?: ExecutionNodeDetailLoader;
  node: ExecutionGraphNodeView;
  onClose: () => void;
  onOpenWorkspaceFile?: (
    path: string,
    workspaceAgentId?: string | null,
  ) => void;
  style: CSSProperties;
  taskRun: ConversationTaskRun | null;
}) {
  const { locale, t } = useI18n();
  const nodeDetail = useExecutionNodeDetail(loadNodeDetail, structuralNode.id, execution);
  // 骨架只给结构与状态；有详情时叠加运行事实，内联预览图直接使用图内字段。
  const node = withExecutionNodeRunFacts(structuralNode, nodeDetail.detail);
  const runFactsPending = Boolean(loadNodeDetail) && !nodeDetail.detail;
  const durationLabel = formatExecutionDuration(node.duration_ms, { locale, t });
  const parentNode = node.parent_node_id
    ? execution.graph?.nodes?.find((candidate) => candidate.id === node.parent_node_id)
      ?? null
    : null;
  const parentItem = parentNode
    ? execution.work_items?.find((candidate) => (
      candidate.id === parentNode.work_item_id
    )) ?? null
    : null;
  const owner = resolveExecutionGraphNodeAgent(directory, node, item, t)
    ?? (parentNode
      ? resolveExecutionGraphNodeAgent(directory, parentNode, parentItem, t)
      : null);
  const objectiveSource = item?.objective
    ?? node.description
    ?? node.name
    ?? "";
  const objective = compactExecutionNodeObjective(objectiveSource, owner?.name, owner?.nameIsFallback);
  const deliverable = item?.deliverable.trim() ?? "";
  const showDeliverable = deliverable
    && deliverable.toLocaleLowerCase() !== objective.toLocaleLowerCase();
  const status = resolveExecutionGraphNodeStatus(node, item);
  const statusLabel = attempt && node.kind === "subagent"
    ? getExecutionRunStatusLabel(attempt.status, t)
    : t(WORK_ITEM_STATUS_LABEL_KEY[status]);
  const heading = graphNodeHeading(node, item, t);
  const relatedSubject = node.kind === "agent" ? "" : item?.subject.trim() ?? "";
  const currentSubmissionMatchesNode = Boolean(item?.submission && (
    node.attempt_id
      ? item.submission.attempt_id === node.attempt_id
      : node.kind === "gate" && node.subject_id === item.submission.id
  ));
  const submission = currentSubmissionMatchesNode
    ? item?.submission?.result_summary.trim() ?? ""
    : "";
  const review = currentSubmissionMatchesNode
    ? item?.acceptance?.feedback?.trim() ?? ""
    : "";
  const resultSummary = node.result_summary?.trim() ?? "";
  const errorSummary = normalizeExecutionNodeDisplayText(
    node.error_summary || attempt?.failure_reason || "",
  );
  const visibleErrorSummary = errorSummary
    || (status === "failed" && !runFactsPending ? t("execution.error_summary_unavailable") : "");
  const controlReturnObserved = (execution.graph?.edges ?? []).some((edge) => (
    edge.kind === "loop_back" && edge.source_node_id === node.id
  ));
  const childNodes = (loadNodeDetail
    ? nodeDetail.detail?.children ?? []
    : (execution.graph?.nodes ?? []).filter((candidate) => candidate.parent_node_id === node.id))
    .slice()
    .sort((left, right) => (
      left.position - right.position || left.id.localeCompare(right.id)
    ));
  return (
    <ExecutionGraphInspector
      label={`${t("execution.details")}: ${heading}`}
      detailId={node.id}
      detailKind="node"
      heading={heading}
      closeLabel={t("execution.close_node_details")}
      onClose={onClose}
      style={style}
      leading={
        <ExecutionNodeAvatar
          agent={owner}
          current={status === "running"}
          kind={node.kind}
          size="graph"
          status={status}
          title={heading}
          toolName={node.name}
        />
      }
      description={
        <>
          {owner ? <span className="truncate">{owner.name}</span> : null}
          {owner ? <span aria-hidden="true">·</span> : null}
          <span className={cn("shrink-0 font-medium", selectedStatusTone(status))}>
            {statusLabel}
          </span>
        </>
      }
    >
      {node.superseded ? <p role="status">{t("execution.retry_superseded")}</p> : null}
      {recovery && (node.can_recover || node.can_retry) && (node.attempt_id || node.can_retry) ? (
        <div className="space-y-2">
          <UiButton
            size="sm"
            variant="outline"
            disabled={["pending", "queued"].includes(recovery.states[node.attempt_id || node.work_item_id]?.status ?? "")}
            onClick={() => recovery.run(node)}
          >
            {t(recovery.states[node.attempt_id || node.work_item_id]?.status === "unknown" ? "execution.recovery_check" : recovery.states[node.attempt_id || node.work_item_id]?.status === "pending" ? "execution.recovery_pending" : node.can_retry ? "execution.retry_node" : "execution.recover_node")}
          </UiButton>
          <p role="status" className={getUiTypographyClassName({ role: "caption", tone: "soft" })}>
            {t(recovery.states[node.attempt_id || node.work_item_id]?.status === "queued" ? "execution.recovery_queued" : recovery.states[node.attempt_id || node.work_item_id]?.status === "unknown" ? "execution.recovery_unknown" : recovery.states[node.attempt_id || node.work_item_id]?.status === "absent" ? "execution.recovery_absent" : recovery.states[node.attempt_id || node.work_item_id]?.status === "rejected" ? "execution.recovery_rejected" : "execution.recovery_hint")}
          </p>
        </div>
      ) : null}
      {relatedSubject ? (
        <p className="text-xs font-medium leading-4 text-(--text-default)">
          {relatedSubject}
        </p>
      ) : null}
      {objective ? (
        <NodeDetailSection label={t("execution.objective")}>
          <p>{objective}</p>
        </NodeDetailSection>
      ) : null}
      {showDeliverable ? (
        <NodeDetailSection label={t("execution.deliverable")}>
          <p>{deliverable}</p>
        </NodeDetailSection>
      ) : null}
      {(item?.acceptance_criteria?.length ?? 0) > 0 ? (
        <NodeDetailSection label={t("execution.acceptance")}>
          <ul className="space-y-1">
            {item?.acceptance_criteria?.slice(0, 4).map((criterion) => (
              <li className="flex gap-2" key={criterion}>
                <span aria-hidden="true" className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-(--icon-muted)" />
                <span>{criterion}</span>
              </li>
            ))}
          </ul>
        </NodeDetailSection>
      ) : null}
      {item?.dispatch_policy ? (
        <NodeDetailSection label={t("execution.dispatch_policy")}>
          <p>{t(`execution.dispatch_${item.dispatch_policy.state}`)}</p>
          <p>{t("execution.dispatch_owner")}: {item.dispatch_policy.target_agent_id}</p>
          <p>{t("execution.dispatch_reviewer")}: {item.dispatch_policy.return_to_agent_id}</p>
        </NodeDetailSection>
      ) : null}
      {item?.checkpoint ? (
        <NodeDetailSection label={t("execution.checkpoint")}>
          <p>{item.checkpoint.summary}</p>
          <p>{t("execution.checkpoint_next")}: {item.checkpoint.next_step}</p>
          {item.checkpoint.artifact_refs?.map((ref) => <p key={ref}>{ref}</p>)}
          {item.checkpoint.evidence?.map((evidence) => <p key={evidence}>{evidence}</p>)}
          {item.checkpoint.effects?.map((effect, index) => (
            <p key={index}>{effect.operation} · {t(effect.outcome === "unknown" ? "execution.effect_unknown" : "execution.effect_confirmed")}{effect.receipt_ref ? ` · ${effect.receipt_ref}` : ""}</p>
          ))}
          <p>{t("execution.checkpoint_hint")}</p>
        </NodeDetailSection>
      ) : null}
      {item?.block_reason?.trim() ? (
        <NodeDetailSection label={t("execution.blocker")}>
          <p>{item.block_reason.trim()}</p>
        </NodeDetailSection>
      ) : null}
      {item?.needed_input?.trim() ? (
        <NodeDetailSection label={t("execution.needed_input")}>
          <p>{item.needed_input.trim()}</p>
        </NodeDetailSection>
      ) : null}
      {visibleErrorSummary ? (
        <NodeDetailSection label={t("execution.error_summary")}>
          <p>{visibleErrorSummary}</p>
          {node.error_code?.trim() ? (
            <p className="mt-1 font-mono text-2xs text-(--text-soft)">
              {node.error_code.trim()}
            </p>
          ) : null}
        </NodeDetailSection>
      ) : null}
      {resultSummary ? (
        <NodeDetailSection label={t("execution.result_summary")}>
          <p>{resultSummary}</p>
          {node.summary_truncated ? (
            <p className="mt-1 text-2xs text-(--text-soft)">
              {t("execution.summary_truncated")}
            </p>
          ) : null}
        </NodeDetailSection>
      ) : null}
      {durationLabel !== null ? (
        <NodeDetailSection label={t("execution.duration")}>
          <p>{durationLabel}</p>
        </NodeDetailSection>
      ) : null}
      {controlReturnObserved ? (
        <NodeDetailSection label={t("execution.control_return")}>
          <p>{t("execution.control_return_observed")}</p>
        </NodeDetailSection>
      ) : null}
      {submission ? (
        <NodeDetailSection label={t("execution.submission")}>
          <p>{submission}</p>
        </NodeDetailSection>
      ) : null}
      {review ? (
        <NodeDetailSection label={t("execution.review")}>
          <p>{review}</p>
        </NodeDetailSection>
      ) : null}
      {taskRun ? <ExecutionNodeTaskList run={taskRun} /> : null}
      {runFactsPending ? (
        <ExecutionNodeDetailPending failed={nodeDetail.failed} onRetry={nodeDetail.retry} />
      ) : null}
      <ExecutionNodeRunHistory
        item={item}
        node={node}
        onOpenWorkspaceFile={onOpenWorkspaceFile}
        workspaceAgentId={node.agent_id?.trim() || parentNode?.agent_id?.trim() || null}
      />
      {childNodes.length > 0 ? (
        <ExecutionNodeRunList
          directory={directory}
          execution={execution}
          nodes={childNodes}
        />
      ) : null}
    </ExecutionGraphInspector>
  );
}

export function ExecutionEdgeInspector({
  edge,
  execution,
  loadNodeDetail,
  onClose,
  style,
}: {
  edge: ExecutionGraphEdgeView;
  execution: ExecutionView;
  loadNodeDetail?: ExecutionNodeDetailLoader;
  onClose: () => void;
  style: CSSProperties;
}) {
  const { t } = useI18n();
  const nodes = execution.graph?.nodes ?? [];
  const sourceDetail = useExecutionNodeDetail(loadNodeDetail, edge.source_node_id, execution);
  const targetDetail = useExecutionNodeDetail(loadNodeDetail, edge.target_node_id, execution);
  const sourceStructure = nodes.find((node) => node.id === edge.source_node_id) ?? null;
  const targetStructure = nodes.find((node) => node.id === edge.target_node_id) ?? null;
  const sourceNode = sourceStructure && withExecutionNodeRunFacts(sourceStructure, sourceDetail.detail);
  const targetNode = targetStructure && withExecutionNodeRunFacts(targetStructure, targetDetail.detail);
  const sourceItem = sourceNode
    ? execution.work_items?.find((item) => item.id === sourceNode.work_item_id) ?? null
    : null;
  const targetItem = targetNode
    ? execution.work_items?.find((item) => item.id === targetNode.work_item_id) ?? null
    : null;
  const sourceHeading = sourceNode
    ? graphNodeHeading(sourceNode, sourceItem, t)
    : edge.source_node_id;
  const targetHeading = targetNode
    ? graphNodeHeading(targetNode, targetItem, t)
    : edge.target_node_id;
  const sourceSummary = normalizeExecutionNodeDisplayText(
    sourceNode?.error_summary || sourceNode?.result_summary || "",
  );
  const targetSummary = normalizeExecutionNodeDisplayText(
    targetNode?.error_summary || targetNode?.result_summary || "",
  );
  return (
    <ExecutionGraphInspector
      label={`${t("execution.edge_details")}: ${t(EDGE_KIND_LABEL_KEY[edge.kind])}`}
      detailId={edge.id}
      detailKind="edge"
      heading={t("execution.edge_details")}
      closeLabel={t("execution.close_edge_details")}
      onClose={onClose}
      style={style}
      leading={
        <span
          aria-hidden="true"
          className={cn(
            "h-8 w-1 shrink-0 rounded-full",
            edge.kind === "loop_back"
              ? "bg-(--warning)"
              : edge.kind === "retry"
              ? "bg-(--primary)"
              : "bg-(--icon-muted)",
          )}
        />
      }
      description={<span className="truncate">{t(EDGE_KIND_LABEL_KEY[edge.kind])}</span>}
    >
      <NodeDetailSection label={t("execution.edge_relation")}>
        <p>{t(EDGE_KIND_DETAIL_KEY[edge.kind])}</p>
      </NodeDetailSection>
      <NodeDetailSection label={t("execution.edge_source")}>
        <p className="font-medium text-(--text-default)">{sourceHeading}</p>
        {sourceSummary ? (
          <p className="mt-1 text-(--text-soft)">{sourceSummary}</p>
        ) : null}
      </NodeDetailSection>
      <NodeDetailSection label={t("execution.edge_target")}>
        <p className="font-medium text-(--text-default)">{targetHeading}</p>
        {targetSummary ? (
          <p className="mt-1 text-(--text-soft)">{targetSummary}</p>
        ) : null}
      </NodeDetailSection>
      {edge.created_at ? (
        <NodeDetailSection label={t("execution.edge_observed_at")}>
          <p className="font-mono text-2xs">
            {formatEdgeObservedAt(edge.created_at)}
          </p>
        </NodeDetailSection>
      ) : null}
      {edge.source_node_run_id || edge.target_node_run_id ? (
        <NodeDetailSection label={t("execution.edge_run_identity")}>
          <p className="break-all font-mono text-2xs text-(--text-soft)">
            {edge.source_node_run_id || edge.source_node_id}
            <span aria-hidden="true"> → </span>
            {edge.target_node_run_id || edge.target_node_id}
          </p>
        </NodeDetailSection>
      ) : null}
    </ExecutionGraphInspector>
  );
}

/** 详情只覆盖运行事实字段；身份、状态与布局字段始终以当前骨架为准。 */
function withExecutionNodeRunFacts(
  node: ExecutionGraphNodeView,
  detail: ExecutionGraphNodeDetailView | null,
): ExecutionGraphNodeView {
  if (!detail || detail.node.id !== node.id) return node;
  return {
    ...node,
    error_summary: detail.node.error_summary,
    result_summary: detail.node.result_summary,
    runs: detail.node.runs,
    summary_truncated: detail.node.summary_truncated,
  };
}

function ExecutionNodeDetailPending({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const { t } = useI18n();
  if (!failed) {
    return (
      <p
        className={cn("flex items-center gap-2", getUiTypographyClassName({ role: "caption", tone: "soft" }))}
        data-execution-node-detail-loading
        role="status"
      >
        <LoaderCircle aria-hidden="true" className={getUiSpinnerClassName({ size: "sm" })} />
        {t("execution.node_detail_loading")}
      </p>
    );
  }
  return (
    <div className="flex items-center gap-2" data-execution-node-detail-failed>
      <p className={getUiTypographyClassName({ role: "caption", tone: "soft" })} role="status">
        {t("execution.node_detail_failed")}
      </p>
      <UiButton onClick={onRetry} size="sm" variant="ghost">
        {t("execution.node_detail_retry")}
      </UiButton>
    </div>
  );
}

function NodeDetailSection({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <section>
      <h4 className={cn("mb-1", getUiTypographyClassName({ role: "caption", tone: "soft", weight: "medium" }))}>
        {label}
      </h4>
      <div className={getUiTypographyClassName({ role: "metadata", tone: "default" })}>
        {children}
      </div>
    </section>
  );
}

function ExecutionNodeRunList({
  directory,
  execution,
  nodes,
}: {
  directory: ExecutionAgentDirectory;
  execution: ExecutionView;
  nodes: readonly ExecutionGraphNodeView[];
}) {
  const { t } = useI18n();
  return (
    <NodeDetailSection label={t("execution.runtime_activity")}>
      <ul className="space-y-1.5" data-execution-runtime-activity>
        {nodes.slice(0, 8).map((node) => {
          const item = execution.work_items?.find(
            (candidate) => candidate.id === node.work_item_id,
          ) ?? null;
          const owner = resolveExecutionGraphNodeAgent(directory, node, item, t);
          const status = resolveExecutionGraphNodeStatus(node, item);
          const summary = node.error_summary?.trim()
            || node.result_summary?.trim()
            || node.description?.trim()
            || "";
          return (
            <li
              data-execution-runtime-node={node.id}
              key={node.id}
            >
              <UiListRow
                className="items-start gap-2"
                density="dense"
                variant="outlined"
                leading={
                <ExecutionNodeAvatar
                  agent={owner}
                  current={status === "running"}
                  kind={node.kind}
                  size="nested"
                  status={status}
                  title={graphNodeHeading(node, item, t)}
                  toolName={node.name}
                />
                }
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className={cn("truncate", getUiTypographyClassName({ role: "metadata", tone: "default", weight: "medium" }))}>
                      {graphNodeHeading(node, item, t)}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-1.5 w-1.5 shrink-0 rounded-full bg-current",
                        selectedStatusTone(status),
                      )}
                    />
                  </div>
                  {summary ? (
                    <p className={cn("mt-0.5 line-clamp-2", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
                      {summary}
                    </p>
                  ) : null}
                </div>
              </UiListRow>
            </li>
          );
        })}
      </ul>
      {nodes.length > 8 ? (
        <p className={cn("mt-1", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
          {t("execution.runtime_activity_more", { count: nodes.length - 8 })}
        </p>
      ) : null}
    </NodeDetailSection>
  );
}

function formatEdgeObservedAt(value: string): string {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? value : timestamp.toISOString();
}

function selectedStatusTone(status: ExecutionWorkItemStatus): string {
  if (status === "accepted") {
    return "text-(--success)";
  }
  if (
    status === "blocked"
    || status === "changes_requested"
    || status === "failed"
  ) {
    return "text-(--warning)";
  }
  if (
    status === "running"
    || status === "submitted"
    || status === "ready"
    || status === "assigned"
  ) {
    return "text-(--primary)";
  }
  return "text-(--text-soft)";
}
