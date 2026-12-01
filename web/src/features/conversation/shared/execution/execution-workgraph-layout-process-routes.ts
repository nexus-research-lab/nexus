/**
 * INPUT: 普通方向边、节点/端口布局与子图分组框。
 * OUTPUT: 按层间走廊分配稳定轨道的普通边路径、跨子图端口路径与同源/同目标局部总线分叉点。
 * POS: WorkGraph 布局的普通流程边路由阶段。
 */
import type {
  ExecutionGraphEdgeView,
} from "@/types/conversation/execution";

import { buildMainEdgePath } from "./execution-workgraph-layout-geometry";
import {
  EDGE_TARGET_CLEARANCE,
  type ExecutionGraphBoundaryPortProjection,
  type ExecutionGraphGroupLayout,
  type ExecutionGraphJunctionLayout,
  type ExecutionGraphNodeLayout,
  type ExecutionProcessRouteBundle,
  type ExecutionProcessRouteRequest,
  PROCESS_EDGE_CORRIDOR_PADDING,
  PROCESS_EDGE_LANE_GAP,
  executionProcessRouteClass,
  isExecutionControlEdge,
} from "./execution-workgraph-layout-model";
import {
  buildExecutionGraphBoundaryPortTail,
  executionGraphBoundaryPortSides,
} from "./execution-workgraph-layout-ports";
import {
  buildObstacleAvoidingGraphEdgePath,
  executionGraphNodeSideAnchor,
} from "./execution-workgraph-layout-router";

export function buildProcessEdgeRoutes(
  edges: ExecutionGraphEdgeView[],
  nodeById: Map<string, ExecutionGraphNodeLayout>,
  rootByNodeId: Map<string, string>,
  boundaryPorts: ExecutionGraphBoundaryPortProjection,
  groups: ExecutionGraphGroupLayout[],
): {
  junctions: ExecutionGraphJunctionLayout[];
  pathById: Map<string, string>;
  sourceTailPathById: Map<string, string>;
  targetTailPathById: Map<string, string>;
} {
  const pathById = new Map<string, string>();
  const sourceTailPathById = new Map<string, string>();
  const targetTailPathById = new Map<string, string>();
  const requests: ExecutionProcessRouteRequest[] = [];
  for (const edge of edges) {
    if (isExecutionControlEdge(edge.kind)) {
      continue;
    }
    const source = nodeById.get(edge.source_node_id);
    const target = nodeById.get(edge.target_node_id);
    if (!source || !target) {
      continue;
    }
    const sourcePort = boundaryPorts.sourcePortByEdgeId.get(edge.id) ?? null;
    const targetPort = boundaryPorts.targetPortByEdgeId.get(edge.id) ?? null;
    if (sourcePort) {
      sourceTailPathById.set(
        edge.id,
        buildExecutionGraphBoundaryPortTail(source, sourcePort),
      );
    }
    if (targetPort) {
      targetTailPathById.set(
        edge.id,
        buildExecutionGraphBoundaryPortTail(target, targetPort),
      );
    }
    const sourceRoot = rootByNodeId.get(source.node.id) ?? source.node.id;
    const targetRoot = rootByNodeId.get(target.node.id) ?? target.node.id;
    if (sourceRoot !== targetRoot) {
      const sides = executionGraphBoundaryPortSides(source, target, edge.kind);
      const sourcePoint = sourcePort
        ?? executionGraphNodeSideAnchor(source, sides.source);
      const targetPoint = targetPort
        ?? executionGraphNodeSideAnchor(
          target,
          sides.target,
          EDGE_TARGET_CLEARANCE,
        );
      pathById.set(
        edge.id,
        buildObstacleAvoidingGraphEdgePath(
          sourcePoint,
          targetPoint,
          sourcePort,
          targetPort,
          groups,
          sides,
        ),
      );
      continue;
    }
    const sourceX = sourcePort?.x ?? source.x;
    const sourceY = sourcePort?.y ?? source.y + source.height / 2;
    const targetX = targetPort?.x ?? target.x;
    const targetY = targetPort?.y
      ?? target.y - target.height / 2 - EDGE_TARGET_CLEARANCE;
    if (targetY <= sourceY) {
      pathById.set(edge.id, buildMainEdgePath(source, target));
      continue;
    }
    requests.push({
      corridorKey: `${sourceRoot}:${sourceY.toFixed(2)}:${targetY.toFixed(2)}`,
      edge,
      routeClass: executionProcessRouteClass(edge.kind),
      source,
      sourceX,
      sourceY,
      target,
      targetX,
      targetY,
    });
  }
  const corridors = new Map<string, ExecutionProcessRouteRequest[]>();
  for (const request of requests) {
    const corridor = corridors.get(request.corridorKey) ?? [];
    corridor.push(request);
    corridors.set(request.corridorKey, corridor);
  }
  const junctions: ExecutionGraphJunctionLayout[] = [];
  for (const [corridorKey, corridor] of corridors) {
    const outgoingCount = executionProcessRouteEndpointCounts(
      corridor,
      "source",
    );
    const incomingCount = executionProcessRouteEndpointCounts(
      corridor,
      "target",
    );
    const bundleById = new Map<string, ExecutionProcessRouteBundle>();
    for (const request of corridor) {
      const sourceKey = `${request.routeClass}:${request.edge.source_node_id}`;
      const targetKey = `${request.routeClass}:${request.edge.target_node_id}`;
      const junctionKind = (outgoingCount.get(sourceKey) ?? 0) > 1
        ? "fan-out"
        : (incomingCount.get(targetKey) ?? 0) > 1
        ? "fan-in"
        : null;
      const bundleId = junctionKind === "fan-out"
        ? `out:${sourceKey}`
        : junctionKind === "fan-in"
        ? `in:${targetKey}`
        : `edge:${request.edge.id}`;
      const bundle = bundleById.get(bundleId) ?? {
        id: bundleId,
        junctionKind,
        requests: [],
        sortX: junctionKind === "fan-out"
          ? request.sourceX
          : junctionKind === "fan-in"
          ? request.targetX
          : (request.sourceX + request.targetX) / 2,
      };
      bundle.requests.push(request);
      bundleById.set(bundleId, bundle);
    }
    const bundles = [...bundleById.values()].sort((left, right) => (
      left.sortX - right.sortX || left.id.localeCompare(right.id)
    ));
    const firstRequest = corridor[0];
    const laneYs = executionProcessRouteLaneYs(
      firstRequest.sourceY,
      firstRequest.targetY,
      bundles.length,
    );
    for (let index = 0; index < bundles.length; index += 1) {
      const bundle = bundles[index];
      const laneY = laneYs[index];
      for (const request of bundle.requests) {
        pathById.set(
          request.edge.id,
          buildProcessLaneEdgePath(request, laneY, bundle.requests.length > 1),
        );
      }
      if (bundle.junctionKind && bundle.requests.length > 1) {
        const request = bundle.requests[0];
        junctions.push({
          edgeIds: bundle.requests.map((item) => item.edge.id),
          id: `junction:${corridorKey}:${bundle.id}`,
          kind: bundle.junctionKind,
          x: bundle.junctionKind === "fan-out" ? request.sourceX : request.targetX,
          y: laneY,
        });
      }
    }
  }
  return {
    junctions,
    pathById,
    sourceTailPathById,
    targetTailPathById,
  };
}

function executionProcessRouteEndpointCounts(
  requests: ExecutionProcessRouteRequest[],
  endpoint: "source" | "target",
): Map<string, number> {
  const result = new Map<string, number>();
  for (const request of requests) {
    const nodeId = endpoint === "source"
      ? request.edge.source_node_id
      : request.edge.target_node_id;
    const key = `${request.routeClass}:${nodeId}`;
    result.set(key, (result.get(key) ?? 0) + 1);
  }
  return result;
}

function executionProcessRouteLaneYs(
  sourceY: number,
  targetY: number,
  count: number,
): number[] {
  if (count <= 1) {
    return [(sourceY + targetY) / 2];
  }
  const minimum = sourceY + PROCESS_EDGE_CORRIDOR_PADDING;
  const maximum = targetY - PROCESS_EDGE_CORRIDOR_PADDING;
  if (maximum <= minimum) {
    return Array.from({ length: count }, () => (sourceY + targetY) / 2);
  }
  const gap = Math.min(
    PROCESS_EDGE_LANE_GAP,
    (maximum - minimum) / (count - 1),
  );
  const span = gap * (count - 1);
  const start = (sourceY + targetY - span) / 2;
  return Array.from({ length: count }, (_, index) => start + gap * index);
}

function buildProcessLaneEdgePath(
  request: ExecutionProcessRouteRequest,
  laneY: number,
  bundled: boolean,
): string {
  if (!bundled && Math.abs(request.sourceX - request.targetX) < 1) {
    return `M ${request.sourceX} ${request.sourceY} L ${request.targetX} ${request.targetY}`;
  }
  return [
    `M ${request.sourceX} ${request.sourceY}`,
    `L ${request.sourceX} ${laneY}`,
    `L ${request.targetX} ${laneY}`,
    `L ${request.targetX} ${request.targetY}`,
  ].join(" ");
}
