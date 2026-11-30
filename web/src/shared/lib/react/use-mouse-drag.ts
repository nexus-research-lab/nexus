// INPUT: 调用方的鼠标移动投影、交互启用状态与可选的整页拖动光标。
// OUTPUT: 本地拖动状态、开始/停止入口；松开、失焦、隐藏或停用后结束，拖动期间锁定整页光标。
// POS: 中立鼠标拖动生命周期；尺寸、边界、持久化与业务命令归调用方。

import { useCallback, useEffect } from "react";

import { useDocumentResizeCursor } from "@/shared/lib/browser/use-document-resize-cursor";

import { useResettableState } from "./use-resettable-state";

interface MouseDragOptions {
  /** 拖动期间整页光标；分栏调整传 col-resize，指针越过子元素时也不丢失。 */
  cursor?: "col-resize";
}

export function useMouseDrag(onMove: (event: MouseEvent) => void, enabled = true, options: MouseDragOptions = {}) {
  const [isDragging, setIsDragging] = useResettableState(false, enabled);
  useDocumentResizeCursor(options.cursor === "col-resize" && enabled && isDragging);
  const startDragging = useCallback(() => {
    if (enabled) setIsDragging(true);
  }, [enabled, setIsDragging]);
  const stopDragging = useCallback(() => setIsDragging(false), [setIsDragging]);

  useEffect(() => {
    if (!isDragging || !enabled) return;

    let stopped = false;
    const finish = () => {
      stopped = true;
      stopDragging();
    };
    const handleMove = (event: MouseEvent) => {
      if (stopped) return;
      // 松开可能发生在窗口外；下一次移动不能继续改变布局。
      if ((event.buttons & 1) === 0) finish();
      else onMove(event);
    };
    const handleUp = (event: MouseEvent) => {
      if ((event.buttons & 1) === 0) finish();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") finish();
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    window.addEventListener("blur", finish);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      stopped = true;
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      window.removeEventListener("blur", finish);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [enabled, isDragging, onMove, stopDragging]);

  return { isDragging: enabled && isDragging, startDragging, stopDragging };
}
