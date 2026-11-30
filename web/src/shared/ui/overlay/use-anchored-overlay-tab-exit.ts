// INPUT: 已定位的锚定浮层根、真实触发器、关闭命令与退出范围。
// OUTPUT: Tab 在浮层边界（或任意位置）关闭浮层、归还触发器并续接相邻控件。
// POS: 非模态锚定浮层的唯一 Tab 退出协议；初始焦点、Escape 与外部点击仍归调用方和 anchored overlay layer。

import { useEffect, type RefObject } from "react";
import { getTabbableElements } from "@/shared/lib/browser/focus-navigation";
import { isImeKeyboardEvent } from "@/shared/lib/browser/ime-keyboard-event";
import { focusAfterAnchoredOverlayExit } from "./overlay-focus-navigation";

export interface AnchoredOverlayTabExitOptions {
  /** 浮层已挂载且完成定位；未定位时不注册，避免抢走尚未出现的焦点。 */
  active: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  overlayRef: RefObject<HTMLElement | null>;
  /** `boundary` 只在首尾可聚焦项（或根自身）退出；`anywhere` 供只读详情任意位置退出。 */
  scope?: "anywhere" | "boundary";
}

export function useAnchoredOverlayTabExit({
  active,
  anchorRef,
  onClose,
  overlayRef,
  scope = "boundary",
}: AnchoredOverlayTabExitOptions): void {
  useEffect(() => {
    const root = overlayRef.current;
    if (!active || !root) return;
    const handleTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented || isImeKeyboardEvent(event)) return;
      if (scope === "boundary") {
        const elements = getTabbableElements(root);
        const boundary = event.shiftKey ? elements[0] : elements.at(-1);
        const current = document.activeElement;
        if (elements.length && current !== boundary && current !== root) return;
      }
      event.preventDefault();
      event.stopPropagation();
      onClose();
      anchorRef.current?.focus();
      focusAfterAnchoredOverlayExit([root], event.shiftKey);
    };
    root.addEventListener("keydown", handleTab);
    return () => root.removeEventListener("keydown", handleTab);
  }, [active, anchorRef, onClose, overlayRef, scope]);
}
