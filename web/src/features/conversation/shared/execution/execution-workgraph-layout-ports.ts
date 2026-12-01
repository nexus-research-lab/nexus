/**
 * INPUT: 跨子图边、子图分组框与节点布局。
 * OUTPUT: 按方向、类别与 exact endpoint 稳定分槽的子图边框代理端口及端口到真实节点的短引线。
 * POS: WorkGraph 布局的子图边界端口阶段；底层 source/target 真相不被改写。
 */
import type {
  ExecutionGraphEdgeKind,
  ExecutionGraphEdgeView,
} from "@/types/conversation/execution";

import {
  BOUNDARY_PORT_MIN_GAP,
  BOUNDARY_PORT_SAFE_INSET,
  BOUNDARY_PORT_TAIL_GUTTER,
  type ExecutionGraphBoundaryPortBundle,
  type ExecutionGraphBoundaryPortLayout,
  type ExecutionGraphBoundaryPortProjection,
  type ExecutionGraphBoundaryPortRequest,
  type ExecutionGraphGroupLayout,
  type ExecutionGraphNodeLayout,
  executionProcessRouteClass,
  isExecutionControlEdge,
} from "./execution-workgraph-layout-model";

export function buildExecutionGraphBoundaryPorts(
  edges: ExecutionGraphEdgeView[],
  nodeById: Map<string, ExecutionGraphNodeLayout>,
  rootByNodeId: Map<string, string>,
  groups: ExecutionGraphGroupLayout[],
): ExecutionGraphBoundaryPortProjection {
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const requests: ExecutionGraphBoundaryPortRequest[] = [];
  for (const edge of edges) {
    const source = nodeById.get(edge.source_node_id);
    const target = nodeById.get(edge.target_node_id);
    if (!source || !target) {
      continue;
    }
    const sourceRoot = rootByNodeId.get(source.node.id) ?? source.node.id;
    const targetRoot = rootByNodeId.get(target.node.id) ?? target.node.id;
    if (sourceRoot === targetRoot) {
      continue;
    }
    const sides = executionGraphBoundaryPortSides(source, target, edge.kind);
    const sourceGroup = groupById.get(sourceRoot);
    if (sourceGroup) {
      requests.push(executionGraphBoundaryPortRequest(
        edge,
        source,
        sourceGroup,
        "source",
        sides.source,
      ));
    }
    const targetGroup = groupById.get(targetRoot);
    if (targetGroup) {
      requests.push(executionGraphBoundaryPortRequest(
        edge,
        target,
        targetGroup,
        "target",
        sides.target,
      ));
    }
  }
  const requestsBySide = new Map<string, ExecutionGraphBoundaryPortRequest[]>();
  for (const request of requests) {
    const sideKey = `${request.group.id}:${request.side}`;
    const sideRequests = requestsBySide.get(sideKey) ?? [];
    sideRequests.push(request);
    requestsBySide.set(sideKey, sideRequests);
  }
  const ports: ExecutionGraphBoundaryPortLayout[] = [];
  const sourcePortByEdgeId = new Map<string, ExecutionGraphBoundaryPortLayout>();
  const targetPortByEdgeId = new Map<string, ExecutionGraphBoundaryPortLayout>();
  for (const sideRequests of requestsBySide.values()) {
    const bundleByKey = new Map<string, ExecutionGraphBoundaryPortBundle>();
    for (const request of sideRequests) {
      const bundle = bundleByKey.get(request.key) ?? {
        desiredAxis: request.desiredAxis,
        edgeIds: [],
        group: request.group,
        key: request.key,
        role: request.role,
        side: request.side,
      };
      bundle.edgeIds.push(request.edgeId);
      bundleByKey.set(request.key, bundle);
    }
    const bundles = [...bundleByKey.values()].sort((left, right) => (
      left.desiredAxis - right.desiredAxis || left.key.localeCompare(right.key)
    ));
    const axes = executionGraphBoundaryPortAxes(bundles);
    for (let index = 0; index < bundles.length; index += 1) {
      const bundle = bundles[index];
      const port = executionGraphBoundaryPortLayout(bundle, axes[index]);
      ports.push(port);
      for (const edgeId of port.edgeIds) {
        if (port.role === "source") {
          sourcePortByEdgeId.set(edgeId, port);
        } else {
          targetPortByEdgeId.set(edgeId, port);
        }
      }
    }
  }
  return { ports, sourcePortByEdgeId, targetPortByEdgeId };
}

export function executionGraphBoundaryPortSides(
  source: ExecutionGraphNodeLayout,
  target: ExecutionGraphNodeLayout,
  kind: ExecutionGraphEdgeKind,
): {
  source: "bottom" | "left" | "right" | "top";
  target: "bottom" | "left" | "right" | "top";
} {
  // Returning control uses side ports, separate from the downward process
  // anchors. A retry into a new later Attempt still follows the forward flow.
  if (isExecutionControlEdge(kind) && target.y < source.y - 1) {
    const side = source.x < target.x ? "left" : "right";
    return { source: side, target: side };
  }
  if (target.y > source.y + 1) {
    return { source: "bottom", target: "top" };
  }
  if (target.y < source.y - 1) {
    return { source: "top", target: "bottom" };
  }
  return source.x <= target.x
    ? { source: "right", target: "left" }
    : { source: "left", target: "right" };
}

function executionGraphBoundaryPortRequest(
  edge: ExecutionGraphEdgeView,
  node: ExecutionGraphNodeLayout,
  group: ExecutionGraphGroupLayout,
  role: "source" | "target",
  side: "bottom" | "left" | "right" | "top",
): ExecutionGraphBoundaryPortRequest {
  return {
    desiredAxis: side === "bottom" || side === "top" ? node.x : node.y,
    edgeId: edge.id,
    group,
    key: [
      group.id,
      side,
      role,
      executionProcessRouteClass(edge.kind),
      node.node.id,
    ].join(":"),
    role,
    side,
  };
}

function executionGraphBoundaryPortAxes(
  bundles: ExecutionGraphBoundaryPortBundle[],
): number[] {
  if (bundles.length === 0) {
    return [];
  }
  const { group, side } = bundles[0];
  const minimum = (side === "bottom" || side === "top" ? group.x : group.y)
    + BOUNDARY_PORT_SAFE_INSET;
  const maximum = minimum
    + (side === "bottom" || side === "top" ? group.width : group.height)
    - BOUNDARY_PORT_SAFE_INSET * 2;
  if (bundles.length === 1 || maximum <= minimum) {
    return [Math.max(minimum, Math.min(maximum, bundles[0].desiredAxis))];
  }
  const gap = Math.min(
    BOUNDARY_PORT_MIN_GAP,
    (maximum - minimum) / (bundles.length - 1),
  );
  const axes = bundles.map((bundle) => (
    Math.max(minimum, Math.min(maximum, bundle.desiredAxis))
  ));
  for (let index = 1; index < axes.length; index += 1) {
    axes[index] = Math.max(axes[index], axes[index - 1] + gap);
  }
  const overflow = Math.max(0, axes[axes.length - 1] - maximum);
  if (overflow > 0) {
    for (let index = 0; index < axes.length; index += 1) {
      axes[index] -= overflow;
    }
  }
  for (let index = axes.length - 2; index >= 0; index -= 1) {
    axes[index] = Math.min(axes[index], axes[index + 1] - gap);
  }
  const underflow = Math.max(0, minimum - axes[0]);
  if (underflow > 0) {
    for (let index = 0; index < axes.length; index += 1) {
      axes[index] += underflow;
    }
  }
  return axes;
}

function executionGraphBoundaryPortLayout(
  bundle: ExecutionGraphBoundaryPortBundle,
  axis: number,
): ExecutionGraphBoundaryPortLayout {
  const { group, side } = bundle;
  return {
    edgeIds: bundle.edgeIds,
    groupId: group.id,
    id: `port:${bundle.key}`,
    role: bundle.role,
    side,
    x: side === "left"
      ? group.x
      : side === "right"
      ? group.x + group.width
      : axis,
    y: side === "top"
      ? group.y
      : side === "bottom"
      ? group.y + group.height
      : axis,
  };
}

export function buildExecutionGraphBoundaryPortTail(
  node: ExecutionGraphNodeLayout,
  port: ExecutionGraphBoundaryPortLayout,
): string {
  if (port.side === "bottom" || port.side === "top") {
    const nodeY = node.y + (port.side === "bottom" ? 1 : -1) * node.height / 2;
    const innerY = port.y + (port.side === "bottom" ? -1 : 1)
      * BOUNDARY_PORT_TAIL_GUTTER;
    return [
      `M ${node.x} ${nodeY}`,
      `L ${node.x} ${innerY}`,
      `L ${port.x} ${innerY}`,
      `L ${port.x} ${port.y}`,
    ].join(" ");
  }
  const nodeX = node.x + (port.side === "right" ? 1 : -1) * node.width / 2;
  const innerX = port.x + (port.side === "right" ? -1 : 1)
    * BOUNDARY_PORT_TAIL_GUTTER;
  return [
    `M ${nodeX} ${node.y}`,
    `L ${innerX} ${node.y}`,
    `L ${innerX} ${port.y}`,
    `L ${port.x} ${port.y}`,
  ].join(" ");
}
