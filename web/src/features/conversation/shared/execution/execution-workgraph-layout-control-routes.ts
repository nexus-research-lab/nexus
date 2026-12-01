/**
 * INPUT: retry/loop_back 等控制边与主图节点布局。
 * OUTPUT: 同层侧连、层间走廊与分组侧轨候选中得分最优的控制边路径。
 * POS: WorkGraph 布局的控制边路由阶段；不改变主图层级。
 */
import {
  buildMainEdgePath,
  compactExecutionGraphRoutePoints,
  executionGraphPathLength,
  executionGraphPathSegments,
  executionGraphSegmentNodeOverlap,
} from "./execution-workgraph-layout-geometry";
import {
  CONTROL_EDGE_FRAME_SAFE_GAP,
  CONTROL_EDGE_GUTTER,
  CONTROL_EDGE_KIND_LANE_GAP,
  CONTROL_EDGE_ROUTE_LANE_COUNT,
  EDGE_TARGET_CLEARANCE,
  type ExecutionControlRouteCandidate,
  type ExecutionControlRouteContext,
  type ExecutionGraphNodeLayout,
} from "./execution-workgraph-layout-model";

export function buildControlEdgePath(
  source: ExecutionGraphNodeLayout,
  target: ExecutionGraphNodeLayout,
  context: ExecutionControlRouteContext,
): string {
  if (source.node.id !== target.node.id && Math.abs(source.y - target.y) < 1) {
    const side = source.x < target.x ? 1 : -1;
    const direct = `M ${source.x + side * source.width / 2} ${source.y} L ${target.x - side * (target.width / 2 + EDGE_TARGET_CLEARANCE)} ${target.y}`;
    // Adjacent immutable runs are a progression, not a return to the owner.
    // Only use the short side link when it cannot pass through another run.
    if (executionControlPathIsClear(direct, source, target, context)) {
      return direct;
    }
    return selectExecutionControlRoute(
      Array.from(
        { length: CONTROL_EDGE_ROUTE_LANE_COUNT },
        (_, lane) => buildSiblingControlEdgeCandidate(source, target, lane),
      ),
      source,
      target,
      context,
    ).path;
  }
  if (target.y > source.y) {
    const forward = buildMainEdgePath(source, target);
    if (executionControlPathIsClear(forward, source, target, context)) {
      return forward;
    }
  }
  return selectExecutionControlRoute(
    buildSideControlEdgeCandidates(source, target, context),
    source,
    target,
    context,
  ).path;
}

function executionControlPathIsClear(
  path: string,
  source: ExecutionGraphNodeLayout,
  target: ExecutionGraphNodeLayout,
  context: ExecutionControlRouteContext,
): boolean {
  return executionGraphPathSegments(path).every((segment) => context.nodes.every((node) => (
    node.node.id === source.node.id
    || node.node.id === target.node.id
    || executionGraphSegmentNodeOverlap(segment, node) === 0
  )));
}

// Leave the source row into its nearest clear corridor, then join a stable side
// rail. Returning through the target's side keeps opposing arrows off the
// process port. Same-target returns may share the rail without merging facts.
function buildSideControlEdgeCandidates(
  source: ExecutionGraphNodeLayout,
  target: ExecutionGraphNodeLayout,
  context: ExecutionControlRouteContext,
): ExecutionControlRouteCandidate[] {
  const sourceY = source.y + source.height / 2;
  const sourceLayerBoundary = executionControlSourceLayerBoundary(source, context.nodes);
  const preferredSide: -1 | 1 = source.x < target.x ? -1 : 1;
  const sides: Array<-1 | 1> = [preferredSide, preferredSide === -1 ? 1 : -1];
  const result: ExecutionControlRouteCandidate[] = [];
  for (const side of sides) {
    const targetX = target.x + side * (target.width / 2 + EDGE_TARGET_CLEARANCE);
    const railX = context.group
      ? side < 0
        ? context.group.x + CONTROL_EDGE_FRAME_SAFE_GAP
        : context.group.x + context.group.width - CONTROL_EDGE_FRAME_SAFE_GAP
      : side < 0
        ? Math.min(source.x - source.width / 2, targetX) - CONTROL_EDGE_GUTTER
        : Math.max(source.x + source.width / 2, targetX) + CONTROL_EDGE_GUTTER;
    for (let lane = 0; lane < CONTROL_EDGE_ROUTE_LANE_COUNT; lane += 1) {
      const outerY = sourceLayerBoundary + CONTROL_EDGE_GUTTER
        + lane * CONTROL_EDGE_KIND_LANE_GAP;
      const approachY = target.y + target.height / 2 + CONTROL_EDGE_GUTTER;
      // The direct approach works for the outermost target in its row. A short
      // dogleg is available for nested targets with siblings on both sides.
      for (const dogleg of [false, true]) {
        const points = [
          { x: source.x, y: sourceY },
          { x: source.x, y: outerY },
          { x: railX, y: outerY },
          ...(dogleg ? [
            { x: railX, y: approachY },
            { x: targetX + side * 4, y: approachY },
            { x: targetX + side * 4, y: target.y },
          ] : [{ x: railX, y: target.y }]),
          { x: targetX, y: target.y },
        ];
        const path = compactExecutionGraphRoutePoints(points).map((point, index) => (
          `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`
        )).join(" ");
        result.push({
          lane,
          path,
          segments: executionGraphPathSegments(path),
          side,
        });
      }
    }
  }
  return result;
}

function executionControlSourceLayerBoundary(
  source: ExecutionGraphNodeLayout,
  nodes: ExecutionGraphNodeLayout[],
): number {
  const sourceTop = source.y - source.height / 2;
  const sourceBottom = source.y + source.height / 2;
  const peers = nodes.filter((node) => (
    node.y - node.height / 2 < sourceBottom + 1
      && node.y + node.height / 2 > sourceTop - 1
  ));
  return Math.max(...peers.map((node) => node.y + node.height / 2));
}

function buildSiblingControlEdgeCandidate(
  source: ExecutionGraphNodeLayout,
  target: ExecutionGraphNodeLayout,
  lane: number,
): ExecutionControlRouteCandidate {
  const sourceY = source.y + source.height / 2;
  const targetY = target.y + target.height / 2 + EDGE_TARGET_CLEARANCE;
  const railY = Math.max(sourceY, target.y + target.height / 2)
    + CONTROL_EDGE_GUTTER - EDGE_TARGET_CLEARANCE
    + lane * CONTROL_EDGE_KIND_LANE_GAP;
  const path = [
    `M ${source.x} ${sourceY}`,
    `L ${source.x} ${railY}`,
    `L ${target.x} ${railY}`,
    `L ${target.x} ${targetY}`,
  ].join(" ");
  return {
    lane,
    path,
    segments: executionGraphPathSegments(path),
    side: source.x <= target.x ? -1 : 1,
  };
}

function selectExecutionControlRoute(
  candidates: ExecutionControlRouteCandidate[],
  source: ExecutionGraphNodeLayout,
  target: ExecutionGraphNodeLayout,
  context: ExecutionControlRouteContext,
): ExecutionControlRouteCandidate {
  const preferredSide: -1 | 1 = source.x < target.x ? -1 : 1;
  return candidates.reduce((best, candidate) => {
    const score = executionControlRouteScore(
      candidate,
      source,
      target,
      context,
      preferredSide,
    );
    const bestScore = executionControlRouteScore(
      best,
      source,
      target,
      context,
      preferredSide,
    );
    return score < bestScore ? candidate : best;
  });
}

function executionControlRouteScore(
  candidate: ExecutionControlRouteCandidate,
  source: ExecutionGraphNodeLayout,
  target: ExecutionGraphNodeLayout,
  context: ExecutionControlRouteContext,
  preferredSide: -1 | 1,
): number {
  let score = candidate.lane * 2
    + (candidate.side === preferredSide ? 0 : 20)
    + executionGraphPathLength(candidate.segments) * 0.02
    + candidate.segments.length;
  if (context.group) {
    const { x, y, width, height } = context.group;
    for (const segment of candidate.segments) {
      const outside = segment.axis === "horizontal"
        ? segment.fixed < y + CONTROL_EDGE_FRAME_SAFE_GAP
          || segment.fixed > y + height - CONTROL_EDGE_FRAME_SAFE_GAP
          || segment.start < x + CONTROL_EDGE_FRAME_SAFE_GAP
          || segment.end > x + width - CONTROL_EDGE_FRAME_SAFE_GAP
        : segment.fixed < x + CONTROL_EDGE_FRAME_SAFE_GAP
          || segment.fixed > x + width - CONTROL_EDGE_FRAME_SAFE_GAP
          || segment.start < y + CONTROL_EDGE_FRAME_SAFE_GAP
          || segment.end > y + height - CONTROL_EDGE_FRAME_SAFE_GAP;
      if (outside) score += 1_000_000;
    }
  }
  for (const segment of candidate.segments) {
    for (const node of context.nodes) {
      if (node.node.id === source.node.id || node.node.id === target.node.id) {
        continue;
      }
      const collision = executionGraphSegmentNodeOverlap(segment, node);
      if (collision > 0) {
        score += 100_000 + collision * 1_000;
      }
    }
  }
  return score;
}
