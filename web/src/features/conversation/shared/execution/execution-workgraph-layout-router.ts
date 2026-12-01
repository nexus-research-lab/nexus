/**
 * INPUT: 起止端口、方向与子图安全外扩障碍。
 * OUTPUT: 绕开全部子图障碍、最少拐点的正交可见走廊路径。
 * POS: WorkGraph 布局的障碍规避正交寻路器；只处理几何，不了解边语义。
 */
import {
  compactExecutionGraphRoutePoints,
  executionGraphRangeOverlap,
  executionGraphRoutePointKey,
} from "./execution-workgraph-layout-geometry";
import {
  EDGE_TARGET_CLEARANCE,
  type ExecutionGraphBoundaryPortLayout,
  type ExecutionGraphBoundarySide,
  type ExecutionGraphGroupLayout,
  type ExecutionGraphNodeLayout,
  type ExecutionGraphPathSegment,
  type ExecutionGraphRouteObstacle,
  type ExecutionGraphRoutePoint,
  type ExecutionGraphRouteState,
  PROCESS_EDGE_BEND_COST,
  PROCESS_EDGE_GROUP_CLEARANCE,
} from "./execution-workgraph-layout-model";

export function buildObstacleAvoidingGraphEdgePath(
  source: ExecutionGraphRoutePoint,
  target: ExecutionGraphRoutePoint,
  sourcePort: ExecutionGraphBoundaryPortLayout | null,
  targetPort: ExecutionGraphBoundaryPortLayout | null,
  groups: ExecutionGraphGroupLayout[],
  sides: {
    source: ExecutionGraphBoundarySide;
    target: ExecutionGraphBoundarySide;
  },
): string {
  const obstacles = groups.map((group) => ({
    bottom: group.y + group.height + PROCESS_EDGE_GROUP_CLEARANCE,
    id: group.id,
    left: group.x - PROCESS_EDGE_GROUP_CLEARANCE,
    right: group.x + group.width + PROCESS_EDGE_GROUP_CLEARANCE,
    top: group.y - PROCESS_EDGE_GROUP_CLEARANCE,
  }));
  const sourceEscape = sourcePort
    ? executionGraphBoundaryPortEscape(sourcePort)
    : executionGraphRoutePointOffset(
      source,
      sides.source,
      PROCESS_EDGE_GROUP_CLEARANCE,
    );
  const targetEscape = targetPort
    ? executionGraphBoundaryPortEscape(targetPort)
    : executionGraphRoutePointOffset(
      target,
      sides.target,
      PROCESS_EDGE_GROUP_CLEARANCE,
    );
  const renderedTarget = targetPort
    ? executionGraphBoundaryPortOffset(targetPort, EDGE_TARGET_CLEARANCE)
    : target;
  const routed = findExecutionGraphOrthogonalRoute(
    sourceEscape,
    targetEscape,
    obstacles,
  );
  const points = compactExecutionGraphRoutePoints([
    source,
    sourceEscape,
    ...routed,
    targetEscape,
    renderedTarget,
  ]);
  return points.map((point, index) => (
    `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`
  )).join(" ");
}

function executionGraphBoundaryPortEscape(
  port: ExecutionGraphBoundaryPortLayout,
): ExecutionGraphRoutePoint {
  return executionGraphBoundaryPortOffset(port, PROCESS_EDGE_GROUP_CLEARANCE);
}

function executionGraphBoundaryPortOffset(
  port: ExecutionGraphBoundaryPortLayout,
  distance: number,
): ExecutionGraphRoutePoint {
  return executionGraphRoutePointOffset(port, port.side, distance);
}

function executionGraphRoutePointOffset(
  point: ExecutionGraphRoutePoint,
  side: ExecutionGraphBoundarySide,
  distance: number,
): ExecutionGraphRoutePoint {
  if (side === "top") {
    return { x: point.x, y: point.y - distance };
  }
  if (side === "bottom") {
    return { x: point.x, y: point.y + distance };
  }
  if (side === "left") {
    return { x: point.x - distance, y: point.y };
  }
  return { x: point.x + distance, y: point.y };
}

export function executionGraphNodeSideAnchor(
  node: ExecutionGraphNodeLayout,
  side: ExecutionGraphBoundarySide,
  clearance = 0,
): ExecutionGraphRoutePoint {
  if (side === "top") {
    return { x: node.x, y: node.y - node.height / 2 - clearance };
  }
  if (side === "bottom") {
    return { x: node.x, y: node.y + node.height / 2 + clearance };
  }
  if (side === "left") {
    return { x: node.x - node.width / 2 - clearance, y: node.y };
  }
  return { x: node.x + node.width / 2 + clearance, y: node.y };
}

function findExecutionGraphOrthogonalRoute(
  source: ExecutionGraphRoutePoint,
  target: ExecutionGraphRoutePoint,
  obstacles: ExecutionGraphRouteObstacle[],
): ExecutionGraphRoutePoint[] {
  const horizontalCoordinates = new Set([source.x, target.x]);
  const verticalCoordinates = new Set([source.y, target.y]);
  for (const obstacle of obstacles) {
    horizontalCoordinates.add(obstacle.left);
    horizontalCoordinates.add(obstacle.right);
    verticalCoordinates.add(obstacle.top);
    verticalCoordinates.add(obstacle.bottom);
  }
  if (obstacles.length > 0) {
    horizontalCoordinates.add(
      Math.min(...obstacles.map((obstacle) => obstacle.left))
        - PROCESS_EDGE_GROUP_CLEARANCE,
    );
    horizontalCoordinates.add(
      Math.max(...obstacles.map((obstacle) => obstacle.right))
        + PROCESS_EDGE_GROUP_CLEARANCE,
    );
    verticalCoordinates.add(
      Math.min(...obstacles.map((obstacle) => obstacle.top))
        - PROCESS_EDGE_GROUP_CLEARANCE,
    );
    verticalCoordinates.add(
      Math.max(...obstacles.map((obstacle) => obstacle.bottom))
        + PROCESS_EDGE_GROUP_CLEARANCE,
    );
  }
  const xs = [...horizontalCoordinates].sort((left, right) => left - right);
  const ys = [...verticalCoordinates].sort((left, right) => left - right);
  const points: ExecutionGraphRoutePoint[] = [];
  const pointIndexByCoordinate = new Map<string, number>();
  for (const y of ys) {
    for (const x of xs) {
      const point = { x, y };
      if (obstacles.some((obstacle) => executionGraphPointInsideObstacle(
        point,
        obstacle,
      ))) {
        continue;
      }
      pointIndexByCoordinate.set(executionGraphRoutePointKey(point), points.length);
      points.push(point);
    }
  }
  const sourceIndex = pointIndexByCoordinate.get(executionGraphRoutePointKey(source));
  const targetIndex = pointIndexByCoordinate.get(executionGraphRoutePointKey(target));
  if (sourceIndex === undefined || targetIndex === undefined) {
    return [source, target];
  }
  const neighbors = new Map<number, Array<{
    direction: "horizontal" | "vertical";
    distance: number;
    pointIndex: number;
  }>>();
  const addNeighbor = (
    from: number,
    to: number,
    direction: "horizontal" | "vertical",
  ) => {
    const fromPoint = points[from];
    const toPoint = points[to];
    if (!executionGraphRouteSegmentClear(fromPoint, toPoint, obstacles)) {
      return;
    }
    const distance = Math.abs(fromPoint.x - toPoint.x)
      + Math.abs(fromPoint.y - toPoint.y);
    neighbors.set(from, [
      ...(neighbors.get(from) ?? []),
      { direction, distance, pointIndex: to },
    ]);
    neighbors.set(to, [
      ...(neighbors.get(to) ?? []),
      { direction, distance, pointIndex: from },
    ]);
  };
  for (const y of ys) {
    const row = xs.flatMap((x) => {
      const index = pointIndexByCoordinate.get(executionGraphRoutePointKey({ x, y }));
      return index === undefined ? [] : [index];
    });
    for (let index = 1; index < row.length; index += 1) {
      addNeighbor(row[index - 1], row[index], "horizontal");
    }
  }
  for (const x of xs) {
    const column = ys.flatMap((y) => {
      const index = pointIndexByCoordinate.get(executionGraphRoutePointKey({ x, y }));
      return index === undefined ? [] : [index];
    });
    for (let index = 1; index < column.length; index += 1) {
      addNeighbor(column[index - 1], column[index], "vertical");
    }
  }
  return resolveExecutionGraphShortestRoute(
    points,
    neighbors,
    sourceIndex,
    targetIndex,
  );
}

function resolveExecutionGraphShortestRoute(
  points: ExecutionGraphRoutePoint[],
  neighbors: Map<number, Array<{
    direction: "horizontal" | "vertical";
    distance: number;
    pointIndex: number;
  }>>,
  sourceIndex: number,
  targetIndex: number,
): ExecutionGraphRoutePoint[] {
  const startKey = `${sourceIndex}:start`;
  const distanceByKey = new Map([[startKey, 0]]);
  const previousByKey = new Map<string, string>();
  const stateByKey = new Map<string, ExecutionGraphRouteState>();
  const queue: ExecutionGraphRouteState[] = [{
    cost: 0,
    direction: "start",
    key: startKey,
    pointIndex: sourceIndex,
  }];
  stateByKey.set(startKey, queue[0]);
  let targetState: ExecutionGraphRouteState | null = null;
  while (queue.length > 0) {
    const current = executionGraphRouteQueuePop(queue);
    if (!current || current.cost !== distanceByKey.get(current.key)) {
      continue;
    }
    if (current.pointIndex === targetIndex) {
      targetState = current;
      break;
    }
    for (const neighbor of neighbors.get(current.pointIndex) ?? []) {
      const bendCost = current.direction !== "start"
        && current.direction !== neighbor.direction
        ? PROCESS_EDGE_BEND_COST
        : 0;
      const nextCost = current.cost + neighbor.distance + bendCost;
      const nextKey = `${neighbor.pointIndex}:${neighbor.direction}`;
      if (nextCost >= (distanceByKey.get(nextKey) ?? Number.POSITIVE_INFINITY)) {
        continue;
      }
      const nextState: ExecutionGraphRouteState = {
        cost: nextCost,
        direction: neighbor.direction,
        key: nextKey,
        pointIndex: neighbor.pointIndex,
      };
      distanceByKey.set(nextKey, nextCost);
      previousByKey.set(nextKey, current.key);
      stateByKey.set(nextKey, nextState);
      executionGraphRouteQueuePush(queue, nextState);
    }
  }
  if (!targetState) {
    return [points[sourceIndex], points[targetIndex]];
  }
  const route: ExecutionGraphRoutePoint[] = [];
  let currentKey: string | undefined = targetState.key;
  while (currentKey) {
    const state = stateByKey.get(currentKey);
    if (!state) {
      break;
    }
    route.push(points[state.pointIndex]);
    currentKey = previousByKey.get(currentKey);
  }
  return compactExecutionGraphRoutePoints(route.reverse());
}

function executionGraphRouteQueuePush(
  queue: ExecutionGraphRouteState[],
  state: ExecutionGraphRouteState,
): void {
  queue.push(state);
  let index = queue.length - 1;
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (!executionGraphRouteStateBefore(queue[index], queue[parent])) {
      break;
    }
    [queue[index], queue[parent]] = [queue[parent], queue[index]];
    index = parent;
  }
}

function executionGraphRouteQueuePop(
  queue: ExecutionGraphRouteState[],
): ExecutionGraphRouteState | undefined {
  const first = queue[0];
  const last = queue.pop();
  if (!first || !last || queue.length === 0) {
    return first;
  }
  queue[0] = last;
  let index = 0;
  while (true) {
    const left = index * 2 + 1;
    const right = left + 1;
    let next = index;
    if (left < queue.length && executionGraphRouteStateBefore(queue[left], queue[next])) {
      next = left;
    }
    if (right < queue.length && executionGraphRouteStateBefore(queue[right], queue[next])) {
      next = right;
    }
    if (next === index) {
      return first;
    }
    [queue[index], queue[next]] = [queue[next], queue[index]];
    index = next;
  }
}

function executionGraphRouteStateBefore(
  left: ExecutionGraphRouteState,
  right: ExecutionGraphRouteState,
): boolean {
  return left.cost < right.cost
    || (left.cost === right.cost && left.key.localeCompare(right.key) < 0);
}

function executionGraphPointInsideObstacle(
  point: ExecutionGraphRoutePoint,
  obstacle: ExecutionGraphRouteObstacle,
): boolean {
  return point.x > obstacle.left
    && point.x < obstacle.right
    && point.y > obstacle.top
    && point.y < obstacle.bottom;
}

function executionGraphRouteSegmentClear(
  source: ExecutionGraphRoutePoint,
  target: ExecutionGraphRoutePoint,
  obstacles: ExecutionGraphRouteObstacle[],
): boolean {
  const segment: ExecutionGraphPathSegment = Math.abs(source.x - target.x) < 0.5
    ? {
        axis: "vertical",
        fixed: source.x,
        start: Math.min(source.y, target.y),
        end: Math.max(source.y, target.y),
      }
    : {
        axis: "horizontal",
        fixed: source.y,
        start: Math.min(source.x, target.x),
        end: Math.max(source.x, target.x),
      };
  return obstacles.every((obstacle) => {
    if (segment.axis === "vertical") {
      return segment.fixed <= obstacle.left
        || segment.fixed >= obstacle.right
        || executionGraphRangeOverlap(
          segment.start,
          segment.end,
          obstacle.top,
          obstacle.bottom,
        ) <= 0;
    }
    return segment.fixed <= obstacle.top
      || segment.fixed >= obstacle.bottom
      || executionGraphRangeOverlap(
        segment.start,
        segment.end,
        obstacle.left,
        obstacle.right,
      ) <= 0;
  });
}
