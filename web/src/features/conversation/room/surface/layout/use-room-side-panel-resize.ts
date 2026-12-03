// INPUT: 右栏类型、受控百分比与原布局 owner 的宽度更新入口；尺寸参照为百分比容器。
// OUTPUT: 基于实际百分比容器的像素调整范围、鼠标拖动入口、面板关联和唯一 CSS 限制。
// POS: Room 布局几何适配；鼠标与键盘都换算为同一有效像素范围后写回原百分比，不拥有第二份宽度偏好。

import { useCallback, useId, useLayoutEffect, useState } from "react";

import { useMouseDrag } from "@/shared/lib/react/use-mouse-drag";
import type { PanelResizeControl } from "@/shared/ui/layout/panel-resize-handle";

import { getRoomSidePanelWidthRange, getRoomSidePanelWidthStyle, type RoomSidePanelKind } from "./room-side-panel-width";

export function useRoomSidePanelResize(kind: RoomSidePanelKind, widthPercent: number, onWidthChange: (percent: number) => void) {
  const panelId = useId();
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  useLayoutEffect(() => {
    const container = panel?.parentElement;
    if (!container) return;
    let disposed = false;
    const update = () => {
      if (disposed) return;
      setContainerWidth(container.getBoundingClientRect().width);
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(container);
    window.addEventListener("resize", update);
    return () => {
      disposed = true;
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [panel]);
  // 拖动也先夹到 CSS 实际生效的像素区间再写回百分比：
  // 若只按偏好百分比上下限夹取，偏好会滑进被 min-width 吃掉的隐形区间，回拖时面板要先走完死区才动。
  const handleDragMove = useCallback((event: MouseEvent) => {
    const bounds = panel?.parentElement?.getBoundingClientRect();
    const range = bounds ? getRoomSidePanelWidthRange(kind, widthPercent, bounds.width) : null;
    if (!bounds || !range) return;
    const width = Math.min(range.max, Math.max(range.min, bounds.right - event.clientX));
    onWidthChange(width / bounds.width * 100);
  }, [kind, onWidthChange, panel, widthPercent]);
  const { isDragging, startDragging } = useMouseDrag(handleDragMove, true, { cursor: "col-resize" });
  const range = panel ? getRoomSidePanelWidthRange(kind, widthPercent, containerWidth) : null;
  const control: PanelResizeControl | null = range ? {
    ...range,
    onChange: (width) => onWidthChange(width / containerWidth * 100),
  } : null;
  return { panelId, panelRef: setPanel, control, isDragging, startDragging, widthStyle: getRoomSidePanelWidthStyle(kind) };
}
