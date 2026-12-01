/**
 * INPUT: 无；只声明 WorkGraph 布局常量。
 * OUTPUT: 节点/边/子图/端口布局契约、尺寸常量、节点尺寸与边类别谓词。
 * POS: execution-workgraph-layout 各阶段共用的底层模型；不依赖任何布局阶段。
 */
import type {
  ExecutionGraphEdgeKind,
  ExecutionGraphEdgeView,
  ExecutionGraphNodeView,
  ExecutionWorkItemView,
} from "@/types/conversation/execution";

const AGENT_NODE_SIZE = 48;

const NESTED_NODE_SIZE = 38;

const SUMMARY_NODE_WIDTH = 200;

const SUMMARY_NODE_HEIGHT = 64;

export const MAIN_VERTICAL_GAP = 72;

export const PREFERRED_MAIN_LAYER_HORIZONTAL_GAP = 36;

export const MIN_MAIN_LAYER_HORIZONTAL_GAP = 24;

export const NESTED_NODE_HORIZONTAL_GAP = 28;

export const NESTED_SUBGRAPH_HORIZONTAL_GAP = 40;

export const NESTED_LAYER_VERTICAL_GAP = 46;

export const PROCESS_EDGE_LANE_GAP = 7;

export const PROCESS_EDGE_CORRIDOR_PADDING = 10;

export const BOUNDARY_PORT_SAFE_INSET = 22;

export const BOUNDARY_PORT_MIN_GAP = 14;

export const BOUNDARY_PORT_TAIL_GUTTER = 10;

export const PROCESS_EDGE_GROUP_CLEARANCE = 10;

export const EDGE_TARGET_CLEARANCE = 6;

export const PROCESS_EDGE_BEND_COST = 18;

export const CONTROL_EDGE_GUTTER = 18;

export const CONTROL_EDGE_KIND_LANE_GAP = 8;

export const CONTROL_EDGE_ROUTE_LANE_COUNT = 8;

export const CONTROL_EDGE_NODE_CLEARANCE = 4;

export const CONTROL_EDGE_FRAME_SAFE_GAP = 16;

export const GROUP_PADDING = 40;

export const HORIZONTAL_PADDING = 24;

export const VERTICAL_PADDING = 24;

export const MIN_CANVAS_WIDTH = 340;

export const MIN_CANVAS_HEIGHT = 136;

export interface ExecutionGraphNodeLayout {
  height: number;
  item: ExecutionWorkItemView | null;
  node: ExecutionGraphNodeView;
  size: number;
  width: number;
  x: number;
  y: number;
}

export type ExecutionGraphNodePresentation = "icon" | "summary";

export interface ExecutionGraphEdgeLayout {
  edge: ExecutionGraphEdgeView;
  id: string;
  kind: ExecutionGraphEdgeKind;
  paired: boolean;
  path: string;
  sourceTailPath: string | null;
  sourceId: string;
  targetTailPath: string | null;
  targetId: string;
  x: number;
  y: number;
}

export interface ExecutionGraphJunctionLayout {
  edgeIds: string[];
  id: string;
  kind: "fan-in" | "fan-out";
  x: number;
  y: number;
}

export interface ExecutionGraphBoundaryPortLayout {
  edgeIds: string[];
  groupId: string;
  id: string;
  role: "source" | "target";
  side: "bottom" | "left" | "right" | "top";
  x: number;
  y: number;
}

export interface ExecutionGraphBoundaryPortProjection {
  ports: ExecutionGraphBoundaryPortLayout[];
  sourcePortByEdgeId: Map<string, ExecutionGraphBoundaryPortLayout>;
  targetPortByEdgeId: Map<string, ExecutionGraphBoundaryPortLayout>;
}

export interface ExecutionGraphBoundaryPortRequest {
  desiredAxis: number;
  edgeId: string;
  group: ExecutionGraphGroupLayout;
  key: string;
  role: "source" | "target";
  side: "bottom" | "left" | "right" | "top";
}

export interface ExecutionGraphBoundaryPortBundle {
  desiredAxis: number;
  edgeIds: string[];
  group: ExecutionGraphGroupLayout;
  key: string;
  role: "source" | "target";
  side: "bottom" | "left" | "right" | "top";
}

export interface ExecutionGraphPathSegment {
  axis: "horizontal" | "vertical";
  fixed: number;
  start: number;
  end: number;
}

export interface ExecutionGraphRoutePoint {
  x: number;
  y: number;
}

export type ExecutionGraphBoundarySide = "bottom" | "left" | "right" | "top";

export interface ExecutionGraphRouteObstacle {
  bottom: number;
  id: string;
  left: number;
  right: number;
  top: number;
}

export interface ExecutionGraphRouteState {
  cost: number;
  direction: "horizontal" | "start" | "vertical";
  key: string;
  pointIndex: number;
}

export interface ExecutionControlRouteContext {
  group: ExecutionGraphGroupLayout | null;
  nodes: ExecutionGraphNodeLayout[];
}

export interface ExecutionControlRouteCandidate {
  lane: number;
  path: string;
  segments: ExecutionGraphPathSegment[];
  side: -1 | 1;
}

export interface ExecutionGraphGroupLayout {
  height: number;
  id: string;
  nodeIds: string[];
  width: number;
  x: number;
  y: number;
}

export interface ExecutionGraphLayout {
  edges: ExecutionGraphEdgeLayout[];
  groups: ExecutionGraphGroupLayout[];
  height: number;
  junctions: ExecutionGraphJunctionLayout[];
  nodes: ExecutionGraphNodeLayout[];
  ports: ExecutionGraphBoundaryPortLayout[];
  width: number;
}

export interface ExecutionProcessRouteRequest {
  corridorKey: string;
  edge: ExecutionGraphEdgeView;
  routeClass: string;
  source: ExecutionGraphNodeLayout;
  sourceX: number;
  sourceY: number;
  target: ExecutionGraphNodeLayout;
  targetX: number;
  targetY: number;
}

export interface ExecutionProcessRouteBundle {
  id: string;
  junctionKind: "fan-in" | "fan-out" | null;
  requests: ExecutionProcessRouteRequest[];
  sortX: number;
}

export interface ExecutionGraphCluster {
  height: number;
  nodes: ExecutionGraphNodeView[];
  positions: Map<string, { x: number; y: number }>;
  root: ExecutionGraphNodeView;
  rootX: number;
  rootY: number;
  width: number;
}

export interface ExecutionGraphOwnership {
  childrenByOwnerId: Map<string, ExecutionGraphNodeView[]>;
  parentByNodeId: Map<string, string>;
}

export interface ExecutionOwnershipTree {
  children: ExecutionOwnershipTree[];
  node: ExecutionGraphNodeView;
  width: number;
}

export function normalizeAvailableWidth(width: number | undefined): number | null {
  if (width === undefined || !Number.isFinite(width) || width <= 0) {
    return null;
  }
  return Math.floor(width);
}

export function graphNodeDimensions(
  node: ExecutionGraphNodeView,
  presentation: ExecutionGraphNodePresentation,
): { height: number; size: number; width: number } {
  const size = node.kind === "subagent" || node.kind === "tool"
    ? NESTED_NODE_SIZE
    : AGENT_NODE_SIZE;
  return presentation === "summary"
    ? { height: SUMMARY_NODE_HEIGHT, size, width: SUMMARY_NODE_WIDTH }
    : { height: size, size, width: size };
}

export function executionProcessRouteClass(kind: ExecutionGraphEdgeKind): string {
  if (isExecutionControlEdge(kind)) {
    return "control";
  }
  if (kind === "invoke" || kind === "spawn" || kind === "guard") {
    return "ownership";
  }
  if (kind === "review") {
    return "review";
  }
  return "workflow";
}

export function isExecutionControlEdge(kind: ExecutionGraphEdgeKind): boolean {
  return kind === "loop_back" || kind === "retry";
}

export function isExecutionOwnershipEdge(kind: ExecutionGraphEdgeKind): boolean {
  return kind === "invoke" || kind === "spawn" || kind === "guard";
}
