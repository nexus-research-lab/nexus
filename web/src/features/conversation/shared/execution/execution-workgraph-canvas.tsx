/**
 * INPUT: 权威 Execution Graph 骨架（或内联预览图）与可选节点详情读取函数、Agent 目录、当前 Graph 节点、节点展示密度与精确 Agent round Task run。
 * OUTPUT: 在焦点稳定、全边界可达且不叠加伪主图底框的工作板上显示图标或可读摘要卡片、可整体悬停聚焦的子图、正交流程边、唯一节点/边检查器外壳、公共静态运行活动行、共享关闭动作、统一节点/运行耗时及完整交互的大图弹窗；工具栏（可并入宿主 Surface 的标题与动作槽位）和关系图例独立于点阵画布，详情按可视视口避让所选节点/边端点并保持屏幕字号。
 * POS: DM/Room 共用的 Execution Graph 读图与显式恢复入口，只持有选择、折叠、搜索、悬停追踪与 SVG 渲染；白板视口交互归 `use-execution-graph-viewport.ts`，检查器正文归 `execution-workgraph-inspectors.tsx`；恢复只受理请求，不改画布状态；历史 Task 按节点 Attempt 隔离，文件操作使用真实节点工作区身份；一级运行树外框与内部方向边只按结构化父身份投影，不从自由文本反推关系。
 */
"use client";

import { UiTooltip } from "@/shared/ui/overlay/tooltip";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";

import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import {
  UiDialogBackdrop,
  UiDialogBody,
  UiDialogPortal,
  UiDialogShell,
} from "@/shared/ui/dialog/dialog";
import type { ExecutionView } from "@/types/conversation/execution";

import type { ExecutionRecoveryAction } from "./use-execution-recovery";
import { ExecutionNodeAvatar } from "./execution-node-avatar";
import type { ExecutionNodeDetailLoader } from "./use-execution-node-detail";
import { resolveExecutionNodeTaskRun } from "./execution-node-task-model";
import {
  compactExecutionNodeObjective,
  orderedExecutionGraphNodes,
  resolveExecutionGraphNodeAgent,
  resolveExecutionGraphNodeStatus,
  type ExecutionAgentDirectory,
} from "./execution-process-model";
import { createExecutionGraphLayoutCache } from "./execution-workgraph-layout";
import {
  useExecutionGraphViewportNavigation,
  useExecutionGraphViewportSize,
} from "./use-execution-graph-viewport";
import type { ExecutionGraphNodePresentation } from "./execution-workgraph-layout-model";
import { ExecutionWorkGraphControls } from "./execution-workgraph-controls";
import {
  EXECUTION_GRAPH_ZOOM_STEP,
  nextExecutionGraphSearchResult,
  projectExecutionGraphCollapse,
  resolveExecutionGraphGroupTrace,
  resolveExecutionGraphInspectorPlacement,
  resolveExecutionGraphNodeAncestors,
  resolveExecutionGraphTrace,
  searchExecutionGraphNodes,
} from "./execution-workgraph-interaction-model";
import { ExecutionEdgeInspector, ExecutionNodeInspector } from "./execution-workgraph-inspectors";
import {
  EDGE_KIND_LABEL_KEY,
  graphNodeHeading,
  graphNodeTitle,
} from "./execution-workgraph-labels";

const CONTROL_EDGE_COLOR = "color-mix(in srgb, var(--warning) 62%, var(--icon-muted))";


interface ExecutionWorkGraphCanvasProps {
  currentId: string | null;
  directory: ExecutionAgentDirectory;
  execution: ExecutionView;
  onCloseExpanded?: () => void;
  recovery?: ExecutionRecoveryAction;
  nodePresentation?: ExecutionGraphNodePresentation;
  onOpenWorkspaceFile?: (
    path: string,
    workspaceAgentId?: string | null,
  ) => void;
  taskRuns: readonly ConversationTaskRun[];
  /** 公共骨架图必须提供：检查器按节点读取摘要、NodeRun 与子节点；内联预览图缺省。 */
  loadNodeDetail?: ExecutionNodeDetailLoader;
  /** 宿主 Surface 的标题/历史与动作，并入画布控制行而不另起顶栏；大图弹窗不继承。 */
  toolbarLeading?: ReactNode;
  toolbarTrailing?: ReactNode;
}

export function ExecutionWorkGraphCanvas({
  currentId,
  directory,
  execution,
  onCloseExpanded,
  recovery,
  nodePresentation = "icon",
  onOpenWorkspaceFile,
  taskRuns,
  loadNodeDetail,
  toolbarLeading,
  toolbarTrailing,
}: ExecutionWorkGraphCanvasProps) {
  const { t } = useI18n();
  const markerId = `execution-arrow-${useId().replace(/:/g, "")}`;
  const loopMarkerId = `${markerId}-loop`;
  const focusedMarkerId = `${markerId}-focused`;
  const { viewportRef, viewportSize } = useExecutionGraphViewportSize();
  const [collapsedNodeIds, setCollapsedNodeIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [expandedOpen, setExpandedOpen] = useState(false);
  const [pendingFocusId, setPendingFocusId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectEdge = (edgeId: string) => {
    setSelectedId(null);
    setSelectedEdgeId(edgeId);
  };
  const collapse = useMemo(
    () => projectExecutionGraphCollapse(execution, collapsedNodeIds),
    [collapsedNodeIds, execution],
  );
  const layoutForTopology = useMemo(() => createExecutionGraphLayoutCache(), []);
  const layout = useMemo(
    () => layoutForTopology(
      execution,
      viewportSize.width || undefined,
      collapse.hiddenNodeIds,
      nodePresentation,
    ),
    [collapse.hiddenNodeIds, execution, layoutForTopology, nodePresentation, viewportSize.width],
  );
  const closeGraphDetails = () => {
    setSelectedId(null);
    setSelectedEdgeId(null);
  };
  const {
    fitGraph,
    panning,
    panPaddingX,
    panPaddingY,
    requestZoomAtViewportCenter,
    setViewportScroll,
    spacePanReady,
    viewportHandlers,
    viewportScroll,
    zoom,
    zoomRef,
  } = useExecutionGraphViewportNavigation({
    contentHeight: layout.height,
    contentWidth: layout.width,
    onDismiss: closeGraphDetails,
    viewportRef,
    viewportSize,
  });
  const searchResultIds = useMemo(
    () => searchExecutionGraphNodes(execution, query),
    [execution, query],
  );
  const currentSearchResultIndex = selectedId
    ? searchResultIds.indexOf(selectedId)
    : -1;
  const selectedLayoutNode = layout.nodes.find(
    (candidate) => candidate.node.id === selectedId,
  ) ?? null;
  const selectedLayoutEdge = layout.edges.find(
    (candidate) => candidate.id === selectedEdgeId,
  ) ?? null;
  const activeTraceNodeId = selectedId ?? (selectedEdgeId ? null : hoveredNodeId);
  const activeTraceEdgeId = selectedEdgeId ?? (selectedId ? null : hoveredEdgeId);
  const graphTrace = useMemo(
    () => resolveExecutionGraphTrace(layout.edges, activeTraceNodeId),
    [activeTraceNodeId, layout.edges],
  );
  const activeTraceEdge = activeTraceEdgeId
    ? layout.edges.find((edge) => edge.id === activeTraceEdgeId) ?? null
    : null;
  const activeTraceGroup = activeTraceNodeId === null && activeTraceEdge === null
    ? layout.groups.find((group) => group.id === hoveredGroupId) ?? null
    : null;
  const groupTrace = useMemo(
    () => resolveExecutionGraphGroupTrace(
      layout.edges,
      activeTraceGroup?.nodeIds ?? [],
    ),
    [activeTraceGroup?.nodeIds, layout.edges],
  );
  const traceActive = activeTraceNodeId !== null
    || activeTraceEdge !== null
    || activeTraceGroup !== null;
  const tracedNodeIds = activeTraceEdge
    ? new Set([activeTraceEdge.sourceId, activeTraceEdge.targetId])
    : activeTraceGroup
    ? groupTrace.nodeIds
    : graphTrace.nodeIds;
  const tracedEdgeIds = activeTraceEdge
    ? new Set([activeTraceEdge.id])
    : activeTraceGroup
    ? groupTrace.edgeIds
    : graphTrace.edgeIds;
  const selectedItem = selectedLayoutNode?.item ?? null;
  const selectedAttempt = selectedLayoutNode?.node.attempt_id
    ? selectedItem?.attempts?.find(
      (attempt) => attempt.id === selectedLayoutNode.node.attempt_id,
    ) ?? null
    : null;
  const selectedTaskRun = selectedItem && selectedLayoutNode?.node.kind === "agent"
    ? resolveExecutionNodeTaskRun(selectedItem, taskRuns, selectedLayoutNode.node.attempt_id)
    : null;
  const edgeEndpoints = selectedLayoutEdge
    ? layout.nodes.filter((node) => node.node.id === selectedLayoutEdge.sourceId
      || node.node.id === selectedLayoutEdge.targetId)
    : [];
  const edgeBounds = edgeEndpoints.length > 0 ? {
    left: Math.min(...edgeEndpoints.map((node) => node.x - node.width / 2)),
    right: Math.max(...edgeEndpoints.map((node) => node.x + node.width / 2)),
    top: Math.min(...edgeEndpoints.map((node) => node.y - node.height / 2)),
    bottom: Math.max(...edgeEndpoints.map((node) => node.y + node.height / 2)),
  } : null;
  const inspectorAnchor = selectedLayoutNode ?? (edgeBounds ? {
    x: (edgeBounds.left + edgeBounds.right) / 2,
    y: (edgeBounds.top + edgeBounds.bottom) / 2,
    width: edgeBounds.right - edgeBounds.left,
    height: edgeBounds.bottom - edgeBounds.top,
  } : null);
  const inspectorStyle: CSSProperties | undefined = inspectorAnchor ? (() => {
    const placement = resolveExecutionGraphInspectorPlacement({
      anchorX: panPaddingX + inspectorAnchor.x * zoom - viewportScroll.left,
      anchorY: panPaddingY + inspectorAnchor.y * zoom - viewportScroll.top,
      anchorWidth: inspectorAnchor.width * zoom,
      anchorHeight: inspectorAnchor.height * zoom,
      viewportWidth: viewportSize.width || layout.width,
      viewportHeight: viewportSize.height || 448,
    });
    return {
      ...placement,
      left: (placement.left + viewportScroll.left - panPaddingX) / zoom,
      top: (placement.top + viewportScroll.top - panPaddingY) / zoom,
      transform: `scale(${1 / zoom})`,
      transformOrigin: "top left",
    };
  })() : undefined;

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport && (selectedId || selectedEdgeId)) {
      setViewportScroll({ left: viewport.scrollLeft, top: viewport.scrollTop });
    }
  }, [selectedId, selectedEdgeId, setViewportScroll, viewportRef]);

  useEffect(() => {
    if (
      selectedId
      && !orderedExecutionGraphNodes(execution).some((node) => node.id === selectedId)
    ) {
      setSelectedId(null);
    }
  }, [execution, selectedId]);

  useEffect(() => {
    if (selectedEdgeId && !layout.edges.some((edge) => edge.id === selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
  }, [layout.edges, selectedEdgeId]);

  useEffect(() => {
    if (hoveredGroupId && !layout.groups.some((group) => group.id === hoveredGroupId)) {
      setHoveredGroupId(null);
    }
  }, [hoveredGroupId, layout.groups]);

  useEffect(() => {
    if (!query || searchResultIds.length === 0 || currentSearchResultIndex >= 0) {
      return;
    }
    const nodeId = searchResultIds[0];
    const ancestors = new Set(resolveExecutionGraphNodeAncestors(execution, nodeId));
    setCollapsedNodeIds((current) => {
      const next = new Set([...current].filter((id) => !ancestors.has(id)));
      return next.size === current.size ? current : next;
    });
    setSelectedId(nodeId);
    setSelectedEdgeId(null);
    setPendingFocusId(nodeId);
  }, [currentSearchResultIndex, execution, query, searchResultIds]);

  useEffect(() => {
    if (!pendingFocusId || !layout.nodes.some((item) => item.node.id === pendingFocusId)) {
      return;
    }
    const viewport = viewportRef.current;
    const target = layout.nodes.find((item) => item.node.id === pendingFocusId);
    if (!viewport || !target) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      viewport.scrollTo({
        behavior: "smooth",
        left: panPaddingX + target.x * zoomRef.current - viewport.clientWidth / 2,
        top: panPaddingY + target.y * zoomRef.current - viewport.clientHeight / 2,
      });
      setPendingFocusId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [layout.nodes, panPaddingX, panPaddingY, pendingFocusId, viewportRef, zoomRef]);

  const revealNode = (nodeId: string | null) => {
    if (!nodeId) {
      return;
    }
    const ancestors = new Set(resolveExecutionGraphNodeAncestors(execution, nodeId));
    setCollapsedNodeIds((current) => {
      const next = new Set([...current].filter((id) => !ancestors.has(id)));
      return next.size === current.size ? current : next;
    });
    setSelectedId(nodeId);
    setSelectedEdgeId(null);
    setPendingFocusId(nodeId);
  };
  const navigateSearch = (direction: -1 | 1) => {
    revealNode(nextExecutionGraphSearchResult(searchResultIds, selectedId, direction));
  };
  const collapsibleNodeIds = [...collapse.descendantCountByNodeId.keys()];
  const collapsedCount = collapsibleNodeIds.filter((id) => collapsedNodeIds.has(id)).length;
  return (
    <Fragment>
      <div
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        data-execution-node-map
      >
      <ExecutionWorkGraphControls
        collapsibleCount={collapsibleNodeIds.length}
        collapsedCount={collapsedCount}
        currentResultIndex={currentSearchResultIndex}
        leading={toolbarLeading}
        onCollapseAll={() => setCollapsedNodeIds(new Set(collapsibleNodeIds))}
        onExpandAll={() => setCollapsedNodeIds(new Set())}
        onFit={fitGraph}
        onLocateCurrent={() => revealNode(currentId)}
        onNextResult={() => navigateSearch(1)}
        onOpenExpanded={onCloseExpanded ? undefined : () => setExpandedOpen(true)}
        onCloseExpanded={onCloseExpanded}
        onPreviousResult={() => navigateSearch(-1)}
        onQueryChange={setQuery}
        onResetZoom={() => requestZoomAtViewportCenter(1)}
        onZoomIn={() => requestZoomAtViewportCenter(
          zoomRef.current + EXECUTION_GRAPH_ZOOM_STEP,
        )}
        onZoomOut={() => requestZoomAtViewportCenter(
          zoomRef.current - EXECUTION_GRAPH_ZOOM_STEP,
        )}
        query={query}
        resultCount={searchResultIds.length}
        trailing={toolbarTrailing}
        zoom={zoom}
      />
      {/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The focusable ARIA application is the native interaction surface for this read-only whiteboard; pan and zoom handlers come from useExecutionGraphViewportNavigation, and no HTML element provides equivalent semantics. */}
      <div
        aria-keyshortcuts="Control+= Meta+= Control+- Meta+- Control+0 Meta+0 Alt+1 Escape ArrowUp ArrowDown ArrowLeft ArrowRight"
        aria-label={t("execution.label")}
        ref={viewportRef}
        className={cn(
          "soft-scrollbar min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain p-2 outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-(--primary)",
          panning ? "cursor-grabbing select-none" : "cursor-grab",
        )}
        data-execution-board-grid
        data-execution-board-panning={panning ? "true" : "false"}
        data-execution-board-space-pan={spacePanReady ? "true" : "false"}
        {...viewportHandlers}
        onScroll={(event) => {
          if (selectedId || selectedEdgeId) {
            const viewport = event.currentTarget;
            setViewportScroll({ left: viewport.scrollLeft, top: viewport.scrollTop });
          }
        }}
        role="application"
        style={{
          backgroundImage: "radial-gradient(circle, var(--divider-subtle-color) 0.8px, transparent 0.8px)",
          backgroundPosition: "12px 12px",
          backgroundSize: "24px 24px",
          touchAction: "pan-x pan-y",
        }}
        tabIndex={0}
      >
        <div
          className="relative shrink-0"
          data-execution-pan-padding-x={panPaddingX}
          data-execution-pan-padding-y={panPaddingY}
          data-execution-workgraph-scale={zoom}
          style={{
            height: layout.height * zoom + panPaddingY * 2,
            width: layout.width * zoom + panPaddingX * 2,
          }}
        >
        <div
          aria-label={t("execution.label")}
          className="absolute origin-top-left overflow-visible"
          data-execution-workgraph-canvas
          data-execution-node-detail-mode="popover"
          role="group"
          style={{
            height: layout.height,
            left: panPaddingX,
            top: panPaddingY,
            transform: `scale(${zoom})`,
            width: layout.width,
          }}
        >
          {layout.groups.map((group) => {
            const traced = group.nodeIds.some((nodeId) => tracedNodeIds.has(nodeId));
            const hovered = activeTraceGroup?.id === group.id;
            return (
              <div
                aria-hidden="true"
                className={cn(
                  "pointer-events-auto absolute z-0 rounded-(--radius-surface-xl) border border-[color:color-mix(in_srgb,var(--divider-subtle-color)_78%,transparent)] bg-[color:color-mix(in_srgb,var(--surface-control-background)_48%,transparent)] transition-[border-color,background-color,box-shadow,opacity] duration-(--motion-duration-fast)",
                  hovered
                    && "border-[color:color-mix(in_srgb,var(--primary)_48%,var(--divider-subtle-color))] bg-[color:color-mix(in_srgb,var(--primary)_4%,var(--surface-control-background))] ring-2 ring-[color:color-mix(in_srgb,var(--primary)_8%,transparent)]",
                )}
                data-execution-subgraph-hovered={hovered ? "true" : undefined}
                data-execution-subgraph-root={group.id}
                data-execution-subgraph-traced={traceActive && traced ? "true" : undefined}
                key={group.id}
                onMouseEnter={() => setHoveredGroupId(group.id)}
                onMouseLeave={() => setHoveredGroupId((current) => (
                  current === group.id ? null : current
                ))}
                style={{
                  height: group.height,
                  left: group.x,
                  opacity: traceActive && !traced ? 0.22 : 1,
                  top: group.y,
                  width: group.width,
                }}
              />
            );
          })}
          <svg
            aria-label={t("execution.edge_layer")}
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
            data-execution-edge-layer
            role="group"
            viewBox={`0 0 ${layout.width} ${layout.height}`}
          >
            <defs>
              <marker
                id={markerId}
                markerHeight="5"
                markerUnits="strokeWidth"
                markerWidth="5"
                orient="auto"
                refX="4"
                refY="2.5"
                viewBox="0 0 5 5"
              >
                <path d="M 0 0 L 5 2.5 L 0 5 z" fill="var(--icon-muted)" />
              </marker>
              <marker
                id={loopMarkerId}
                markerHeight="5"
                markerUnits="strokeWidth"
                markerWidth="5"
                orient="auto"
                refX="4"
                refY="2.5"
                viewBox="0 0 5 5"
              >
                <path
                  d="M 0 0 L 5 2.5 L 0 5 z"
                  fill={CONTROL_EDGE_COLOR}
                />
              </marker>
              <marker
                id={focusedMarkerId}
                markerHeight="5"
                markerUnits="strokeWidth"
                markerWidth="5"
                orient="auto"
                refX="4"
                refY="2.5"
                viewBox="0 0 5 5"
              >
                <path d="M 0 0 L 5 2.5 L 0 5 z" fill="var(--primary)" />
              </marker>
            </defs>
            {layout.ports.map((port) => {
              const traced = port.edgeIds.some((edgeId) => tracedEdgeIds.has(edgeId));
              return (
                <circle
                  aria-hidden="true"
                  cx={port.x}
                  cy={port.y}
                  data-execution-boundary-port={port.id}
                  data-execution-boundary-port-role={port.role}
                  data-execution-boundary-port-side={port.side}
                  fill={traceActive && traced
                    ? "var(--primary)"
                    : "var(--surface-panel-background)"}
                  key={port.id}
                  opacity={traceActive && !traced ? 0.16 : 0.9}
                  r={traceActive && traced ? 3 : 2.5}
                  stroke={traceActive && traced ? "var(--primary)" : "var(--icon-muted)"}
                  strokeWidth="1.2"
                  style={{ transition: "opacity 150ms ease, fill 150ms ease" }}
                />
              );
            })}
            {layout.edges.map((edge) => {
              const selected = edge.id === selectedEdgeId;
              const hovered = edge.id === hoveredEdgeId;
              const traced = tracedEdgeIds.has(edge.id);
              const dimmed = traceActive && !traced;
              const control = edge.kind === "loop_back" || edge.kind === "retry";
              const paired = edge.paired;
              const emphasized = selected || hovered || (traceActive && traced);
              return (
                <Fragment key={edge.id}>
                  {traceActive && traced && edge.sourceTailPath ? (
                    <path
                      aria-hidden="true"
                      d={edge.sourceTailPath}
                      data-execution-edge-endpoint-tail="source"
                      data-execution-edge-endpoint-tail-for={edge.id}
                      fill="none"
                      opacity="0.72"
                      stroke="var(--primary)"
                      strokeDasharray="2 3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="1.1"
                    />
                  ) : null}
                  {traceActive && traced && edge.targetTailPath ? (
                    <path
                      aria-hidden="true"
                      d={edge.targetTailPath}
                      data-execution-edge-endpoint-tail="target"
                      data-execution-edge-endpoint-tail-for={edge.id}
                      fill="none"
                      opacity="0.72"
                      stroke="var(--primary)"
                      strokeDasharray="2 3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="1.1"
                    />
                  ) : null}
                  <path
                    aria-hidden="true"
                    d={edge.path}
                    data-execution-edge-kind={edge.kind}
                    data-execution-edge-paired={paired ? "true" : undefined}
                    data-execution-edge-selected={edge.id === selectedEdgeId
                      ? "true"
                      : undefined}
                    data-execution-edge-source={edge.sourceId}
                    data-execution-edge-target={edge.targetId}
                    data-execution-edge-traced={traceActive && traced
                      ? "true"
                      : undefined}
                    fill="none"
                    markerEnd={`url(#${emphasized ? focusedMarkerId : control ? loopMarkerId : markerId})`}
                    opacity={dimmed ? 0.12 : emphasized ? 1 : control ? 0.78 : 0.62}
                    stroke={emphasized ? "var(--primary)" : control ? CONTROL_EDGE_COLOR : "var(--icon-muted)"}
                    strokeDasharray={edge.kind === "retry" ? "4 3" : undefined}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={selected || hovered ? 1.7 : 1.25}
                    style={{ transition: "opacity 150ms ease, stroke 150ms ease" }}
                  />
                  <path
                    aria-hidden="true"
                    className="pointer-events-auto cursor-pointer"
                    d={edge.path}
                    data-execution-edge-line-hit={edge.id}
                    fill="none"
                    onClick={(event) => {
                      event.stopPropagation();
                      selectEdge(edge.id);
                    }}
                    onMouseEnter={() => setHoveredEdgeId(edge.id)}
                    onMouseLeave={() => setHoveredEdgeId((current) => (
                      current === edge.id ? null : current
                    ))}
                    stroke="transparent"
                    strokeLinecap="round"
                    strokeWidth="12"
                    style={{ pointerEvents: "stroke" }}
                  />
                </Fragment>
              );
            })}
            {layout.junctions.map((junction) => {
              const traced = junction.edgeIds.some((edgeId) => tracedEdgeIds.has(edgeId));
              return (
                <circle
                  aria-hidden="true"
                  cx={junction.x}
                  cy={junction.y}
                  data-execution-edge-junction={junction.id}
                  data-execution-edge-junction-kind={junction.kind}
                  fill={traceActive && traced ? "var(--primary)" : "var(--icon-muted)"}
                  key={junction.id}
                  opacity={traceActive && !traced ? 0.12 : traceActive ? 0.9 : 0.68}
                  r={traceActive && traced ? 2.6 : 2.1}
                  stroke="var(--surface-panel-background)"
                  strokeWidth="1.2"
                  style={{ transition: "opacity 150ms ease, fill 150ms ease" }}
                />
              );
            })}
          </svg>

          {layout.edges.map((edge) => (
            <UiTooltip label={edge.id === selectedEdgeId ? null : `${t("execution.edge_details")}: ${t(EDGE_KIND_LABEL_KEY[edge.kind])}`} key={`edge-control:${edge.id}`}><button
              aria-label={`${t("execution.edge_details")}: ${t(EDGE_KIND_LABEL_KEY[edge.kind])}`}
              className="absolute z-10 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--primary) focus-visible:ring-offset-1"
              data-execution-edge-hit-kind={edge.kind}
              data-execution-edge-hit-target={edge.id}

              onClick={(event) => {
                event.stopPropagation();
                selectEdge(edge.id);
              }}
              onBlur={() => setHoveredEdgeId((current) => (
                current === edge.id ? null : current
              ))}
              onFocus={() => setHoveredEdgeId(edge.id)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") {
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                selectEdge(edge.id);
              }}
              onMouseEnter={() => setHoveredEdgeId(edge.id)}
              onMouseLeave={() => setHoveredEdgeId((current) => (
                current === edge.id ? null : current
              ))}
              style={{ left: edge.x, top: edge.y }}

              type="button"
            /></UiTooltip>
          ))}

          {layout.nodes.map(({ height, item, node, size, width, x, y }) => {
            const owner = resolveExecutionGraphNodeAgent(directory, node, item, t);
            const status = resolveExecutionGraphNodeStatus(node, item);
            const selected = node.id === selectedId;
            const current = node.id === currentId;
            const traced = tracedNodeIds.has(node.id);
            const title = graphNodeTitle(node, item, owner?.name, t);
            const summaryHeading = item?.subject.trim()
              || graphNodeHeading(node, item, t);
            const summaryObjective = compactExecutionNodeObjective(
              item?.objective ?? node.description ?? "",
              owner?.name,
              owner?.nameIsFallback,
            );
            const descendantCount = collapse.descendantCountByNodeId.get(node.id) ?? 0;
            const collapsed = collapsedNodeIds.has(node.id);
            return (
              <Fragment key={node.id}>
              <UiTooltip label={selected ? null : title}><button
                aria-label={`${t("execution.details")}: ${title}`}
                aria-pressed={selected}
                className={cn(
                  "absolute z-10 transition-[left,top,transform,border-color,box-shadow,opacity,filter] duration-(--motion-duration-layout) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--primary)",
                  nodePresentation === "summary"
                    ? "grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 overflow-hidden rounded-(--radius-surface-lg) border border-(--surface-control-border) bg-(--surface-panel-background) px-3 py-2 text-left shadow-(--surface-control-shadow) hover:border-[color:color-mix(in_srgb,var(--primary)_34%,var(--surface-control-border))]"
                    : "grid place-items-center rounded-(--radius-surface-xl)",
                  selected
                    && nodePresentation === "summary"
                    && "border-(--primary) ring-2 ring-[color:color-mix(in_srgb,var(--primary)_16%,transparent)]",
                  traceActive && !traced && "opacity-25 saturate-[0.55]",
                )}
                data-execution-attempt-id={node.attempt_id || undefined}
                data-execution-current-node={current ? "true" : undefined}
                data-execution-graph-node-id={node.id}
                data-execution-node-presentation={nodePresentation}
                data-execution-node-selected={selected ? "true" : undefined}
                data-execution-node-traced={traceActive && traced ? "true" : undefined}
                data-execution-work-item-id={node.work_item_id || undefined}
                onClick={() => {
                  setSelectedEdgeId(null);
                  setSelectedId(node.id);
                }}
                onBlur={() => setHoveredNodeId((hovered) => (
                  hovered === node.id ? null : hovered
                ))}
                onFocus={() => setHoveredNodeId(node.id)}
                onMouseEnter={() => setHoveredNodeId(node.id)}
                onMouseLeave={() => setHoveredNodeId((hovered) => (
                  hovered === node.id ? null : hovered
                ))}
                style={{
                  height: nodePresentation === "summary" ? height : size + 8,
                  left: x - (nodePresentation === "summary" ? width : size + 8) / 2,
                  top: y - (nodePresentation === "summary" ? height : size + 8) / 2,
                  width: nodePresentation === "summary" ? width : size + 8,
                }}

                type="button"
              >
                {nodePresentation === "summary" ? (
                  <>
                    <ExecutionNodeAvatar
                      agent={owner}
                      current={current}
                      kind={node.kind}
                      selected={selected}
                      size="nested"
                      status={status}
                      title={title}
                      toolName={node.name}
                    />
                    <span className="min-h-0 min-w-0 overflow-hidden">
                      <span className="flex min-w-0 items-center gap-1">
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold leading-4 text-(--text-strong)">
                          {summaryHeading}
                        </span>
                        {item?.terminal ? (
                          <span className="shrink-0 rounded-full bg-[color:color-mix(in_srgb,var(--primary)_10%,var(--surface-muted-background))] px-1.5 py-0.5 text-2xs font-medium leading-3 text-(--primary)">
                            {t("execution.workflow_terminal_short")}
                          </span>
                        ) : item?.required ? (
                          <span className="shrink-0 rounded-full bg-(--surface-muted-background) px-1.5 py-0.5 text-2xs font-medium leading-3 text-(--text-soft)">
                            {t("execution.required")}
                          </span>
                        ) : null}
                      </span>
                      {summaryObjective ? (
                        <span className="mt-0.5 line-clamp-2 max-h-[30px] overflow-hidden text-2xs leading-[15px] text-(--text-muted)">
                          {summaryObjective}
                        </span>
                      ) : null}
                    </span>
                  </>
                ) : (
                  <ExecutionNodeAvatar
                    agent={owner}
                    current={current}
                    kind={node.kind}
                    selected={selected}
                    size={node.kind === "subagent" || node.kind === "tool"
                      ? "nested"
                      : "graph"}
                    status={status}
                    title={title}
                    toolName={node.name}
                  />
                )}
              </button></UiTooltip>
              {descendantCount > 0 ? (
                <UiTooltip label={collapsed
                    ? t("execution.expand_node")
                    : t("execution.collapse_node")}><button
                  aria-label={collapsed
                    ? t("execution.expand_node")
                    : t("execution.collapse_node")}
                  aria-pressed={collapsed}
                  className={cn(
                    "absolute z-20 flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full border border-(--surface-control-border) bg-(--surface-panel-background) px-1 text-2xs font-semibold tabular-nums text-(--text-soft) shadow-sm transition hover:text-(--text-strong) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--primary)",
                    traceActive && !traced && "opacity-25",
                  )}
                  data-execution-collapse-node={node.id}
                  data-execution-hidden-node-count={collapsed ? descendantCount : 0}
                  onClick={() => setCollapsedNodeIds((currentValue) => {
                    const next = new Set(currentValue);
                    if (next.has(node.id)) {
                      next.delete(node.id);
                    } else {
                      next.add(node.id);
                    }
                    return next;
                  })}
                  style={{
                    left: x + width / 2 - 5,
                    top: y + height / 2 - 5,
                  }}

                  type="button"
                >
                  {collapsed ? (
                    <ChevronsUpDown className="h-2.5 w-2.5" />
                  ) : (
                    <ChevronsDownUp className="h-2.5 w-2.5" />
                  )}
                  <span>{descendantCount}</span>
                </button></UiTooltip>
              ) : null}
              </Fragment>
            );
          })}
          {selectedLayoutNode && inspectorStyle ? (
            <ExecutionNodeInspector
              attempt={selectedAttempt}
              directory={directory}
              execution={execution}
              item={selectedItem}
              loadNodeDetail={loadNodeDetail}
              node={selectedLayoutNode.node}
              recovery={recovery}
              onClose={() => setSelectedId(null)}
              onOpenWorkspaceFile={onOpenWorkspaceFile}
              style={inspectorStyle}
              taskRun={selectedTaskRun}
            />
          ) : null}
          {selectedLayoutEdge && inspectorStyle ? (
            <ExecutionEdgeInspector
              edge={selectedLayoutEdge.edge}
              execution={execution}
              loadNodeDetail={loadNodeDetail}
              onClose={() => setSelectedEdgeId(null)}
              style={inspectorStyle}
            />
          ) : null}
        </div>
      </div>
      {/* eslint-enable jsx-a11y/no-noninteractive-tabindex */}
        </div>
        {layout.edges.some((edge) => edge.kind === "retry" || edge.kind === "loop_back") ? (
          <div
            aria-label={t("execution.graph_legend")}
            className={cn("flex shrink-0 flex-wrap items-center justify-end gap-x-4 gap-y-1 px-3 py-2", getUiTypographyClassName({ role: "caption", tone: "soft" }))}
            data-execution-edge-legend
            role="group"
          >
            {(["flow", "retry", "loop_back"] as const).map((kind) => (
              <span className="inline-flex items-center gap-1.5" key={kind}>
                <svg aria-hidden="true" height="12" viewBox="0 0 24 12" width="24">
                  <path d={kind === "loop_back" ? "M 3 10 L 3 4 L 21 4 M 18 1 L 21 4 L 18 7" : "M 2 6 L 21 6 M 18 3 L 21 6 L 18 9"}
                    fill="none" stroke={kind === "flow" ? "var(--icon-muted)" : CONTROL_EDGE_COLOR}
                    strokeDasharray={kind === "retry" ? "4 3" : undefined} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.25" />
                </svg>
                {t(kind === "flow" ? "execution.edge_flow" : kind === "retry" ? "execution.edge_retry_short" : "execution.edge_loop_back_short")}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      {!onCloseExpanded && expandedOpen ? (
        <ExecutionWorkGraphExpandedDialog
          currentId={currentId}
          directory={directory}
          execution={execution}
          loadNodeDetail={loadNodeDetail}
          nodePresentation={nodePresentation}
          onClose={() => setExpandedOpen(false)}
          recovery={recovery}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
          taskRuns={taskRuns}
        />
      ) : null}
    </Fragment>
  );
}

function ExecutionWorkGraphExpandedDialog({
  recovery,
  currentId,
  directory,
  execution,
  nodePresentation,
  onClose,
  onOpenWorkspaceFile,
  taskRuns,
  loadNodeDetail,
}: Omit<ExecutionWorkGraphCanvasProps, "onCloseExpanded" | "toolbarLeading" | "toolbarTrailing"> & {
  onClose: () => void;
}) {
  const { t } = useI18n();
  const titleId = `execution-workgraph-expanded-${useId().replace(/:/g, "")}`;
  return (
    <UiDialogPortal>
      <UiDialogBackdrop
        data-execution-workgraph-expanded-dialog
        inset="compact"
        labelledBy={titleId}
        layer="dialogNested"
        onClose={onClose}
      >
        <UiDialogShell
          className="relative"
          size="workbench"
          viewport="workbench"
        >
          <h2 className="sr-only" id={titleId}>
            {t("execution.label")}
          </h2>
          <UiDialogBody className="flex min-h-0 flex-1 overflow-hidden bg-(--surface-canvas-background) p-0">
            <ExecutionWorkGraphCanvas
              currentId={currentId}
              directory={directory}
              execution={execution}
              loadNodeDetail={loadNodeDetail}
              onCloseExpanded={onClose}
              recovery={recovery}
              nodePresentation={nodePresentation}
              onOpenWorkspaceFile={onOpenWorkspaceFile}
              taskRuns={taskRuns}
            />
          </UiDialogBody>
        </UiDialogShell>
      </UiDialogBackdrop>
    </UiDialogPortal>
  );
}
