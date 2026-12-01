import { ExecutionRetryConfirmation } from "./execution-retry-confirmation";
/**
 * INPUT: Room/DM 共用 Execution resource、Agent 目录与精确 Agent round Task run。
 * OUTPUT: 无独立顶栏的 WorkGraph 主视图：标题与唯一历史下拉、状态 Badge 和保存动作并入画布控制行（空态复用同一行几何），以及当前有效图共用的恢复动作。
 * POS: 底部节点轨迹之外的完整图入口；只消费同一权威骨架 ExecutionView，节点运行详情经 exact session/Execution 按需读取，不解析 metadata 或另起状态机。
 */
"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import {
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  GitBranchPlus,
  LoaderCircle,
  Workflow,
} from "lucide-react";

import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import { ReadResourceReliabilityNotice } from "@/features/conversation/shared/read-resource-reliability-notice";
import { useResettableState } from "@/shared/lib/react/use-resettable-state";
import { previewWorkGraphWorkflowApi } from "@/lib/api/conversation/execution-api";
import { getErrorMessage } from "@/lib/error-message";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiBadge } from "@/shared/ui/display/badge";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import {
  UiActionMenu,
  type UiActionMenuItem,
} from "@/shared/ui/menu/action-menu";
import type { Agent } from "@/types/agent/agent";
import type { ExecutionStatus } from "@/types/conversation/execution";
import type { WorkGraphWorkflowPreview } from "@/types/conversation/workgraph-workflow";

import {
  hasExecutionGraph,
  hasManagedExecutionGraph,
  resolveExecutionWorkGraphHeaderModel,
  type ExecutionAgentDirectory,
} from "./execution-process-model";
import { useSharedExecutionContinuation } from "./execution-continuation-state";
import { useExecutionRecovery } from "./use-execution-recovery";
import { ExecutionWorkGraphCanvas } from "./execution-workgraph-canvas";
import { EXECUTION_WORKGRAPH_TOOLBAR_CLASS } from "./execution-workgraph-controls";
import type { ExecutionResource } from "./use-execution-resource";
import { useWorkGraphHistoryResource } from "./use-workgraph-history-resource";
import { useExecutionViewResource } from "./use-execution-view-resource";
import { useExecutionNodeDetailLoader } from "./use-execution-node-detail";
import { WorkGraphDistillationDialog } from "./workgraph-distillation-dialog";

type WorkGraphSurfaceMode = "current" | "history";

const EXECUTION_HEADER_STATUS_TONE: Record<ExecutionStatus, ComponentProps<typeof UiBadge>["tone"]> = {
  active: "active",
  waiting: "warning",
  paused: "warning",
  completed: "success",
  failed: "danger",
  cancelled: "idle",
  superseded: "idle",
};

export function ExecutionWorkGraphSurface({
  agents,
  directory,
  onOpenWorkspaceFile,
  resource,
  taskRuns,
}: {
  agents: readonly Agent[];
  directory: ExecutionAgentDirectory;
  onOpenWorkspaceFile?: (
    path: string,
    workspaceAgentId?: string | null,
  ) => void;
  resource: ExecutionResource;
  taskRuns: readonly ConversationTaskRun[];
}) {
  const { locale, t } = useI18n();
  const sessionScopeKey = resource.sessionKey ?? "";
  const [mode, setMode] = useResettableState<WorkGraphSurfaceMode>(
    "current",
    sessionScopeKey,
  );
  const [historyMenuOpen, setHistoryMenuOpen] = useResettableState(
    false,
    sessionScopeKey,
  );
  const [selectedHistoryId, setSelectedHistoryId] = useResettableState<
    string | null
  >(null, sessionScopeKey);
  const sketchSessionKey = resource.sessionKey ?? "";
  const historyTriggerRef = useRef<HTMLButtonElement>(null);
  const historyResource = useWorkGraphHistoryResource(
    resource.sessionKey,
    mode === "history" || historyMenuOpen,
  );
  useEffect(() => {
    if (!selectedHistoryId && historyResource.history.length > 0) {
      setSelectedHistoryId(historyResource.history[0].id);
    }
  }, [historyResource.history, selectedHistoryId, setSelectedHistoryId]);
  const currentExecution = hasManagedExecutionGraph(resource.execution)
    ? resource.execution
    : null;
  const localRecovery = useExecutionRecovery(sessionScopeKey, currentExecution?.id ?? "", resource.refresh);
  const sharedContinuation = useSharedExecutionContinuation();
  const recovery = sharedContinuation?.resource === resource ? sharedContinuation.action : localRecovery;
  const historyDetail = useExecutionViewResource(
    resource.sessionKey,
    mode === "history"
      ? historyResource.history.find((item) => item.id === selectedHistoryId)?.id
        ?? historyResource.history[0]?.id ?? null
      : null,
  );
  const execution = mode === "history" ? historyDetail.execution : currentExecution;
  const loadNodeDetail = useExecutionNodeDetailLoader(resource.sessionKey, execution?.id);
  const historyError = historyResource.error ?? historyDetail.error;
  const historyLoading = historyResource.isLoading || historyDetail.isLoading;
  const historyStale = Boolean(historyError && historyDetail.execution);
  const refreshHistory = () => { historyResource.refresh(); historyDetail.refresh(); };
  const sketchScopeKey = `${sessionScopeKey}\u0000${execution?.id ?? ""}`;
  const [sketchPreview, setSketchPreview] = useResettableState<
    WorkGraphWorkflowPreview | null
  >(null, sketchScopeKey);
  const [sketchLoading, setSketchLoading] = useResettableState(
    false,
    sketchScopeKey,
  );
  const [sketchError, setSketchError] = useResettableState<string | null>(
    null,
    sketchScopeKey,
  );
  const sketchScopeRef = useRef(sketchScopeKey);
  sketchScopeRef.current = sketchScopeKey;
  const sketchRequestRef = useRef(0);
  const sketchPendingRef = useRef<string | null>(null);
  useEffect(() => () => {
    sketchRequestRef.current += 1;
    sketchPendingRef.current = null;
  }, [sketchScopeKey]);
  const header = execution
    ? resolveExecutionWorkGraphHeaderModel(execution)
    : null;
  const hasNodes = hasExecutionGraph(execution);
  const runtimeProjectionPartial = Boolean(
    execution?.graph?.runtime_nodes_truncated
    || execution?.graph?.runtime_edges_truncated,
  );
  const lastSuccessfulAt = resource.lastSuccessfulAt
    ? new Date(resource.lastSuccessfulAt).toISOString()
    : null;
  const currentHeader = currentExecution
    ? resolveExecutionWorkGraphHeaderModel(currentExecution)
    : null;
  const historicalExecutions = historyResource.history.filter(
    (item) => item.id !== currentExecution?.id,
  );
  const historyMenuItems: UiActionMenuItem[] = [];
  if (currentExecution) {
    historyMenuItems.push({
      active: mode === "current",
      description: t("execution.surface_current"),
      icon: <Workflow className="h-3.5 w-3.5" />,
      label: currentHeader?.summary || t("execution.label"),
      trailing: mode === "current" ? <Check className="h-3.5 w-3.5 text-(--success)" /> : null,
      value: "current",
    });
  }
  historicalExecutions.forEach((item) => {
    const active = mode === "history" && item.id === selectedHistoryId;
    historyMenuItems.push({
      active,
      description: `${new Date(item.updated_at).toLocaleDateString(locale)} · ${item.work_item_count} ${t("execution.workflow_nodes_short")}`,
      icon: <Clock3 className="h-3.5 w-3.5" />,
      label: item.objective,
      trailing: active ? <Check className="h-3.5 w-3.5 text-(--success)" /> : null,
      value: `history:${item.id}`,
    });
  });
  if (historyResource.isLoading) {
    historyMenuItems.push({
      disabled: true,
      icon: <LoaderCircle className={getUiSpinnerClassName({ size: "sm" })} />,
      label: t("execution.surface_loading"),
      value: "loading",
    });
  } else if (historyResource.error) {
    historyMenuItems.push({
      disabled: true,
      icon: <CircleAlert className="h-3.5 w-3.5 text-(--warning)" />,
      label: t("execution.surface_history_load_failed"),
      value: "history-error",
    });
  } else if (historicalExecutions.length === 0) {
    historyMenuItems.push({
      disabled: true,
      icon: <Workflow className="h-3.5 w-3.5" />,
      label: t("execution.surface_history_menu_empty"),
      value: "history-empty",
    });
  }

  const handleOpenSketch = () => {
    if (!execution || !sketchSessionKey || sketchLoading || sketchPendingRef.current === sketchScopeKey) {
      return;
    }
    const requestedScope = sketchScopeKey;
    const requestId = ++sketchRequestRef.current;
    sketchPendingRef.current = requestedScope;
    setSketchLoading(true);
    setSketchError(null);
    void previewWorkGraphWorkflowApi(sketchSessionKey, execution.id, locale)
      .then((preview) => {
        if (sketchScopeRef.current === requestedScope && sketchRequestRef.current === requestId) {
          setSketchPreview(preview);
        }
      })
      .catch((reason: unknown) => {
        if (sketchScopeRef.current === requestedScope && sketchRequestRef.current === requestId) {
          setSketchError(getErrorMessage(reason, t("execution.workflow_preview_failed")));
        }
      })
      .finally(() => {
        if (sketchScopeRef.current === requestedScope && sketchRequestRef.current === requestId) {
          sketchPendingRef.current = null;
          setSketchLoading(false);
        }
      });
  };

  // 标题/历史与生命周期动作并入画布控制行，不另起一栏顶栏；空态复用同一行几何。
  const toolbarLeading = (
    <div
      className="flex min-w-0 flex-1 items-center gap-0.5 pl-2"
      data-execution-header-context
      data-execution-header-status={header?.status}
    >
      <div className={cn("min-w-0 truncate", getUiTypographyClassName({ role: "control", weight: "semibold", tone: "strong" }))}>
        {header?.summary || t("execution.label")}
      </div>
      <UiIconButton
        ref={historyTriggerRef}
        aria-expanded={historyMenuOpen}
        aria-haspopup="menu"
        aria-label={t("execution.surface_history")}
        onClick={() => setHistoryMenuOpen((open) => !open)}
        size="sm"
        title={t("execution.surface_history")}
        variant="ghost"
      >
        <ChevronDown className={cn(
          "h-3.5 w-3.5 transition-transform",
          historyMenuOpen && "rotate-180",
        )} />
      </UiIconButton>
      <UiActionMenu
        anchorRef={historyTriggerRef}
        ariaLabel={t("execution.surface_history")}
        density="compact"
        isOpen={historyMenuOpen}
        items={historyMenuItems}
        minWidth={280}
        onClose={() => setHistoryMenuOpen(false)}
        onSelect={(value) => {
          if (value === "current") {
            setMode("current");
          } else if (value.startsWith("history:")) {
            setSelectedHistoryId(value.slice("history:".length));
            setMode("history");
          }
        }}
        placement="bottom"
      />
    </div>
  );
  const toolbarTrailing = (
    <div
      className="flex shrink-0 items-center gap-2"
      data-execution-header-actions
    >
      {header && header.status !== "active" ? (
        <UiBadge
          data-execution-header-notice-status={header.status}
          shape="pill"
          size="md"
          tone={EXECUTION_HEADER_STATUS_TONE[header.status]}
        >
          {t(header.statusLabelKey)}
        </UiBadge>
      ) : null}
      {header?.status === "completed" && execution && sketchSessionKey ? (
        <UiButton
          className="shrink-0"
          data-workgraph-save-sketch
          disabled={sketchLoading}
          onClick={handleOpenSketch}
          size="xs"
          tone="primary"
          variant="surface"
        >
          {sketchLoading
            ? <LoaderCircle className={getUiSpinnerClassName({ size: "sm" })} />
            : <GitBranchPlus className="h-3.5 w-3.5" />}
          {t(sketchLoading
            ? "execution.workflow_extracting_sketch"
            : "execution.workflow_save_as_sketch")}
        </UiButton>
      ) : null}
      {execution?.graph?.history_pending ? (
        <UiBadge shape="pill" size="xs" tone="warning" title={t("execution.surface_history_pending")}>
          {t("execution.surface_history_pending")}
        </UiBadge>
      ) : null}
      {runtimeProjectionPartial ? (
        <UiBadge
          aria-label={t("execution.surface_partial", {
            nodes: execution?.graph?.runtime_node_total ?? 0,
            edges: execution?.graph?.runtime_edge_total ?? 0,
          })}
          icon={<CircleAlert aria-hidden="true" className="h-3 w-3" />}
          shape="pill"
          size="xs"
          tone="warning"
          title={t("execution.surface_partial", {
            nodes: execution?.graph?.runtime_node_total ?? 0,
            edges: execution?.graph?.runtime_edge_total ?? 0,
          })}
        >
          <span>{t("execution.surface_partial_short")}</span>
        </UiBadge>
      ) : null}
      {mode === "current" && resource.isStale ? (
        <UiBadge
          aria-label={t("execution.surface_stale")}
          icon={<CircleAlert aria-hidden="true" className="h-3 w-3" />}
          shape="pill"
          size="xs"
          tone="warning"
          title={lastSuccessfulAt
            ? t("execution.surface_stale_at", { time: lastSuccessfulAt })
            : t("execution.surface_stale")}
        >
          <span>{t("execution.surface_stale_short")}</span>
        </UiBadge>
      ) : null}
    </div>
  );

  return (
    <section
      aria-label={t("execution.label")}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col"
      data-execution-workgraph-surface
      data-execution-workgraph-stale={mode === "current" && resource.isStale ? "true" : undefined}
      data-execution-workgraph-partial={runtimeProjectionPartial ? "true" : undefined}
      data-execution-last-successful-at={lastSuccessfulAt ?? undefined}
    >
      {sharedContinuation?.resource !== resource ? <ExecutionRetryConfirmation action={localRecovery} /> : null}

      {sketchError ? (
        <UiResourceState
          className="min-h-0 border-b dialog-divider px-4 py-3"
          impact={t("execution.workflow_preview_failed_impact")}
          primaryAction={{
            busy: sketchLoading,
            busyLabel: t("execution.workflow_extracting_sketch"),
            label: t("execution.workflow_preview_retry"),
            onClick: handleOpenSketch,
          }}
          size="sm"
          state="error"
          title={t("execution.workflow_preview_failed_title")}
          urgency="polite"
          variant="plain"
        />
      ) : null}

      {mode === "current" && resource.error ? (
        <ReadResourceReliabilityNotice
          impact={t(resource.isStale
            ? "execution.surface_stale_impact"
            : "execution.surface_unavailable_impact")}
          isRefreshing={resource.isLoading}
          onRefresh={resource.refresh}
          problem={t("execution.surface_load_failed")}
          resource="workgraph-current"
          stale={resource.isStale}
        />
      ) : null}

      {mode === "history" && historyError ? (
        <ReadResourceReliabilityNotice
          impact={t(historyStale
            ? "execution.surface_history_stale_impact"
            : "execution.surface_history_unavailable_impact")}
          isRefreshing={historyLoading}
          onRefresh={refreshHistory}
          problem={t("execution.surface_history_load_failed")}
          resource="workgraph-history"
          stale={historyStale}
        />
      ) : null}

      {execution && hasNodes ? (
        <ExecutionWorkGraphCanvas
          currentId={header?.currentNodeId ?? null}
          directory={directory}
          execution={execution}
          key={execution.id}
          loadNodeDetail={loadNodeDetail}
          recovery={mode === "current" && !resource.isStale && !resource.error ? recovery : undefined}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
          taskRuns={taskRuns}
          toolbarLeading={toolbarLeading}
          toolbarTrailing={toolbarTrailing}
        />
      ) : (
        <>
          <div className={EXECUTION_WORKGRAPH_TOOLBAR_CLASS}>
            <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-2 gap-y-1">
              {toolbarLeading}
              {toolbarTrailing}
            </div>
          </div>
          <div className="grid min-h-0 flex-1 place-items-center px-6 py-8 text-center">
            <div className="flex max-w-64 flex-col items-center gap-2 text-(--text-soft)">
              {(mode === "history" ? historyLoading : resource.isLoading) ? (
                <LoaderCircle
                  className={getUiSpinnerClassName({ size: "lg", tone: "muted" })}
                />
              ) : (mode === "history" ? historyError : resource.error) ? (
                <CircleAlert className="h-5 w-5 text-(--warning)" />
              ) : (
                <Workflow className="h-5 w-5 text-(--icon-muted)" />
              )}
              <p className={getUiTypographyClassName({ role: "supporting", tone: "muted" })}>
                {(mode === "history" ? historyLoading : resource.isLoading)
                  ? t("execution.surface_loading")
                  : (mode === "history" ? historyError : resource.error)
                  ? t("execution.surface_error")
                  : mode === "history"
                  ? t("execution.surface_history_empty")
                  : t("execution.surface_empty")}
              </p>
            </div>
          </div>
        </>
      )}
      {sketchPreview ? (
        <WorkGraphDistillationDialog
          agents={agents}
          onClose={() => setSketchPreview(null)}
          preview={sketchPreview}
          sessionKey={sketchSessionKey}
        />
      ) : null}
    </section>
  );
}
