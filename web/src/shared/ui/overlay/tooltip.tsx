// INPUT: 单个可聚焦触发器、短标签、可选快捷键与锚定方向。
// OUTPUT: 具延迟 hover、即时 focus、仅关联实际可见提示的 ARIA 与 Portal 定位且不移动焦点的共享提示；自动方向避开原生视图占位区。
// POS: Tooltip primitive；不承担业务点击动作或长内容 Popover。
"use client";

import {
  cloneElement,
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { cn } from "@/shared/ui/class-name";

import { useAnchoredOverlayLayer } from "./anchored-overlay-layer";
import {
  resolveAnchoredOverlayPosition,
  type UiAnchoredOverlayPlacement,
  type UiAnchoredOverlayPosition,
} from "./anchored-overlay-model";
import { NATIVE_SURFACE_SELECTOR, OPEN_OVERLAY_DATA_ATTRIBUTES } from "./overlay-contract";
import { ANCHORED_OVERLAY_MOTION_CLASS_NAME } from "./overlay-contract";

interface TooltipTriggerProps {
  "aria-describedby"?: string;
}

interface UiTooltipProps {
  children: ReactElement<TooltipTriggerProps>;
  label?: string | null;
  placement?: UiAnchoredOverlayPlacement;
  shortcut?: string;
  openOnFocus?: boolean;
}

const TOOLTIP_OPEN_DELAY_MS = 260;

// 原生视图盖在 DOM 之上，提示落进它的矩形就会被完全遮住。
function overlapsNativeSurface(position: UiAnchoredOverlayPosition, height: number): boolean {
  if (typeof document === "undefined") return false;
  const top = position.top ?? window.innerHeight - (position.bottom ?? 0) - height;
  const bottom = top + height;
  const right = position.left + position.width;
  for (const surface of document.querySelectorAll<HTMLElement>(NATIVE_SURFACE_SELECTOR)) {
    const rect = surface.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (position.left < rect.right && right > rect.left && top < rect.bottom && bottom > rect.top) return true;
  }
  return false;
}

export function UiTooltip({
  children,
  label,
  placement = "auto",
  shortcut,
  openOnFocus = true,
}: UiTooltipProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const measuredSizeRef = useRef({ height: 40, width: 0 });
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const tooltipLabel = label?.trim() ?? "";
  const visible = isOpen && Boolean(tooltipLabel);
  const clearOpenTimer = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
  }, []);
  const close = useCallback(() => {
    clearOpenTimer();
    setIsOpen(false);
  }, [clearOpenTimer]);
  const openNow = useCallback(() => {
    clearOpenTimer();
    const trigger = anchorRef.current?.firstElementChild;
    if (!tooltipLabel || !trigger) return;
    // 已完整显示的文字不重复提示；截断内容与额外说明仍可查看。
    const text = trigger.textContent?.replace(/\s+/g, " ").trim();
    const clipped = [trigger, ...trigger.querySelectorAll("*")].some((element) =>
      element.clientWidth > 0 && (element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight));
    if (text === tooltipLabel.replace(/\s+/g, " ") && !clipped && !trigger.querySelector(".sr-only")) return;
    setIsOpen(true);
  }, [clearOpenTimer, tooltipLabel]);
  const scheduleOpen = useCallback(() => {
    clearOpenTimer();
    openTimerRef.current = setTimeout(openNow, TOOLTIP_OPEN_DELAY_MS);
  }, [clearOpenTimer, openNow]);
  const estimatePosition = useCallback(
    (container: HTMLSpanElement) => {
      const anchor = container.firstElementChild instanceof HTMLElement
        ? container.firstElementChild
        : container;
      const { height, width } = measuredSizeRef.current;
      const resolve = (direction: UiAnchoredOverlayPlacement) => resolveAnchoredOverlayPosition({
        align: "center",
        anchor,
        estimatedHeight: height,
        gap: 8,
        maxHeight: height,
        minHeight: Math.min(40, height),
        minWidth: width,
        placement: direction,
      });
      const position = resolve(placement);
      if (placement !== "auto" || !overlapsNativeSurface(position, height)) return position;
      // 自动方向落进原生视图时翻到另一侧；两侧都被遮住则保留原结果，不做更多猜测。
      const flipped = resolve(position.placement === "bottom" ? "top" : "bottom");
      return overlapsNativeSurface(flipped, height) ? position : flipped;
    },
    [placement],
  );
  const {
    overlayId,
    overlayPosition,
    overlayRef,
    overlayStyle,
    portalContainer,
    updateOverlayPosition,
  } = useAnchoredOverlayLayer({
    anchorRef,
    disabled: !tooltipLabel,
    estimatePosition,
    isOpen: visible,
    onClose: close,
    restoreFocus: false,
  });

  useEffect(() => clearOpenTimer, [clearOpenTimer]);
  useLayoutEffect(() => {
    if (!isOpen || !overlayRef.current) {
      return;
    }
    measuredSizeRef.current = {
      height: overlayRef.current.offsetHeight,
      width: overlayRef.current.offsetWidth,
    };
    updateOverlayPosition();
  }, [isOpen, overlayRef, shortcut, tooltipLabel, updateOverlayPosition]);

  const describedBy = [
    children.props["aria-describedby"],
    visible && portalContainer ? overlayId : null,
  ].filter(Boolean).join(" ") || undefined;

  return (
    <>
      <span
        ref={anchorRef}
        className="contents"
        data-ui-tooltip-trigger={tooltipLabel ? "true" : undefined}
        onBlurCapture={close}
        onFocusCapture={(event) => {
          if (openOnFocus && event.target.closest('[data-ui-tooltip-trigger="true"]') === anchorRef.current) openNow();
        }}
        onMouseEnter={(event) => {
          if (event.target instanceof Element && event.target.closest('[data-ui-tooltip-trigger="true"]') === anchorRef.current) scheduleOpen();
        }}
        onMouseLeave={close}
        onPointerDownCapture={close}
      >
        {cloneElement(children, { "aria-describedby": describedBy })}
      </span>
      {visible && portalContainer
        ? createPortal(
            <div
              ref={overlayRef}
              className={cn(
                "ui-tooltip pointer-events-none fixed left-0 top-0 ui-layer-tooltip flex w-max max-w-[calc(100vw-24px)] items-center gap-2",
                ANCHORED_OVERLAY_MOTION_CLASS_NAME,
              )}
              data-placement={overlayPosition?.placement ?? placement}
              id={overlayId}
              role="tooltip"
              style={{
                ...overlayStyle,
                maxHeight: "min(160px, calc(100vh - 24px))",
                width: "max-content",
              }}
              {...OPEN_OVERLAY_DATA_ATTRIBUTES}
            >
              <span className="min-w-0 break-words">{tooltipLabel}</span>
              {shortcut ? <kbd className="shrink-0">{shortcut}</kbd> : null}
            </div>,
            portalContainer,
          )
        : null}
    </>
  );
}
