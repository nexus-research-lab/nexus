/**
 * INPUT: 空会话中央头像的挂载/卸载与顶栏头像的挂载，均以 exact conversation ID 标识。
 * OUTPUT: 顶栏是否应让位给中央头像，以及首条输入后从中央位置飞入顶栏的 FLIP 动画。
 * POS: DM 空态与 DM Header 之间唯一的头像交接协议；只持有易失 UI 状态，不读取业务资源。
 */
"use client";

import { type RefObject, useLayoutEffect, useSyncExternalStore } from "react";

interface Departure {
  conversationId: string;
  rect: DOMRect;
  at: number;
}

const HANDOFF_WINDOW_MS = 1000;
const FLIGHT_DURATION_MS = 460;
const FLIGHT_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

const staged = new Map<string, number>();
const listeners = new Set<() => void>();
let lastDeparture: Departure | null = null;

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 空会话中央头像在场时登记；卸载时记录位置供顶栏头像接力。 */
export function useStageIdentityAvatar(
  conversationId: string | null | undefined,
  ref: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    if (!conversationId) return undefined;
    const element = ref.current;
    staged.set(conversationId, (staged.get(conversationId) ?? 0) + 1);
    emit();
    return () => {
      // 布局清理先于 DOM 移除执行，此时还能读到中央头像的最终位置。
      const rect = element?.getBoundingClientRect();
      lastDeparture = rect && rect.width > 0
        ? { conversationId, rect, at: performance.now() }
        : null;
      const count = (staged.get(conversationId) ?? 1) - 1;
      if (count > 0) staged.set(conversationId, count);
      else staged.delete(conversationId);
      emit();
    };
  }, [conversationId, ref]);
}

/** 中央头像在场时顶栏不再重复显示同一身份。 */
export function useIdentityAvatarStaged(conversationId: string | null | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => Boolean(conversationId && staged.has(conversationId)),
    () => false,
  );
}

/** 顶栏头像挂载时，若同一会话的中央头像刚刚离场，则从那里飞入。 */
export function useIdentityAvatarArrival(
  conversationId: string | null | undefined,
  ref: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    const departure = lastDeparture;
    const element = ref.current;
    if (!conversationId || !departure || !element) return;
    if (departure.conversationId !== conversationId) return;
    if (performance.now() - departure.at > HANDOFF_WINDOW_MS) return;
    lastDeparture = null;
    if (prefersReducedMotion() || typeof element.animate !== "function") return;
    const target = element.getBoundingClientRect();
    if (target.width <= 0) return;
    const scale = departure.rect.width / target.width;
    const dx = departure.rect.left - target.left;
    const dy = departure.rect.top - target.top;
    element.animate(
      [
        { transformOrigin: "0 0", transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
        { transformOrigin: "0 0", transform: "none" },
      ],
      { duration: FLIGHT_DURATION_MS, easing: FLIGHT_EASING },
    );
  }, [conversationId, ref]);
}
