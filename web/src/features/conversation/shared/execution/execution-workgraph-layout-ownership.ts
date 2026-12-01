/**
 * INPUT: 可见 Graph 节点、显式边与结构化父身份。
 * OUTPUT: 补全后的方向边、ownership 父子表、簇根、自上而下 ownership tree 与子图分组框。
 * POS: WorkGraph 布局的拓扑归属阶段；只按结构事实推断关系，不猜测文本。
 */
import type {
  ExecutionGraphEdgeKind,
  ExecutionGraphEdgeView,
  ExecutionGraphNodeView,
  ExecutionView,
} from "@/types/conversation/execution";

import {
  orderedExecutionItems,
} from "./execution-process-model";

import {
  type ExecutionGraphCluster,
  type ExecutionGraphGroupLayout,
  type ExecutionGraphNodeLayout,
  type ExecutionGraphNodePresentation,
  type ExecutionGraphOwnership,
  type ExecutionOwnershipTree,
  GROUP_PADDING,
  NESTED_LAYER_VERTICAL_GAP,
  NESTED_NODE_HORIZONTAL_GAP,
  NESTED_SUBGRAPH_HORIZONTAL_GAP,
  graphNodeDimensions,
  isExecutionOwnershipEdge,
} from "./execution-workgraph-layout-model";

export function executionGraphEdges(
  execution: ExecutionView,
  nodes: ExecutionGraphNodeView[],
): ExecutionGraphEdgeView[] {
  const projected = execution.graph?.edges ?? [];
  const result = projected.length > 0
    ? [...projected]
    : orderedExecutionItems(execution).flatMap((item) => (
      (item.dependency_ids ?? []).map((dependencyId) => ({
      id: `dependency:${dependencyId}:${item.id}`,
      kind: "dependency" as const,
      source_node_id: dependencyId,
      target_node_id: item.id,
      }))
    ));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const visibleNodeIds = new Set(nodeById.keys());
  const filtered = result.filter((edge) => (
    visibleNodeIds.has(edge.source_node_id)
    && visibleNodeIds.has(edge.target_node_id)
  ));
  const incomingNodeIds = new Set(
    filtered
      .filter((edge) => isExecutionOwnershipEdge(edge.kind))
      .map((edge) => edge.target_node_id),
  );
  for (const node of nodes) {
    if (node.visibility === "primary" || incomingNodeIds.has(node.id)) {
      continue;
    }
    const parentId = resolveVisibleParentNodeId(node, nodes, nodeById);
    if (!parentId || parentId === node.id) {
      continue;
    }
    const kind = nestedEdgeKind(node);
    filtered.push({
      id: `derived:${kind}:${parentId}:${node.id}`,
      kind,
      source_node_id: parentId,
      target_node_id: node.id,
    });
    incomingNodeIds.add(node.id);
  }
  return filtered.sort((left, right) => (
    left.id.localeCompare(right.id)
    || left.kind.localeCompare(right.kind)
    || left.source_node_id.localeCompare(right.source_node_id)
    || left.target_node_id.localeCompare(right.target_node_id)
  ));
}

function resolveVisibleParentNodeId(
  node: ExecutionGraphNodeView,
  nodes: ExecutionGraphNodeView[],
  nodeById: Map<string, ExecutionGraphNodeView>,
): string | null {
  if (node.parent_node_id && nodeById.has(node.parent_node_id)) {
    return node.parent_node_id;
  }
  if (node.agent_round_id) {
    const exactRound = nodes.find((candidate) => (
      candidate.kind === "agent"
      && candidate.id !== node.id
      && candidate.agent_round_id === node.agent_round_id
    ));
    if (exactRound) {
      return exactRound.id;
    }
  }
  const workAgents = nodes.filter((candidate) => (
    candidate.kind === "agent"
    && candidate.id !== node.id
    && candidate.work_item_id === node.work_item_id
    && (!node.agent_id || candidate.agent_id === node.agent_id)
  ));
  return workAgents.length === 1 ? workAgents[0].id : null;
}

function nestedEdgeKind(
  node: ExecutionGraphNodeView,
): ExecutionGraphEdgeKind {
  if (node.kind === "subagent") {
    return "spawn";
  }
  if (node.kind === "tool") {
    return "invoke";
  }
  if (node.kind === "gate") {
    return "guard";
  }
  return "dependency";
}

export function resolveExecutionGraphOwnership(
  nodes: ExecutionGraphNodeView[],
  edges: ExecutionGraphEdgeView[],
): ExecutionGraphOwnership {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const parentById = new Map<string, string>();
  for (const node of nodes) {
    if (
      node.visibility !== "primary"
      && node.parent_node_id
      && node.parent_node_id !== node.id
      && nodeById.has(node.parent_node_id)
    ) {
      parentById.set(node.id, node.parent_node_id);
    }
  }
  for (const edge of edges) {
    const target = nodeById.get(edge.target_node_id);
    if (
      !target
      || target.visibility === "primary"
      || parentById.has(target.id)
      || !isExecutionOwnershipEdge(edge.kind)
      || !nodeById.has(edge.source_node_id)
    ) {
      continue;
    }
    parentById.set(target.id, edge.source_node_id);
  }
  const childrenByOwnerId = new Map<string, ExecutionGraphNodeView[]>();
  for (const node of nodes) {
    const parentId = parentById.get(node.id);
    if (!parentId) {
      continue;
    }
    const children = childrenByOwnerId.get(parentId) ?? [];
    children.push(node);
    childrenByOwnerId.set(parentId, children);
  }
  for (const children of childrenByOwnerId.values()) {
    children.sort(compareExecutionGraphNodeOrder);
  }
  return { childrenByOwnerId, parentByNodeId: parentById };
}

export function resolveClusterRoots(
  nodes: ExecutionGraphNodeView[],
  parentById: Map<string, string>,
): Map<string, string> {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const result = new Map<string, string>();
  const resolveRoot = (nodeId: string, visiting: Set<string>): string => {
    const cached = result.get(nodeId);
    if (cached) {
      return cached;
    }
    const node = nodeById.get(nodeId);
    if (!node || node.visibility === "primary" || visiting.has(nodeId)) {
      result.set(nodeId, nodeId);
      return nodeId;
    }
    const parentId = parentById.get(nodeId);
    if (!parentId || !nodeById.has(parentId)) {
      result.set(nodeId, nodeId);
      return nodeId;
    }
    const rootId = resolveRoot(parentId, new Set(visiting).add(nodeId));
    result.set(nodeId, rootId);
    return rootId;
  };
  for (const node of nodes) {
    resolveRoot(node.id, new Set());
  }
  return result;
}

export function buildExecutionGraphCluster(
  root: ExecutionGraphNodeView,
  members: ExecutionGraphNodeView[],
  parentByNodeId: Map<string, string>,
  nodePresentation: ExecutionGraphNodePresentation,
): ExecutionGraphCluster {
  const memberById = new Map(members.map((node) => [node.id, node]));
  const clusterParentByNodeId = new Map<string, string>();
  const childrenByOwnerId = new Map<string, ExecutionGraphNodeView[]>();
  for (const node of members) {
    if (node.id === root.id) {
      continue;
    }
    const declaredParentId = parentByNodeId.get(node.id);
    const parentId = declaredParentId
      && declaredParentId !== node.id
      && memberById.has(declaredParentId)
      ? declaredParentId
      : root.id;
    clusterParentByNodeId.set(node.id, parentId);
    const children = childrenByOwnerId.get(parentId) ?? [];
    children.push(node);
    childrenByOwnerId.set(parentId, children);
  }
  for (const children of childrenByOwnerId.values()) {
    children.sort(compareExecutionGraphNodeOrder);
  }
  const depthById = resolveOwnershipDepths(
    members,
    root.id,
    clusterParentByNodeId,
  );
  let maxDepth = 0;
  for (const node of members) {
    const depth = node.id === root.id ? 0 : Math.max(1, depthById[node.id] ?? 1);
    maxDepth = Math.max(maxDepth, depth);
  }
  const padded = members.length > 1;
  const padding = padded ? GROUP_PADDING : 0;
  const layerHeights = Array.from({ length: maxDepth + 1 }, () => 0);
  for (const node of members) {
    const depth = node.id === root.id ? 0 : Math.max(1, depthById[node.id] ?? 1);
    layerHeights[depth] = Math.max(
      layerHeights[depth],
      graphNodeDimensions(node, nodePresentation).height,
    );
  }
  const layerCenters: number[] = [];
  let layerTop = padding;
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    layerCenters[depth] = layerTop + layerHeights[depth] / 2;
    layerTop += layerHeights[depth] + NESTED_LAYER_VERTICAL_GAP;
  }
  const tree = buildExecutionOwnershipTree(
    root,
    childrenByOwnerId,
    new Set(),
    nodePresentation,
  );
  const contentWidth = tree.width;
  const contentHeight = layerHeights.reduce((total, value) => total + value, 0)
    + maxDepth * NESTED_LAYER_VERTICAL_GAP;
  const width = contentWidth + padding * 2;
  const height = contentHeight + padding * 2;
  const positions = new Map<string, { x: number; y: number }>();
  placeExecutionOwnershipTree(
    tree,
    padding,
    0,
    layerCenters,
    positions,
  );
  const rootPosition = positions.get(root.id);
  return {
    height,
    nodes: members,
    positions,
    root,
    rootX: rootPosition?.x ?? width / 2,
    rootY: rootPosition?.y ?? height / 2,
    width,
  };
}

function buildExecutionOwnershipTree(
  node: ExecutionGraphNodeView,
  childrenByOwnerId: Map<string, ExecutionGraphNodeView[]>,
  ancestors: Set<string>,
  nodePresentation: ExecutionGraphNodePresentation,
): ExecutionOwnershipTree {
  const nextAncestors = new Set(ancestors).add(node.id);
  const children = (childrenByOwnerId.get(node.id) ?? [])
    .filter((child) => !nextAncestors.has(child.id))
    .map((child) => buildExecutionOwnershipTree(
      child,
      childrenByOwnerId,
      nextAncestors,
      nodePresentation,
    ));
  const childrenWidth = executionOwnershipChildrenWidth(children);
  return {
    children,
    node,
    width: Math.max(
      graphNodeDimensions(node, nodePresentation).width,
      childrenWidth,
    ),
  };
}

function placeExecutionOwnershipTree(
  tree: ExecutionOwnershipTree,
  left: number,
  depth: number,
  layerCenters: number[],
  positions: Map<string, { x: number; y: number }>,
): void {
  positions.set(tree.node.id, {
    x: left + tree.width / 2,
    y: layerCenters[depth] ?? layerCenters[layerCenters.length - 1],
  });
  const childrenWidth = executionOwnershipChildrenWidth(tree.children);
  let childLeft = left + (tree.width - childrenWidth) / 2;
  for (let index = 0; index < tree.children.length; index += 1) {
    const child = tree.children[index];
    placeExecutionOwnershipTree(
      child,
      childLeft,
      depth + 1,
      layerCenters,
      positions,
    );
    childLeft += child.width;
    if (index < tree.children.length - 1) {
      childLeft += executionOwnershipSubtreeGap(
        child,
        tree.children[index + 1],
      );
    }
  }
}

function executionOwnershipChildrenWidth(
  children: ExecutionOwnershipTree[],
): number {
  return children.reduce((total, child, index) => (
    total
      + child.width
      + (index === 0
        ? 0
        : executionOwnershipSubtreeGap(children[index - 1], child))
  ), 0);
}

function executionOwnershipSubtreeGap(
  left: ExecutionOwnershipTree,
  right: ExecutionOwnershipTree,
): number {
  return left.children.length > 0
    || right.children.length > 0
    || left.node.kind === "subagent"
    || right.node.kind === "subagent"
    ? NESTED_SUBGRAPH_HORIZONTAL_GAP
    : NESTED_NODE_HORIZONTAL_GAP;
}

export function buildExecutionGraphGroups(
  nodes: ExecutionGraphNodeView[],
  layoutNodeById: Map<string, ExecutionGraphNodeLayout>,
  childrenByOwnerId: Map<string, ExecutionGraphNodeView[]>,
): ExecutionGraphGroupLayout[] {
  const result: ExecutionGraphGroupLayout[] = [];
  for (const owner of nodes) {
    if (!canFrameExecutionSubgraph(owner)) {
      continue;
    }
    const scope = collectExecutionSubgraphNodes(
      owner,
      childrenByOwnerId,
      new Set(),
    )
      .map((node) => layoutNodeById.get(node.id))
      .filter((child): child is ExecutionGraphNodeLayout => child !== undefined);
    if (scope.length <= 1) {
      continue;
    }
    const left = Math.min(...scope.map((child) => child.x - child.width / 2));
    const right = Math.max(...scope.map((child) => child.x + child.width / 2));
    const top = Math.min(...scope.map((child) => child.y - child.height / 2));
    const bottom = Math.max(...scope.map((child) => child.y + child.height / 2));
    result.push({
      height: bottom - top + GROUP_PADDING * 2,
      id: owner.id,
      nodeIds: scope.map((child) => child.node.id),
      width: right - left + GROUP_PADDING * 2,
      x: left - GROUP_PADDING,
      y: top - GROUP_PADDING,
    });
  }
  return result;
}

function collectExecutionSubgraphNodes(
  owner: ExecutionGraphNodeView,
  childrenByOwnerId: Map<string, ExecutionGraphNodeView[]>,
  ancestors: Set<string>,
): ExecutionGraphNodeView[] {
  if (ancestors.has(owner.id)) {
    return [];
  }
  const nextAncestors = new Set(ancestors).add(owner.id);
  return [
    owner,
    ...(childrenByOwnerId.get(owner.id) ?? []).flatMap((child) => (
      collectExecutionSubgraphNodes(child, childrenByOwnerId, nextAncestors)
    )),
  ];
}

function canFrameExecutionSubgraph(node: ExecutionGraphNodeView): boolean {
  return node.visibility === "primary"
    && (node.kind === "agent" || node.kind === "gate");
}

function resolveOwnershipDepths(
  nodes: ExecutionGraphNodeView[],
  rootId: string,
  parentByNodeId: Map<string, string>,
): Record<string, number> {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const result: Record<string, number> = { [rootId]: 0 };
  const resolveDepth = (nodeId: string, visiting: Set<string>): number => {
    if (result[nodeId] !== undefined) {
      return result[nodeId];
    }
    if (visiting.has(nodeId)) {
      result[nodeId] = 1;
      return 1;
    }
    const parentId = parentByNodeId.get(nodeId);
    const depth = parentId && nodeIds.has(parentId)
      ? resolveDepth(parentId, new Set(visiting).add(nodeId)) + 1
      : 1;
    result[nodeId] = depth;
    return depth;
  };
  for (const node of nodes) {
    resolveDepth(node.id, new Set());
  }
  return result;
}

function compareExecutionGraphNodeOrder(
  left: ExecutionGraphNodeView,
  right: ExecutionGraphNodeView,
): number {
  return left.position - right.position || left.id.localeCompare(right.id);
}

export function collapseClusterEdges(
  edges: ExecutionGraphEdgeView[],
  rootByNodeId: Map<string, string>,
): ExecutionGraphEdgeView[] {
  const result: ExecutionGraphEdgeView[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    const sourceId = rootByNodeId.get(edge.source_node_id) ?? edge.source_node_id;
    const targetId = rootByNodeId.get(edge.target_node_id) ?? edge.target_node_id;
    if (sourceId === targetId) {
      continue;
    }
    const key = `${edge.kind}:${sourceId}:${targetId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push({
      ...edge,
      id: `cluster:${key}`,
      source_node_id: sourceId,
      target_node_id: targetId,
    });
  }
  return result;
}
