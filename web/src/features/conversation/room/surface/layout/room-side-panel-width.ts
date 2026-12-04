// INPUT: 面板种类、保存的百分比与当前分栏容器宽度。
// OUTPUT: 同一边界定义生成的 CSS 限制、实际渲染像素宽度和可调整像素范围。
// POS: Room 右栏尺寸投影；不持有偏好、不调用业务命令。

import {
  HOME_SIDE_PANEL_EXPANDED_WIDTH_PERCENT,
  HOME_SIDE_PANEL_MAX_WIDTH_PERCENT,
  HOME_SIDE_PANEL_MIN_WIDTH_PERCENT,
} from "@/shared/ui/layout/layout-constants";

export type RoomSidePanelKind = "auxiliary" | "auxiliary-expanded" | "thread";
// containerPercent 与宽度偏好同以分栏容器为参照（CSS 百分比 min/max-width 即相对包含块）；
// 若改用视口宽度，主侧栏展开挤窄容器时 CSS 下限会超过偏好上限，分隔条退化为不可拖动。
type WidthLimit = { pixels: number; containerPercent?: number };
const LIMITS: Record<RoomSidePanelKind, { min: WidthLimit; max: WidthLimit }> = {
  auxiliary: {
    min: { pixels: 520, containerPercent: 40 },
    max: { pixels: 860, containerPercent: HOME_SIDE_PANEL_MAX_WIDTH_PERCENT },
  },
  "auxiliary-expanded": {
    min: { pixels: 520, containerPercent: 40 },
    max: { pixels: 1120, containerPercent: HOME_SIDE_PANEL_EXPANDED_WIDTH_PERCENT },
  },
  thread: { min: { pixels: 360 }, max: { pixels: 560 } },
};

function widthStyle(limit: WidthLimit): string {
  return limit.containerPercent === undefined ? `${limit.pixels}px`
    : `min(${limit.pixels}px, ${limit.containerPercent}%)`;
}

export function getRoomSidePanelWidthStyle(kind: RoomSidePanelKind) {
  return { minWidth: widthStyle(LIMITS[kind].min), maxWidth: widthStyle(LIMITS[kind].max) };
}

function createWidthProjection(kind: RoomSidePanelKind, containerWidth: number) {
  const resolve = (limit: WidthLimit) => limit.containerPercent === undefined ? limit.pixels
    : Math.min(limit.pixels, containerWidth * limit.containerPercent / 100);
  const cssMin = resolve(LIMITS[kind].min);
  const cssMax = resolve(LIMITS[kind].max);
  // CSS min-width 在与 max-width 冲突时优先；使用同一投影避免键盘落入隐形区间。
  return (percent: number) => Math.max(cssMin, Math.min(cssMax, containerWidth * percent / 100));
}

/** 面板以 `width: percent%` 加 CSS 限宽渲染时的实际像素宽度；不夹到可拖动区间（展开态固定 72% 也如实反映）。 */
export function getRoomSidePanelRenderedWidth(
  kind: RoomSidePanelKind, widthPercent: number, containerWidth: number,
): number {
  if (containerWidth <= 0) return 0;
  return createWidthProjection(kind, containerWidth)(widthPercent);
}

export function getRoomSidePanelWidthRange(
  kind: RoomSidePanelKind, widthPercent: number, containerWidth: number,
) {
  if (containerWidth <= 0) return null;
  const project = createWidthProjection(kind, containerWidth);
  const min = project(HOME_SIDE_PANEL_MIN_WIDTH_PERCENT);
  const max = project(HOME_SIDE_PANEL_MAX_WIDTH_PERCENT);
  return { min, max, value: Math.min(max, Math.max(min, project(widthPercent))) };
}
