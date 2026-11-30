// INPUT: 侧栏元素、持久宽度与指针事件。
// OUTPUT: 仅主按钮在面板内侧边缘启动的 resize 状态与宽度提交；热区悬停与拖动期间锁定整页光标。
// POS: 侧栏拖拽交互所有者，宽度约束仍由 Store 持有。

import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { useDocumentResizeCursor } from "@/shared/lib/browser/use-document-resize-cursor";

const SIDEBAR_RESIZE_HOTZONE_WIDTH = 8;
const MODAL_ROOT_SELECTOR = "[data-modal-root='true']";

function isModalEventTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && target.closest(MODAL_ROOT_SELECTOR) !== null;
}

interface UseSidebarPanelResizeOptions {
  setWidth: (width: number) => void;
  width: number;
}

export function useSidebarPanelResize({
  setWidth,
  width,
}: UseSidebarPanelResizeOptions) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [isResizeHotzoneActive, setIsResizeHotzoneActive] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const isDraggingRef = useRef(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);
  // 面板本身的 cursor 会被目录行、按钮等子元素覆盖，拖出面板后也不再命中；统一交给整页光标锁。
  useDocumentResizeCursor(isResizing || isResizeHotzoneActive);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent) => {
      if (event.button !== 0 || isModalEventTarget(event.target)) {
        return;
      }
      const rootElement = rootRef.current;
      if (!rootElement) {
        return;
      }

      const rect = rootElement.getBoundingClientRect();
      const distanceToRightEdge = rect.right - event.clientX;
      if (distanceToRightEdge < 0 || distanceToRightEdge > SIDEBAR_RESIZE_HOTZONE_WIDTH) {
        return;
      }

      event.preventDefault();
      isDraggingRef.current = true;
      setIsResizing(true);
      startXRef.current = event.clientX;
      startWidthRef.current = width;
      setIsResizeHotzoneActive(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [width],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent) => {
      if (isModalEventTarget(event.target)) {
        if (!isDraggingRef.current) {
          setIsResizeHotzoneActive(false);
        }
        return;
      }
      const rootElement = rootRef.current;
      if (!rootElement) {
        return;
      }

      if (!isDraggingRef.current) {
        const rect = rootElement.getBoundingClientRect();
        const distanceToRightEdge = rect.right - event.clientX;
        setIsResizeHotzoneActive(distanceToRightEdge >= 0 && distanceToRightEdge <= SIDEBAR_RESIZE_HOTZONE_WIDTH);
        return;
      }

      const delta = event.clientX - startXRef.current;
      const nextWidth = startWidthRef.current + delta;
      setWidth(nextWidth);
    },
    [setWidth],
  );

  const handlePointerUp = useCallback(() => {
    isDraggingRef.current = false;
    setIsResizing(false);
    setIsResizeHotzoneActive(false);
  }, []);

  const handlePointerLeave = useCallback(() => {
    if (isDraggingRef.current) {
      return;
    }
    setIsResizeHotzoneActive(false);
  }, []);

  useEffect(() => {
    const handleSelectStart = (event: Event) => {
      if (isDraggingRef.current) {
        event.preventDefault();
      }
    };
    document.addEventListener("selectstart", handleSelectStart);
    return () => document.removeEventListener("selectstart", handleSelectStart);
  }, []);

  return {
    handlePointerDown,
    handlePointerLeave,
    handlePointerMove,
    handlePointerUp,
    isResizeHotzoneActive,
    isResizing,
    rootRef,
  };
}
