/**
 * INPUT: 输入壳上方的人工确认卡槽位、当前人工介入 epoch 与 Session 草稿作用域。
 * OUTPUT: 同一权限/问答队列内单调不减的槽位高度，并在最后一个请求完成时原子释放高度负债。
 * POS: Composer 人工确认卡的几何稳定层；内容继续在既有 max-height 内独立滚动。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
} from "react";

const HEIGHT_TOLERANCE_PX = 0.5;
// Mobile browsers emit a burst of visualViewport.resize events while the
// keyboard animates. Re-measuring the interaction surface for every event
// makes the Composer hand its height back to the page one frame at a time.
// Wait for the burst to settle and commit the new intrinsic height once.
const VIEWPORT_RESIZE_SETTLE_MS = 120;

interface ComposerInteractionHeightState {
  minimumHeight: number;
  scopeKey: string;
  wasActive: boolean;
}

interface ComposerInteractionHeightInput {
  active: boolean;
  measuredHeight: number;
  scopeKey: string;
}

export interface ComposerInteractionHeightRevision {
  minimumHeight: number;
  releasing: boolean;
  state: ComposerInteractionHeightState;
}

export function resolveComposerInteractionHeightGuard(
  {
    active,
    measuredHeight,
    scopeKey,
  }: ComposerInteractionHeightInput,
  previous: ComposerInteractionHeightState,
): ComposerInteractionHeightRevision {
  const normalizedHeight = Math.max(0, measuredHeight);
  if (previous.scopeKey !== scopeKey) {
    const minimumHeight = active ? normalizedHeight : 0;
    return {
      minimumHeight,
      releasing: false,
      state: { minimumHeight, scopeKey, wasActive: active },
    };
  }
  if (active) {
    const minimumHeight = previous.wasActive
      ? Math.max(previous.minimumHeight, normalizedHeight)
      : normalizedHeight;
    return {
      minimumHeight,
      releasing: false,
      state: { minimumHeight, scopeKey, wasActive: true },
    };
  }
  return {
    minimumHeight: 0,
    releasing: previous.wasActive
      && previous.minimumHeight > normalizedHeight + HEIGHT_TOLERANCE_PX,
    state: { minimumHeight: 0, scopeKey, wasActive: false },
  };
}

export function useComposerInteractionHeightGuard({
  active,
  elementRef,
  scopeKey,
}: {
  active: boolean;
  elementRef: RefObject<HTMLDivElement | null>;
  scopeKey: string;
}): void {
  const activeRef = useRef(active);
  const guardedElementRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<ComposerInteractionHeightState>({
    minimumHeight: 0,
    scopeKey,
    wasActive: false,
  });
  activeRef.current = active;

  const applyRevision = useCallback((element: HTMLDivElement) => {
    if (stateRef.current.scopeKey !== scopeKey) {
      const previousElement = guardedElementRef.current;
      if (previousElement) {
        clearComposerInteractionHeightStyle(previousElement);
      }
      clearComposerInteractionHeightStyle(element);
      stateRef.current = {
        minimumHeight: 0,
        scopeKey,
        wasActive: false,
      };
    }

    const previous = stateRef.current;
    let measuredHeight = element.getBoundingClientRect().height;
    if (!activeRef.current && previous.wasActive) {
      clearComposerInteractionHeightStyle(element);
      measuredHeight = element.getBoundingClientRect().height;
    }
    const next = resolveComposerInteractionHeightGuard({
      active: activeRef.current,
      measuredHeight,
      scopeKey,
    }, previous);
    stateRef.current = next.state;
    guardedElementRef.current = element;

    if (activeRef.current) {
      element.style.transition = "none";
      element.style.minHeight = `${next.minimumHeight}px`;
      element.dataset.composerInteractionHeightGuard = "active";
      return;
    }
    if (!next.releasing) {
      clearComposerInteractionHeightStyle(element);
      return;
    }

    // 一次性提交 intrinsic 高度，避免 transition 每帧触发外层 viewport 重算。
    clearComposerInteractionHeightStyle(element);
  }, [scopeKey]);

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (element) {
      applyRevision(element);
    }
  }, [active, applyRevision, elementRef]);

  useEffect(() => {
    const element = elementRef.current;
    if (
      !element
      || !active
      || typeof ResizeObserver === "undefined"
    ) {
      return;
    }
    const observer = new ResizeObserver(() => applyRevision(element));
    observer.observe(element);
    return () => observer.disconnect();
  }, [active, applyRevision, elementRef]);

  useEffect(() => {
    if (!active || typeof window === "undefined") {
      return;
    }
    const viewport = window.visualViewport;
    if (!viewport) {
      return;
    }

    let settleTimer: number | null = null;

    const commitViewportResize = () => {
      settleTimer = null;
      const element = elementRef.current;
      if (!element || !activeRef.current) {
        return;
      }
      // The old high-water mark was measured against the previous visual
      // viewport. Clear it before measuring again so a soft keyboard or
      // orientation change cannot keep an oversized interaction surface.
      clearComposerInteractionHeightStyle(element);
      stateRef.current = {
        minimumHeight: 0,
        scopeKey,
        wasActive: false,
      };
      applyRevision(element);
    };

    const resetForViewportResize = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
      }
      settleTimer = window.setTimeout(
        commitViewportResize,
        VIEWPORT_RESIZE_SETTLE_MS,
      );
    };

    viewport.addEventListener("resize", resetForViewportResize);
    return () => {
      viewport.removeEventListener("resize", resetForViewportResize);
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
      }
    };
  }, [active, applyRevision, elementRef, scopeKey]);

  useEffect(() => () => {
    const element = guardedElementRef.current;
    if (element) {
      clearComposerInteractionHeightStyle(element);
    }
  }, []);
}

function clearComposerInteractionHeightStyle(element: HTMLDivElement): void {
  element.style.removeProperty("min-height");
  element.style.removeProperty("transition");
  delete element.dataset.composerInteractionHeightGuard;
}
