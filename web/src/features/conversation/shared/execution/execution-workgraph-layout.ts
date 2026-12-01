/**
 * INPUT: 权威 Execution Graph 节点/边、当前画布可用宽度、节点展示密度与纯 UI 隐藏节点集合。
 * OUTPUT: 主责任图自上而下展开；节点图标与摘要卡片共享矩形避让和固定端口；稳定交叉最小化只在确实减少交叉时调整主层顺序；子图内部普通边按层间走廊分配轨道，跨子图边改从边框代理端口连接、把所有子图安全外扩区作为硬障碍并保留按需展示的精确节点短引线；所有箭头按最终接近方向对准目标边并保留可见间距；同层相邻重试使用短侧连线，跨节点重试走层间走廊；回连在最近层间走廊接入分组侧轨并进入目标侧口，避免与前向箭头相向重叠。
 * POS: 后端 Agent/Subagent/Tool/Gate Graph View 到交互画布之间的树形几何投影入口；只编排 ownership → 主层 → 子图端口 → 普通/控制边路由各阶段（见同前缀 `-model/-geometry/-ownership/-layers/-ports/-router/-process-routes/-control-routes`），每个画布可复用单份拓扑几何，运行事实始终绑定最新快照。
 */
import type {
  ExecutionGraphNodeView,
  ExecutionView,
} from "@/types/conversation/execution";

import {
  orderedExecutionGraphNodes,
  orderedExecutionItems,
} from "./execution-process-model";

import { buildControlEdgePath } from "./execution-workgraph-layout-control-routes";
import { executionGraphPathMidpoint } from "./execution-workgraph-layout-geometry";
import {
  minimizeExecutionGraphLayerCrossings,
  resolveGraphNodeDepths,
  resolveMainLayerHorizontalGap,
} from "./execution-workgraph-layout-layers";
import {
  EDGE_TARGET_CLEARANCE,
  type ExecutionGraphCluster,
  type ExecutionGraphEdgeLayout,
  type ExecutionGraphLayout,
  type ExecutionGraphNodePresentation,
  HORIZONTAL_PADDING,
  MAIN_VERTICAL_GAP,
  MIN_CANVAS_HEIGHT,
  MIN_CANVAS_WIDTH,
  VERTICAL_PADDING,
  graphNodeDimensions,
  isExecutionControlEdge,
  normalizeAvailableWidth,
} from "./execution-workgraph-layout-model";
import {
  buildExecutionGraphCluster,
  buildExecutionGraphGroups,
  collapseClusterEdges,
  executionGraphEdges,
  resolveClusterRoots,
  resolveExecutionGraphOwnership,
} from "./execution-workgraph-layout-ownership";
import {
  buildExecutionGraphBoundaryPortTail,
  buildExecutionGraphBoundaryPorts,
  executionGraphBoundaryPortSides,
} from "./execution-workgraph-layout-ports";
import { buildProcessEdgeRoutes } from "./execution-workgraph-layout-process-routes";
import {
  buildObstacleAvoidingGraphEdgePath,
  executionGraphNodeSideAnchor,
} from "./execution-workgraph-layout-router";

// Geometry depends on topology and fixed node dimensions, never run status or
// inspector text. Keep one entry per canvas; rebind all facts on a cache hit.
export function createExecutionGraphLayoutCache() {
  let previousKey: string | null = null;
  let geometry: ExecutionGraphLayout | null = null;
  return (
    execution: ExecutionView,
    availableWidth?: number,
    hiddenNodeIds: ReadonlySet<string> = new Set(),
    nodePresentation: ExecutionGraphNodePresentation = "icon",
  ): ExecutionGraphLayout => {
    const nodes = orderedExecutionGraphNodes(execution).filter(
      (node) => !hiddenNodeIds.has(node.id),
    );
    const edges = executionGraphEdges(execution, nodes);
    const key = JSON.stringify([
      execution.id,
      normalizeAvailableWidth(availableWidth),
      nodePresentation,
      nodes.map((node) => [
        node.id, node.kind, node.visibility, node.position,
        node.parent_node_id, node.work_item_id, node.agent_id, node.agent_round_id,
      ]),
      edges.map((edge) => [edge.id, edge.kind, edge.source_node_id, edge.target_node_id]),
    ]);
    if (key !== previousKey || geometry === null) {
      geometry = buildExecutionGraphLayout(execution, availableWidth, hiddenNodeIds, nodePresentation);
      previousKey = key;
      return geometry;
    }
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const edgeById = new Map(edges.map((edge) => [edge.id, edge]));
    const itemById = new Map(orderedExecutionItems(execution).map((item) => [item.id, item]));
    return {
      ...geometry,
      nodes: geometry.nodes.map((layout) => {
        const node = nodeById.get(layout.node.id)!;
        return { ...layout, node, item: itemById.get(node.work_item_id) ?? null };
      }),
      edges: geometry.edges.map((layout) => ({ ...layout, edge: edgeById.get(layout.id)! })),
    };
  };
}

export function buildExecutionGraphLayout(
  execution: ExecutionView,
  availableWidth?: number,
  hiddenNodeIds: ReadonlySet<string> = new Set(),
  nodePresentation: ExecutionGraphNodePresentation = "icon",
): ExecutionGraphLayout {
  const constrainedWidth = normalizeAvailableWidth(availableWidth);
  const graphNodes = orderedExecutionGraphNodes(execution).filter(
    (node) => !hiddenNodeIds.has(node.id),
  );
  if (graphNodes.length === 0) {
    return {
      edges: [],
      groups: [],
      height: MIN_CANVAS_HEIGHT,
      junctions: [],
      nodes: [],
      ports: [],
      width: constrainedWidth === null
        ? MIN_CANVAS_WIDTH
        : Math.min(MIN_CANVAS_WIDTH, constrainedWidth),
    };
  }

  const graphEdges = executionGraphEdges(execution, graphNodes);
  const ownership = resolveExecutionGraphOwnership(graphNodes, graphEdges);
  const rootByNodeId = resolveClusterRoots(
    graphNodes,
    ownership.parentByNodeId,
  );
  const nodesByRoot = new Map<string, ExecutionGraphNodeView[]>();
  for (const node of graphNodes) {
    const rootId = rootByNodeId.get(node.id) ?? node.id;
    const members = nodesByRoot.get(rootId) ?? [];
    members.push(node);
    nodesByRoot.set(rootId, members);
  }
  const graphNodeById = new Map(graphNodes.map((node) => [node.id, node]));
  const clusters = Array.from(nodesByRoot, ([rootId, members]) => (
    buildExecutionGraphCluster(
      graphNodeById.get(rootId) ?? members[0],
      members,
      ownership.parentByNodeId,
      nodePresentation,
    )
  ));
  const clusterEdges = collapseClusterEdges(graphEdges, rootByNodeId);
  const depthById = resolveGraphNodeDepths(
    clusters.map((cluster) => cluster.root),
    clusterEdges,
  );
  const layers = new Map<number, ExecutionGraphCluster[]>();
  let maxDepth = 0;
  for (const cluster of clusters) {
    const depth = depthById[cluster.root.id] ?? 0;
    maxDepth = Math.max(maxDepth, depth);
    const layer = layers.get(depth) ?? [];
    layer.push(cluster);
    layers.set(depth, layer);
  }
  for (const layer of layers.values()) {
    layer.sort((left, right) => (
      left.root.position - right.root.position
      || left.root.id.localeCompare(right.root.id)
    ));
  }
  minimizeExecutionGraphLayerCrossings(layers, clusterEdges);

  const layerHorizontalGaps = Array.from(
    { length: maxDepth + 1 },
    (_, depth) => resolveMainLayerHorizontalGap(
      layers.get(depth) ?? [],
      constrainedWidth,
    ),
  );
  const layerWidths = Array.from({ length: maxDepth + 1 }, (_, depth) => {
    const layer = layers.get(depth) ?? [];
    return layer.reduce((total, cluster, index) => (
      total + cluster.width + (index === 0 ? 0 : layerHorizontalGaps[depth])
    ), 0);
  });
  const layerRootYs = Array.from({ length: maxDepth + 1 }, (_, depth) => (
    Math.max(0, ...(layers.get(depth) ?? []).map((cluster) => cluster.rootY))
  ));
  const layerHeights = Array.from({ length: maxDepth + 1 }, (_, depth) => {
    const layer = layers.get(depth) ?? [];
    const belowRoot = Math.max(
      0,
      ...layer.map((cluster) => cluster.height - cluster.rootY),
    );
    return layerRootYs[depth] + belowRoot;
  });
  const contentHeight = layerHeights.reduce((total, value) => total + value, 0)
    + maxDepth * MAIN_VERTICAL_GAP;
  const maxRootX = Math.max(...clusters.map((cluster) => cluster.rootX));
  const maxRightOfRoot = Math.max(
    ...clusters.map((cluster) => cluster.width - cluster.rootX),
  );
  const alignedWidth = maxRootX + maxRightOfRoot;
  const stackedWidth = Math.max(...layerWidths);
  const naturalWidth = HORIZONTAL_PADDING * 2
    + Math.max(alignedWidth, stackedWidth);
  const naturalHeight = VERTICAL_PADDING * 2 + contentHeight;
  const minimumWidth = constrainedWidth === null
    ? MIN_CANVAS_WIDTH
    : Math.min(MIN_CANVAS_WIDTH, constrainedWidth);
  const width = Math.max(minimumWidth, naturalWidth);
  const height = Math.max(MIN_CANVAS_HEIGHT, naturalHeight);
  const verticalOffset = (height - contentHeight) / 2;
  const alignedRootX = (width - alignedWidth) / 2 + maxRootX;
  const itemById = new Map(
    orderedExecutionItems(execution).map((item) => [item.id, item]),
  );
  const absolutePositionById = new Map<string, { x: number; y: number }>();
  let layerTop = verticalOffset;

  for (let depth = 0; depth <= maxDepth; depth += 1) {
    const layer = layers.get(depth) ?? [];
    const layerHeight = layerHeights[depth];
    let clusterLeft = layer.length === 1
      ? alignedRootX - layer[0].rootX
      : (width - layerWidths[depth]) / 2;
    for (const cluster of layer) {
      const clusterTop = layerTop + layerRootYs[depth] - cluster.rootY;
      for (const node of cluster.nodes) {
        const relative = cluster.positions.get(node.id);
        if (relative) {
          absolutePositionById.set(node.id, {
            x: clusterLeft + relative.x,
            y: clusterTop + relative.y,
          });
        }
      }
      clusterLeft += cluster.width + layerHorizontalGaps[depth];
    }
    layerTop += layerHeight + MAIN_VERTICAL_GAP;
  }

  const nodes = graphNodes.map((node) => {
    const point = absolutePositionById.get(node.id) ?? {
      x: width / 2,
      y: height / 2,
    };
    const dimensions = graphNodeDimensions(node, nodePresentation);
    return {
      height: dimensions.height,
      item: itemById.get(node.work_item_id) ?? null,
      node,
      size: dimensions.size,
      width: dimensions.width,
      x: point.x,
      y: point.y,
    };
  });
  const layoutNodeById = new Map(nodes.map((node) => [node.node.id, node]));
  const groups = buildExecutionGraphGroups(
    graphNodes,
    layoutNodeById,
    ownership.childrenByOwnerId,
  );
  const boundaryPorts = buildExecutionGraphBoundaryPorts(
    graphEdges,
    layoutNodeById,
    rootByNodeId,
    groups,
  );
  const processRoutes = buildProcessEdgeRoutes(
    graphEdges,
    layoutNodeById,
    rootByNodeId,
    boundaryPorts,
    groups,
  );
  const edgePathById = processRoutes.pathById;
  for (const edge of graphEdges) {
    if (!isExecutionControlEdge(edge.kind)) {
      continue;
    }
    const source = layoutNodeById.get(edge.source_node_id);
    const target = layoutNodeById.get(edge.target_node_id);
    if (!source || !target) {
      continue;
    }
    const sharedGroup = groups.find((group) => (
      group.nodeIds.includes(source.node.id)
        && group.nodeIds.includes(target.node.id)
    )) ?? null;
    const sourceRoot = rootByNodeId.get(source.node.id) ?? source.node.id;
    const targetRoot = rootByNodeId.get(target.node.id) ?? target.node.id;
    let path: string;
    if (sourceRoot !== targetRoot) {
      const sourcePort = boundaryPorts.sourcePortByEdgeId.get(edge.id) ?? null;
      const targetPort = boundaryPorts.targetPortByEdgeId.get(edge.id) ?? null;
      const sides = executionGraphBoundaryPortSides(source, target, edge.kind);
      const sourcePoint = sourcePort
        ?? executionGraphNodeSideAnchor(source, sides.source);
      const targetPoint = targetPort
        ?? executionGraphNodeSideAnchor(
          target,
          sides.target,
          EDGE_TARGET_CLEARANCE,
        );
      if (sourcePort) {
        processRoutes.sourceTailPathById.set(
          edge.id,
          buildExecutionGraphBoundaryPortTail(source, sourcePort),
        );
      }
      if (targetPort) {
        processRoutes.targetTailPathById.set(
          edge.id,
          buildExecutionGraphBoundaryPortTail(target, targetPort),
        );
      }
      path = buildObstacleAvoidingGraphEdgePath(
        sourcePoint,
        targetPoint,
        sourcePort,
        targetPort,
        groups,
        sides,
      );
    } else {
      path = buildControlEdgePath(source, target, {
        group: sharedGroup,
        nodes: nodes.filter((node) => rootByNodeId.get(node.node.id) === sourceRoot),
      });
    }
    edgePathById.set(edge.id, path);
  }

  const edges: ExecutionGraphEdgeLayout[] = [];
  for (const edge of graphEdges) {
    const source = layoutNodeById.get(edge.source_node_id);
    const target = layoutNodeById.get(edge.target_node_id);
    const path = edgePathById.get(edge.id);
    if (!source || !target || !path) {
      continue;
    }
    const isControlEdge = isExecutionControlEdge(edge.kind);
    const hasReverseProcessEdge = isControlEdge && graphEdges.some((candidate) => (
      !isExecutionControlEdge(candidate.kind)
      && candidate.source_node_id === edge.target_node_id
      && candidate.target_node_id === edge.source_node_id
    ));
    const hasReverseControlEdge = !isControlEdge && graphEdges.some((candidate) => (
      isExecutionControlEdge(candidate.kind)
      && candidate.source_node_id === edge.target_node_id
      && candidate.target_node_id === edge.source_node_id
    ));
    const midpoint = executionGraphPathMidpoint(path);
    edges.push({
      edge,
      id: edge.id,
      kind: edge.kind,
      paired: hasReverseProcessEdge || hasReverseControlEdge,
      path,
      sourceTailPath: processRoutes.sourceTailPathById.get(edge.id) ?? null,
      sourceId: edge.source_node_id,
      targetTailPath: processRoutes.targetTailPathById.get(edge.id) ?? null,
      targetId: edge.target_node_id,
      x: midpoint.x,
      y: midpoint.y,
    });
  }

  return {
    edges,
    groups,
    height,
    junctions: processRoutes.junctions,
    nodes,
    ports: boundaryPorts.ports,
    width,
  };
}
