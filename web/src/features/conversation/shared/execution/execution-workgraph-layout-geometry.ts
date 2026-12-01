/**
 * INPUT: 正交路由点、SVG path 与节点矩形。
 * OUTPUT: path 分段、中点、长度、区间重叠、节点穿越检测和基础正交折线。
 * POS: WorkGraph 布局的纯几何原语；不了解拓扑或边语义。
 */
import {
  CONTROL_EDGE_GUTTER,
  CONTROL_EDGE_NODE_CLEARANCE,
  EDGE_TARGET_CLEARANCE,
  type ExecutionGraphNodeLayout,
  type ExecutionGraphPathSegment,
  type ExecutionGraphRoutePoint,
} from "./execution-workgraph-layout-model";

export function executionGraphRoutePointKey(point: ExecutionGraphRoutePoint): string {
  return `${point.x}:${point.y}`;
}

export function compactExecutionGraphRoutePoints(
  points: ExecutionGraphRoutePoint[],
): ExecutionGraphRoutePoint[] {
  const result: ExecutionGraphRoutePoint[] = [];
  for (const point of points) {
    const previous = result[result.length - 1];
    if (previous && previous.x === point.x && previous.y === point.y) {
      continue;
    }
    const beforePrevious = result[result.length - 2];
    if (
      beforePrevious
      && (
        beforePrevious.x === previous.x && previous.x === point.x
        || beforePrevious.y === previous.y && previous.y === point.y
      )
    ) {
      result[result.length - 1] = point;
      continue;
    }
    result.push(point);
  }
  return result;
}

export function executionGraphSegmentNodeOverlap(
  segment: ExecutionGraphPathSegment,
  node: ExecutionGraphNodeLayout,
): number {
  const halfWidth = node.width / 2 + CONTROL_EDGE_NODE_CLEARANCE;
  const halfHeight = node.height / 2 + CONTROL_EDGE_NODE_CLEARANCE;
  const left = node.x - halfWidth;
  const right = node.x + halfWidth;
  const top = node.y - halfHeight;
  const bottom = node.y + halfHeight;
  if (segment.axis === "vertical") {
    return segment.fixed > left && segment.fixed < right
      ? executionGraphRangeOverlap(segment.start, segment.end, top, bottom)
      : 0;
  }
  return segment.fixed > top && segment.fixed < bottom
    ? executionGraphRangeOverlap(segment.start, segment.end, left, right)
    : 0;
}

export function executionGraphPathSegments(path: string): ExecutionGraphPathSegment[] {
  const points = Array.from(
    path.matchAll(/[ML]\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g),
    (match) => ({ x: Number(match[1]), y: Number(match[2]) }),
  );
  const result: ExecutionGraphPathSegment[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    if (Math.abs(start.x - end.x) < 0.5) {
      if (Math.abs(start.y - end.y) >= 0.5) {
        result.push({
          axis: "vertical",
          fixed: start.x,
          start: Math.min(start.y, end.y),
          end: Math.max(start.y, end.y),
        });
      }
      continue;
    }
    if (Math.abs(start.y - end.y) < 0.5) {
      result.push({
        axis: "horizontal",
        fixed: start.y,
        start: Math.min(start.x, end.x),
        end: Math.max(start.x, end.x),
      });
    }
  }
  return result;
}

export function executionGraphPathMidpoint(path: string): { x: number; y: number } {
  const points = Array.from(
    path.matchAll(/[ML]\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g),
    (match) => ({ x: Number(match[1]), y: Number(match[2]) }),
  );
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }
  const lengths = points.slice(1).map((point, index) => (
    Math.abs(point.x - points[index].x) + Math.abs(point.y - points[index].y)
  ));
  const halfway = lengths.reduce((total, length) => total + length, 0) / 2;
  let traversed = 0;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index];
    if (traversed + length < halfway || length === 0) {
      traversed += length;
      continue;
    }
    const start = points[index];
    const end = points[index + 1];
    const ratio = (halfway - traversed) / length;
    return {
      x: start.x + (end.x - start.x) * ratio,
      y: start.y + (end.y - start.y) * ratio,
    };
  }
  return points[points.length - 1];
}

export function executionGraphPathLength(
  segments: ExecutionGraphPathSegment[],
): number {
  return segments.reduce((total, segment) => total + segment.end - segment.start, 0);
}

export function executionGraphRangeOverlap(
  firstStart: number,
  firstEnd: number,
  secondStart: number,
  secondEnd: number,
): number {
  return Math.max(0, Math.min(firstEnd, secondEnd) - Math.max(firstStart, secondStart));
}

export function buildMainEdgePath(
  source: ExecutionGraphNodeLayout,
  target: ExecutionGraphNodeLayout,
): string {
  const sourceY = source.y + source.height / 2;
  const targetY = target.y - target.height / 2 - EDGE_TARGET_CLEARANCE;
  if (targetY <= sourceY) {
    const reverseSourceY = source.y - source.height / 2;
    const reverseTargetY = target.y + target.height / 2
      + EDGE_TARGET_CLEARANCE;
    const sourceApproachY = reverseSourceY - CONTROL_EDGE_GUTTER;
    const targetApproachY = reverseTargetY + CONTROL_EDGE_GUTTER;
    const sideDirection = source.x <= target.x ? -1 : 1;
    const railX = sideDirection < 0
      ? Math.min(source.x, target.x) - 38
      : Math.max(source.x, target.x) + 38;
    return [
      `M ${source.x} ${reverseSourceY}`,
      `L ${source.x} ${sourceApproachY}`,
      `L ${railX} ${sourceApproachY}`,
      `L ${railX} ${targetApproachY}`,
      `L ${target.x} ${targetApproachY}`,
      `L ${target.x} ${reverseTargetY}`,
    ].join(" ");
  }
  return buildOrthogonalEdgePath(source.x, sourceY, target.x, targetY);
}

function buildOrthogonalEdgePath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
): string {
  if (Math.abs(sourceX - targetX) < 1) {
    return `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`;
  }
  const railY = (sourceY + targetY) / 2;
  return [
    `M ${sourceX} ${sourceY}`,
    `L ${sourceX} ${railY}`,
    `L ${targetX} ${railY}`,
    `L ${targetX} ${targetY}`,
  ].join(" ");
}
