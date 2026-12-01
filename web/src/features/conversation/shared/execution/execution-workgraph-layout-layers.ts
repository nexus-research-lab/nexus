/**
 * INPUT: 主责任簇、前向/控制边与画布可用宽度。
 * OUTPUT: 主图层级、稳定交叉最小化后的层内顺序与主层水平间距。
 * POS: WorkGraph 布局的主层排序阶段；交叉数相同时保留原顺序。
 */
import type {
  ExecutionGraphEdgeView,
  ExecutionGraphNodeView,
} from "@/types/conversation/execution";

import {
  type ExecutionGraphCluster,
  HORIZONTAL_PADDING,
  MIN_MAIN_LAYER_HORIZONTAL_GAP,
  PREFERRED_MAIN_LAYER_HORIZONTAL_GAP,
  isExecutionControlEdge,
} from "./execution-workgraph-layout-model";

export function resolveGraphNodeDepths(
  nodes: ExecutionGraphNodeView[],
  edges: ExecutionGraphEdgeView[],
): Record<string, number> {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const upstreamByNodeId = new Map<string, string[]>();
  const downstreamByNodeId = new Map<string, string[]>();
  const validEdges = edges.filter((edge) => (
    nodeIds.has(edge.source_node_id) && nodeIds.has(edge.target_node_id)
  ));
  const addDepthEdge = (edge: ExecutionGraphEdgeView): void => {
    const upstream = upstreamByNodeId.get(edge.target_node_id) ?? [];
    upstream.push(edge.source_node_id);
    upstreamByNodeId.set(edge.target_node_id, upstream);
    const downstream = downstreamByNodeId.get(edge.source_node_id) ?? [];
    downstream.push(edge.target_node_id);
    downstreamByNodeId.set(edge.source_node_id, downstream);
  };
  // Structural edges are the stable skeleton. Build them first so deciding
  // whether a retry/loop-back advances to a new immutable Attempt or closes a
  // cycle never depends on the JSON edge order.
  for (const edge of validEdges) {
    if (!isExecutionControlEdge(edge.kind)) {
      addDepthEdge(edge);
    }
  }
  for (const edge of validEdges) {
    if (!isExecutionControlEdge(edge.kind)) {
      continue;
    }
    if (executionGraphPathExists(
      downstreamByNodeId,
      edge.target_node_id,
      edge.source_node_id,
    )) {
      continue;
    }
    addDepthEdge(edge);
  }
  const result: Record<string, number> = {};
  const resolveDepth = (nodeId: string, visiting: Set<string>): number => {
    if (result[nodeId] !== undefined) {
      return result[nodeId];
    }
    if (visiting.has(nodeId)) {
      return 0;
    }
    const nextVisiting = new Set(visiting).add(nodeId);
    let depth = 0;
    for (const upstreamId of upstreamByNodeId.get(nodeId) ?? []) {
      depth = Math.max(depth, resolveDepth(upstreamId, nextVisiting) + 1);
    }
    result[nodeId] = depth;
    return depth;
  };
  for (const node of nodes) {
    resolveDepth(node.id, new Set());
  }
  return result;
}

export function minimizeExecutionGraphLayerCrossings(
  layers: Map<number, ExecutionGraphCluster[]>,
  edges: ExecutionGraphEdgeView[],
): void {
  const structuralEdges = edges.filter((edge) => !isExecutionControlEdge(edge.kind));
  const depths = [...layers.keys()].sort((left, right) => left - right);
  if (depths.length < 2 || structuralEdges.length < 2) {
    return;
  }
  for (let pass = 0; pass < 2; pass += 1) {
    for (let index = 1; index < depths.length; index += 1) {
      minimizeExecutionGraphLayerAgainstReference(
        layers.get(depths[index]) ?? [],
        layers.get(depths[index - 1]) ?? [],
        structuralEdges,
      );
    }
    for (let index = depths.length - 2; index >= 0; index -= 1) {
      minimizeExecutionGraphLayerAgainstReference(
        layers.get(depths[index]) ?? [],
        layers.get(depths[index + 1]) ?? [],
        structuralEdges,
      );
    }
  }
}

function minimizeExecutionGraphLayerAgainstReference(
  layer: ExecutionGraphCluster[],
  reference: ExecutionGraphCluster[],
  edges: ExecutionGraphEdgeView[],
): void {
  if (layer.length < 2 || reference.length < 2) {
    return;
  }
  const layerIds = new Set(layer.map((cluster) => cluster.root.id));
  const referenceIndexById = new Map(
    reference.map((cluster, index) => [cluster.root.id, index]),
  );
  const currentIndexById = new Map(
    layer.map((cluster, index) => [cluster.root.id, index]),
  );
  const relevantEdges = edges.filter((edge) => (
    layerIds.has(edge.source_node_id) && referenceIndexById.has(edge.target_node_id)
  ) || (
    layerIds.has(edge.target_node_id) && referenceIndexById.has(edge.source_node_id)
  ));
  if (relevantEdges.length < 2) {
    return;
  }
  const candidate = [...layer].sort((left, right) => {
    const leftScore = executionGraphLayerBarycenter(
      left.root.id,
      relevantEdges,
      referenceIndexById,
      currentIndexById.get(left.root.id) ?? 0,
    );
    const rightScore = executionGraphLayerBarycenter(
      right.root.id,
      relevantEdges,
      referenceIndexById,
      currentIndexById.get(right.root.id) ?? 0,
    );
    return leftScore - rightScore
      || (currentIndexById.get(left.root.id) ?? 0)
        - (currentIndexById.get(right.root.id) ?? 0);
  });
  if (
    executionGraphLayerCrossingCount(candidate, reference, relevantEdges)
    >= executionGraphLayerCrossingCount(layer, reference, relevantEdges)
  ) {
    return;
  }
  layer.splice(0, layer.length, ...candidate);
}

function executionGraphLayerBarycenter(
  nodeId: string,
  edges: ExecutionGraphEdgeView[],
  referenceIndexById: Map<string, number>,
  fallback: number,
): number {
  const positions: number[] = [];
  for (const edge of edges) {
    const neighborId = edge.source_node_id === nodeId
      ? edge.target_node_id
      : edge.target_node_id === nodeId
      ? edge.source_node_id
      : null;
    const position = neighborId ? referenceIndexById.get(neighborId) : undefined;
    if (position !== undefined) {
      positions.push(position);
    }
  }
  return positions.length > 0
    ? positions.reduce((total, value) => total + value, 0) / positions.length
    : fallback;
}

function executionGraphLayerCrossingCount(
  layer: ExecutionGraphCluster[],
  reference: ExecutionGraphCluster[],
  edges: ExecutionGraphEdgeView[],
): number {
  const layerIndexById = new Map(
    layer.map((cluster, index) => [cluster.root.id, index]),
  );
  const referenceIndexById = new Map(
    reference.map((cluster, index) => [cluster.root.id, index]),
  );
  const positions = edges.flatMap((edge) => {
    const sourceLayer = layerIndexById.get(edge.source_node_id);
    const sourceReference = referenceIndexById.get(edge.source_node_id);
    const targetLayer = layerIndexById.get(edge.target_node_id);
    const targetReference = referenceIndexById.get(edge.target_node_id);
    if (sourceLayer !== undefined && targetReference !== undefined) {
      return [{ layer: sourceLayer, reference: targetReference }];
    }
    if (targetLayer !== undefined && sourceReference !== undefined) {
      return [{ layer: targetLayer, reference: sourceReference }];
    }
    return [];
  });
  let result = 0;
  for (let left = 0; left < positions.length; left += 1) {
    for (let right = left + 1; right < positions.length; right += 1) {
      const layerDelta = positions[left].layer - positions[right].layer;
      const referenceDelta = positions[left].reference - positions[right].reference;
      if (layerDelta * referenceDelta < 0) {
        result += 1;
      }
    }
  }
  return result;
}

function executionGraphPathExists(
  downstreamByNodeId: Map<string, string[]>,
  sourceNodeId: string,
  targetNodeId: string,
): boolean {
  const pending = [sourceNodeId];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || visited.has(current)) {
      continue;
    }
    if (current === targetNodeId) {
      return true;
    }
    visited.add(current);
    pending.push(...(downstreamByNodeId.get(current) ?? []));
  }
  return false;
}

export function resolveMainLayerHorizontalGap(
  clusters: ExecutionGraphCluster[],
  availableWidth: number | null,
): number {
  const gapCount = Math.max(0, clusters.length - 1);
  if (gapCount === 0 || availableWidth === null) {
    return PREFERRED_MAIN_LAYER_HORIZONTAL_GAP;
  }
  const fittingStep = (
    availableWidth
    - HORIZONTAL_PADDING * 2
    - clusters.reduce((total, cluster) => total + cluster.width, 0)
  ) / gapCount;
  return Math.max(
    MIN_MAIN_LAYER_HORIZONTAL_GAP,
    Math.min(PREFERRED_MAIN_LAYER_HORIZONTAL_GAP, fittingStep),
  );
}
