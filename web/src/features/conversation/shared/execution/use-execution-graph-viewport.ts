/**
 * INPUT: 画布 viewport DOM、布局内容尺寸与关闭检查器命令。
 * OUTPUT: viewport 尺寸观察、原生滚轮/捏合默认行为拦截、缩放与平移留白、滚动锚定恢复，以及空白/中键/右键/空格拖拽、键盘、滚轮、双击与触控捏合的 viewport 事件处理器。
 * POS: ExecutionWorkGraphCanvas 的白板视口交互层；只移动视口与缩放比例，不改变选择、折叠或图拓扑。
 */
"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type TouchEvent as ReactTouchEvent,
} from "react";

import {
  clampExecutionGraphZoom,
  EXECUTION_GRAPH_ZOOM_STEP,
  resolveExecutionGraphAnchoredScroll,
  resolveExecutionGraphFitZoom,
  resolveExecutionGraphInitialScroll,
  resolveExecutionGraphPanPadding,
  resolveExecutionGraphWheelZoom,
} from "./execution-workgraph-interaction-model";

const EXECUTION_GRAPH_PAN_THRESHOLD = 4;
const EXECUTION_GRAPH_INTERACTIVE_TARGET_SELECTOR = [
  "button",
  "a",
  "input",
  "textarea",
  "select",
  "label",
  "[data-execution-edge-line-hit]",
  "[data-execution-selected-node-detail]",
  "[data-execution-selected-edge-detail]",
  "[data-execution-workgraph-controls]",
].join(",");

interface ExecutionGraphPanGesture {
  mode: "blank" | "middle" | "right" | "space";
  moved: boolean;
  pointerId: number;
  scrollLeft: number;
  scrollTop: number;
  startX: number;
  startY: number;
}

interface ExecutionGraphPinchGesture {
  contentX: number;
  contentY: number;
  initialDistance: number;
  initialZoom: number;
}

interface ExecutionGraphPendingZoom {
  contentX: number;
  contentY: number;
  viewportX: number;
  viewportY: number;
  zoom: number;
}

interface ExecutionGraphViewportSize {
  height: number;
  width: number;
}

export function isExecutionGraphInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest(EXECUTION_GRAPH_INTERACTIVE_TARGET_SELECTOR) !== null;
}

function isExecutionGraphTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (
      target.isContentEditable
      || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)
    );
}

export function useExecutionGraphViewportSize() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState<ExecutionGraphViewportSize>({
    height: 0,
    width: 0,
  });

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const updateSize = () => {
      const style = window.getComputedStyle(viewport);
      const horizontalPadding = (Number.parseFloat(style.paddingLeft) || 0)
        + (Number.parseFloat(style.paddingRight) || 0);
      const verticalPadding = (Number.parseFloat(style.paddingTop) || 0)
        + (Number.parseFloat(style.paddingBottom) || 0);
      const nextSize = {
        height: Math.floor(Math.max(0, viewport.clientHeight - verticalPadding)),
        width: Math.floor(Math.max(0, viewport.clientWidth - horizontalPadding)),
      };
      setViewportSize((current) => (
        current.height === nextSize.height && current.width === nextSize.width
          ? current
          : nextSize
      ));
    };
    updateSize();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(updateSize);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  // React delegates wheel/touch listeners as passive. Cancel native browser
  // scrolling/zooming at the viewport before React applies the graph transform.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const preventWheelDefault = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey
        || (event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX))) {
        event.preventDefault();
      }
    };
    const preventPinchDefault = (event: TouchEvent) => {
      if (event.touches.length === 2) event.preventDefault();
    };
    viewport.addEventListener("wheel", preventWheelDefault, { passive: false });
    viewport.addEventListener("touchstart", preventPinchDefault, { passive: false });
    viewport.addEventListener("touchmove", preventPinchDefault, { passive: false });
    return () => {
      viewport.removeEventListener("wheel", preventWheelDefault);
      viewport.removeEventListener("touchstart", preventPinchDefault);
      viewport.removeEventListener("touchmove", preventPinchDefault);
    };
  }, []);

  return { viewportRef, viewportSize };
}

export function useExecutionGraphViewportNavigation({
  contentHeight,
  contentWidth,
  onDismiss: closeGraphDetails,
  viewportRef,
  viewportSize,
}: {
  contentHeight: number;
  contentWidth: number;
  onDismiss: () => void;
  viewportRef: RefObject<HTMLDivElement | null>;
  viewportSize: ExecutionGraphViewportSize;
}) {
  const layout = { height: contentHeight, width: contentWidth };
  const panGestureRef = useRef<ExecutionGraphPanGesture | null>(null);
  const panPaddingRef = useRef<{ x: number; y: number } | null>(null);
  const pinchGestureRef = useRef<ExecutionGraphPinchGesture | null>(null);
  const pendingZoomRef = useRef<ExecutionGraphPendingZoom | null>(null);
  const spacePanRef = useRef(false);
  const suppressCanvasClickRef = useRef(false);
  const zoomRef = useRef(1);
  const [viewportScroll, setViewportScroll] = useState({ left: 0, top: 0 });
  const [panning, setPanning] = useState(false);
  const [spacePanReady, setSpacePanReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const panPaddingX = resolveExecutionGraphPanPadding(viewportSize.width);
  const panPaddingY = resolveExecutionGraphPanPadding(viewportSize.height);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    const releaseSpace = () => {
      spacePanRef.current = false;
      setSpacePanReady(false);
    };
    const handleWindowKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        releaseSpace();
      }
    };
    window.addEventListener("blur", releaseSpace);
    window.addEventListener("keyup", handleWindowKeyUp);
    return () => {
      window.removeEventListener("blur", releaseSpace);
      window.removeEventListener("keyup", handleWindowKeyUp);
    };
  }, []);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || viewportSize.height <= 0 || viewportSize.width <= 0) {
      return;
    }
    const pendingZoom = pendingZoomRef.current;
    const previousPadding = panPaddingRef.current;
    if (pendingZoom && pendingZoom.zoom === zoom) {
      viewport.scrollLeft = panPaddingX
        + pendingZoom.contentX * zoom
        - pendingZoom.viewportX;
      viewport.scrollTop = panPaddingY
        + pendingZoom.contentY * zoom
        - pendingZoom.viewportY;
      pendingZoomRef.current = null;
    } else if (previousPadding) {
      viewport.scrollLeft += panPaddingX - previousPadding.x;
      viewport.scrollTop += panPaddingY - previousPadding.y;
    } else {
      const initialScroll = resolveExecutionGraphInitialScroll({
        contentHeight: layout.height,
        contentWidth: layout.width,
        panPaddingX,
        panPaddingY,
        viewportHeight: viewportSize.height,
        viewportWidth: viewportSize.width,
        zoom,
      });
      viewport.scrollLeft = initialScroll.left;
      viewport.scrollTop = initialScroll.top;
    }
    panPaddingRef.current = { x: panPaddingX, y: panPaddingY };
    setViewportScroll({ left: viewport.scrollLeft, top: viewport.scrollTop });
  }, [
    viewportRef,
    layout.height,
    layout.width,
    panPaddingX,
    panPaddingY,
    viewportSize.height,
    viewportSize.width,
    zoom,
  ]);

  const requestZoomToContent = (
    nextZoomValue: number,
    contentX: number,
    contentY: number,
    viewportX: number,
    viewportY: number,
  ) => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const nextZoom = clampExecutionGraphZoom(nextZoomValue);
    if (nextZoom === zoomRef.current) {
      if (pendingZoomRef.current?.zoom === nextZoom) {
        pendingZoomRef.current = {
          contentX,
          contentY,
          viewportX,
          viewportY,
          zoom: nextZoom,
        };
      } else {
        viewport.scrollLeft = panPaddingX + contentX * nextZoom - viewportX;
        viewport.scrollTop = panPaddingY + contentY * nextZoom - viewportY;
      }
      return;
    }
    pendingZoomRef.current = {
      contentX,
      contentY,
      viewportX,
      viewportY,
      zoom: nextZoom,
    };
    zoomRef.current = nextZoom;
    setZoom(nextZoom);
  };
  const requestZoomAtViewportPoint = (
    nextZoomValue: number,
    viewportX: number,
    viewportY: number,
  ) => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const nextZoom = clampExecutionGraphZoom(nextZoomValue);
    if (nextZoom === zoomRef.current) {
      return;
    }
    const pendingZoom = pendingZoomRef.current;
    const virtualScrollLeft = pendingZoom?.zoom === zoomRef.current
      ? panPaddingX
        + pendingZoom.contentX * pendingZoom.zoom
        - pendingZoom.viewportX
      : viewport.scrollLeft;
    const virtualScrollTop = pendingZoom?.zoom === zoomRef.current
      ? panPaddingY
        + pendingZoom.contentY * pendingZoom.zoom
        - pendingZoom.viewportY
      : viewport.scrollTop;
    const anchor = resolveExecutionGraphAnchoredScroll({
      currentZoom: zoomRef.current,
      nextZoom,
      panPaddingX,
      panPaddingY,
      scrollLeft: virtualScrollLeft,
      scrollTop: virtualScrollTop,
      viewportX,
      viewportY,
    });
    requestZoomToContent(
      nextZoom,
      anchor.contentX,
      anchor.contentY,
      viewportX,
      viewportY,
    );
  };
  const requestZoomAtViewportCenter = (nextZoom: number) => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    requestZoomAtViewportPoint(
      nextZoom,
      viewport.clientWidth / 2,
      viewport.clientHeight / 2,
    );
  };
  const fitGraph = () => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const nextZoom = resolveExecutionGraphFitZoom({
      contentHeight: layout.height,
      contentWidth: layout.width,
      viewportHeight: viewport.clientHeight,
      viewportWidth: viewport.clientWidth,
    });
    requestZoomToContent(
      nextZoom,
      layout.width / 2,
      layout.height / 2,
      viewport.clientWidth / 2,
      viewport.clientHeight / 2,
    );
  };
  const handleGraphClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressCanvasClickRef.current) {
      suppressCanvasClickRef.current = false;
      return;
    }
    if (isExecutionGraphInteractiveTarget(event.target)) {
      return;
    }
    closeGraphDetails();
  };
  const suppressPanClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressCanvasClickRef.current) {
      return;
    }
    suppressCanvasClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };
  const handlePanStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") {
      return;
    }
    const interactive = isExecutionGraphInteractiveTarget(event.target);
    const mode = event.button === 1
      ? "middle"
      : event.button === 2
      ? "right"
      : event.button === 0 && spacePanRef.current
      ? "space"
      : event.button === 0 && !interactive
      ? "blank"
      : null;
    if (!mode) {
      return;
    }
    if (mode !== "blank") {
      event.preventDefault();
    }
    event.currentTarget.focus({ preventScroll: true });
    panGestureRef.current = {
      mode,
      moved: false,
      pointerId: event.pointerId,
      scrollLeft: event.currentTarget.scrollLeft,
      scrollTop: event.currentTarget.scrollTop,
      startX: event.clientX,
      startY: event.clientY,
    };
    suppressCanvasClickRef.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    setPanning(true);
  };
  const handlePanMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = panGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    if (!gesture.moved && Math.hypot(deltaX, deltaY) >= EXECUTION_GRAPH_PAN_THRESHOLD) {
      gesture.moved = true;
    }
    if (!gesture.moved) {
      return;
    }
    event.preventDefault();
    event.currentTarget.scrollLeft = gesture.scrollLeft - deltaX;
    event.currentTarget.scrollTop = gesture.scrollTop - deltaY;
  };
  const finishPan = (
    event: ReactPointerEvent<HTMLDivElement>,
    cancelled = false,
  ) => {
    const gesture = panGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panGestureRef.current = null;
    setPanning(false);
    if (gesture.moved) {
      suppressCanvasClickRef.current = true;
      window.setTimeout(() => {
        suppressCanvasClickRef.current = false;
      }, 0);
    } else if (gesture.mode !== "blank") {
      suppressCanvasClickRef.current = true;
      window.setTimeout(() => {
        suppressCanvasClickRef.current = false;
      }, 0);
    } else if (!cancelled) {
      closeGraphDetails();
    }
  };
  const handleGraphKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isExecutionGraphTypingTarget(event.target)) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeGraphDetails();
      return;
    }
    if (event.code === "Space") {
      if (event.target !== event.currentTarget) {
        return;
      }
      event.preventDefault();
      spacePanRef.current = true;
      setSpacePanReady(true);
      return;
    }
    const command = event.ctrlKey || event.metaKey;
    if ((event.key === "+" || event.key === "=") && (command || !event.altKey)) {
      event.preventDefault();
      requestZoomAtViewportCenter(
        zoomRef.current + EXECUTION_GRAPH_ZOOM_STEP,
      );
    } else if (event.key === "-" && (command || !event.altKey)) {
      event.preventDefault();
      requestZoomAtViewportCenter(
        zoomRef.current - EXECUTION_GRAPH_ZOOM_STEP,
      );
    } else if (event.key === "0" && command) {
      event.preventDefault();
      requestZoomAtViewportCenter(1);
    } else if (event.key === "1" && event.altKey) {
      event.preventDefault();
      fitGraph();
    } else if (
      ["ArrowDown", "ArrowLeft", "ArrowRight", "ArrowUp"].includes(event.key)
      && !command
      && !event.altKey
    ) {
      event.preventDefault();
      const viewport = event.currentTarget;
      const distance = event.shiftKey ? 120 : 48;
      viewport.scrollBy({
        left: event.key === "ArrowLeft"
          ? -distance
          : event.key === "ArrowRight"
          ? distance
          : 0,
        top: event.key === "ArrowUp"
          ? -distance
          : event.key === "ArrowDown"
          ? distance
          : 0,
      });
    }
  };
  const releaseSpacePan = () => {
    spacePanRef.current = false;
    setSpacePanReady(false);
  };
  const handleGraphKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.code === "Space") {
      releaseSpacePan();
    }
  };
  const handlePinchStart = (event: ReactTouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 2) {
      return;
    }
    const viewport = event.currentTarget;
    const bounds = viewport.getBoundingClientRect();
    const [first, second] = [event.touches[0], event.touches[1]];
    const viewportX = (first.clientX + second.clientX) / 2 - bounds.left;
    const viewportY = (first.clientY + second.clientY) / 2 - bounds.top;
    const anchor = resolveExecutionGraphAnchoredScroll({
      currentZoom: zoomRef.current,
      nextZoom: zoomRef.current,
      panPaddingX,
      panPaddingY,
      scrollLeft: viewport.scrollLeft,
      scrollTop: viewport.scrollTop,
      viewportX,
      viewportY,
    });
    pinchGestureRef.current = {
      contentX: anchor.contentX,
      contentY: anchor.contentY,
      initialDistance: Math.hypot(
        first.clientX - second.clientX,
        first.clientY - second.clientY,
      ),
      initialZoom: zoomRef.current,
    };
    event.preventDefault();
  };
  const handlePinchMove = (event: ReactTouchEvent<HTMLDivElement>) => {
    const gesture = pinchGestureRef.current;
    if (!gesture || event.touches.length !== 2 || gesture.initialDistance <= 0) {
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const [first, second] = [event.touches[0], event.touches[1]];
    requestZoomToContent(
      gesture.initialZoom * (
        Math.hypot(
          first.clientX - second.clientX,
          first.clientY - second.clientY,
        ) / gesture.initialDistance
      ),
      gesture.contentX,
      gesture.contentY,
      (first.clientX + second.clientX) / 2 - bounds.left,
      (first.clientY + second.clientY) / 2 - bounds.top,
    );
    event.preventDefault();
  };
  const finishPinch = (event: ReactTouchEvent<HTMLDivElement>) => {
    if (event.touches.length < 2) {
      pinchGestureRef.current = null;
    }
  };
  const viewportHandlers = {
    onAuxClick: (event) => {
      if (event.button === 1) {
        event.preventDefault();
      }
    },
    onBlurCapture: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        releaseSpacePan();
      }
    },
    onClick: handleGraphClick,
    onClickCapture: suppressPanClick,
    onContextMenu: (event) => event.preventDefault(),
    onDoubleClick: (event) => {
      if (isExecutionGraphInteractiveTarget(event.target)) {
        return;
      }
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      requestZoomAtViewportPoint(
        zoomRef.current + EXECUTION_GRAPH_ZOOM_STEP * 2,
        event.clientX - bounds.left,
        event.clientY - bounds.top,
      );
    },
    onPointerCancel: (event) => finishPan(event, true),
    onPointerDown: handlePanStart,
    onLostPointerCapture: () => {
      if (panGestureRef.current) {
        panGestureRef.current = null;
        setPanning(false);
      }
    },
    onPointerMove: handlePanMove,
    onPointerUp: finishPan,
    onKeyDown: handleGraphKeyDown,
    onKeyUp: handleGraphKeyUp,
    onTouchCancel: finishPinch,
    onTouchEnd: finishPinch,
    onTouchMove: handlePinchMove,
    onTouchStart: handlePinchStart,
    onWheel: (event) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const bounds = event.currentTarget.getBoundingClientRect();
        const deltaY = event.deltaY * (event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
          ? event.currentTarget.clientHeight
          : 1);
        requestZoomAtViewportPoint(
          resolveExecutionGraphWheelZoom(zoomRef.current, deltaY),
          event.clientX - bounds.left,
          event.clientY - bounds.top,
        );
        return;
      }
      if (event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        event.currentTarget.scrollLeft += event.deltaY;
      }
    },
  } satisfies HTMLAttributes<HTMLDivElement>;

  return {
    fitGraph,
    panning,
    panPaddingX,
    panPaddingY,
    requestZoomAtViewportCenter,
    setViewportScroll,
    spacePanReady,
    viewportHandlers,
    viewportScroll,
    zoom,
    zoomRef,
  };
}
