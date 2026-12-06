// INPUT: 模态根、初始焦点、关闭动作、启用状态与非输入法键盘事件。
// OUTPUT: 模态栈注册、引用计数滚动锁、nested 退暗标记、焦点计算、键盘动作判定与 React 模态生命周期。
// POS: Dialog 模态运行时与行为适配；浮层父子关系和关闭仲裁由 Overlay runtime 负责。
"use client";

import { type RefObject, useEffect, useRef } from "react";
import { isImeKeyboardEvent } from "@/shared/lib/browser/dom-helpers";
import { getTabbableElements } from "@/shared/lib/browser/dom-helpers";
import { OPEN_OVERLAY_SELECTOR } from "@/shared/ui/overlay/overlay-contract";
import {
  registerModalOverlayScope,
  unregisterModalOverlayScope,
} from "@/shared/ui/overlay/overlay-dismissal-runtime";

// ── Modal Stack & Scroll Lock Runtime ──────────────────────────────────────

const dialogStack: symbol[] = [];
const dialogRoots = new Map<symbol, HTMLElement>();
let scrollLockCount = 0;
let bodyOverflowBeforeLock = "";

function lockBodyScroll(): void {
  if (scrollLockCount === 0) {
    bodyOverflowBeforeLock = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  scrollLockCount += 1;
}

function unlockBodyScroll(): void {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = bodyOverflowBeforeLock;
    bodyOverflowBeforeLock = "";
  }
}

/**
 * 被上层模态覆盖的父模态打上 `data-nested-dialog-open` 作为状态钩子；压暗只由栈顶弹窗自己的遮罩负责，
 * 父弹窗不能降 opacity，否则底层页面会透过父弹窗显示出来。
 * 栈顶 DOM 若嵌在父根内部（未经 Portal），虚化父级会连带模糊栈顶，因此只标记不包含栈顶的根。
 */
function syncNestedDialogMarks(): void {
  const topToken = dialogStack.at(-1);
  const topRoot = topToken ? dialogRoots.get(topToken) : undefined;
  for (const [token, root] of dialogRoots) {
    const covered = token !== topToken && topRoot !== undefined && !root.contains(topRoot);
    root.toggleAttribute("data-nested-dialog-open", covered);
  }
}

export function registerDialogModal(root?: HTMLElement | null): symbol {
  const token = Symbol("ui-dialog");
  dialogStack.push(token);
  if (root) {
    registerModalOverlayScope(token, root);
    dialogRoots.set(token, root);
  }
  lockBodyScroll();
  syncNestedDialogMarks();
  return token;
}

export function isTopDialogModal(token: symbol): boolean {
  return dialogStack.at(-1) === token;
}

export function unregisterDialogModal(token: symbol): void {
  const index = dialogStack.lastIndexOf(token);
  if (index < 0) {
    return;
  }

  dialogStack.splice(index, 1);
  dialogRoots.get(token)?.removeAttribute("data-nested-dialog-open");
  dialogRoots.delete(token);
  unregisterModalOverlayScope(token);
  unlockBodyScroll();
  syncNestedDialogMarks();
}

// ── Focus & Keyboard Rules ─────────────────────────────────────────────────

export function getDialogFocusState(
  root: HTMLElement,
  focusable: readonly HTMLElement[],
): { activeIndex: number; focusInside: boolean } {
  const activeElement = document.activeElement;
  if (!(activeElement instanceof HTMLElement)) {
    return { activeIndex: -1, focusInside: false };
  }
  return {
    activeIndex: focusable.indexOf(activeElement),
    focusInside: root.contains(activeElement),
  };
}

export function focusDialogElement(element: HTMLElement | null | undefined): void {
  element?.focus({ preventScroll: true });
}

export type DialogKeyboardAction =
  | "close"
  | "focus-first"
  | "focus-last"
  | "focus-root"
  | "ignore";

interface DialogKeyboardContext {
  activeIndex: number;
  focusInside: boolean;
  focusableCount: number;
  hasOpenOverlay: boolean;
  key: string;
  shiftKey: boolean;
}

interface DialogKeyboardRule {
  action: DialogKeyboardAction;
  matches: (context: DialogKeyboardContext) => boolean;
}

const DIALOG_KEYBOARD_RULES: readonly DialogKeyboardRule[] = [
  {
    action: "close",
    matches: ({ hasOpenOverlay, key }) => key === "Escape" && !hasOpenOverlay,
  },
  {
    action: "focus-root",
    matches: ({ focusableCount, key }) => key === "Tab" && focusableCount === 0,
  },
  {
    action: "focus-last",
    matches: ({ activeIndex, focusInside, key, shiftKey }) => (
      key === "Tab" && shiftKey && (!focusInside || activeIndex <= 0)
    ),
  },
  {
    action: "focus-first",
    matches: ({ activeIndex, focusInside, focusableCount, key, shiftKey }) => (
      key === "Tab"
      && !shiftKey
      && (!focusInside || activeIndex === focusableCount - 1)
    ),
  },
];

export function resolveDialogKeyboardAction(
  context: DialogKeyboardContext,
): DialogKeyboardAction {
  return DIALOG_KEYBOARD_RULES.find((rule) => rule.matches(context))?.action ?? "ignore";
}

// ── React Lifecycle Hook ───────────────────────────────────────────────────

interface DialogModalBehaviorOptions<T extends HTMLElement> {
  enabled?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  onClose?: () => void;
  rootRef: RefObject<T | null>;
}

function hasOpenOverlayControl(root: HTMLElement): boolean {
  return Boolean(root.querySelector(OPEN_OVERLAY_SELECTOR));
}

interface DialogKeyboardActionContext {
  event: KeyboardEvent;
  first: HTMLElement | null;
  last: HTMLElement | null;
  onClose?: () => void;
  root: HTMLElement;
}

type DialogKeyboardActionHandler = (context: DialogKeyboardActionContext) => void;

const DIALOG_KEYBOARD_ACTION_HANDLERS: Record<
  DialogKeyboardAction,
  DialogKeyboardActionHandler
> = {
  close: ({ event, onClose }) => {
    event.preventDefault();
    onClose?.();
  },
  "focus-first": ({ event, first }) => {
    event.preventDefault();
    focusDialogElement(first);
  },
  "focus-last": ({ event, last }) => {
    event.preventDefault();
    focusDialogElement(last);
  },
  "focus-root": ({ event, root }) => {
    event.preventDefault();
    focusDialogElement(root);
  },
  ignore: () => undefined,
};

/** 统一装配模态栈、滚动锁定、初始焦点、焦点循环与焦点恢复。 */
export function useDialogModalBehavior<T extends HTMLElement>({
  enabled = true,
  initialFocusRef,
  onClose,
  rootRef,
}: DialogModalBehaviorOptions<T>) {
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!enabled || typeof document === "undefined") {
      return;
    }

    const token = registerDialogModal(rootRef.current);
    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    const focusTimer = window.setTimeout(() => {
      const root = rootRef.current;
      if (!root || !isTopDialogModal(token)) {
        return;
      }

      // A user or an autofocus control may have already moved focus inside
      // before this deferred callback. Never redirect their ongoing input.
      if (document.activeElement instanceof HTMLElement && document.activeElement !== root && root.contains(document.activeElement)) {
        return;
      }
      const autoFocusTarget =
        initialFocusRef?.current ??
        root.querySelector<HTMLElement>("[data-autofocus='true'], [autofocus]") ??
        getTabbableElements(root)[0] ??
        root;
      focusDialogElement(autoFocusTarget);
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || !isTopDialogModal(token) || event.defaultPrevented || isImeKeyboardEvent(event)) {
        return;
      }

      const focusable = getTabbableElements(root);
      const focusState = getDialogFocusState(root, focusable);
      const action = resolveDialogKeyboardAction({
        ...focusState,
        focusableCount: focusable.length,
        hasOpenOverlay: hasOpenOverlayControl(root),
        key: event.key,
        shiftKey: event.shiftKey,
      });
      DIALOG_KEYBOARD_ACTION_HANDLERS[action]({
        event,
        first: focusable[0] ?? null,
        last: focusable.at(-1) ?? null,
        onClose: onCloseRef.current,
        root,
      });
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      unregisterDialogModal(token);

      if (previousFocus?.isConnected) {
        focusDialogElement(previousFocus);
      }
    };
  }, [enabled, initialFocusRef, rootRef]);
}
