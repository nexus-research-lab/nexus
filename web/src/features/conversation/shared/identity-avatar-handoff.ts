/**
 * INPUT: DM 面板对 exact conversation 是否已有内容的判定、空会话中央头像的卸载位置与顶栏头像的挂载。
 * OUTPUT: 顶栏是否显示头像（只在确认有内容后显示），以及首条输入后从中央位置飞入顶栏的 FLIP 动画。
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

// 已确认有内容的会话；加载中或空会话不在集合里，顶栏不显示头像，避免切换会话时先闪后收。
// 会话一旦有内容就不会回到空态，因此记住结果，再次切回时头像立即在位。
const conversationsWithContent = new Set<string>();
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

/**
 * 由 DM 面板报告会话内容状态：true 为已有消息或待发送输入，false 为确认空会话，null 为仍在加载。
 */
export function useReportConversationContent(
  conversationId: string | null | undefined,
  hasContent: boolean | null,
) {
  useLayoutEffect(() => {
    if (!conversationId || hasContent === null) return;
    if (conversationsWithContent.has(conversationId) === hasContent) return;
    if (hasContent) conversationsWithContent.add(conversationId);
    else conversationsWithContent.delete(conversationId);
    emit();
  }, [conversationId, hasContent]);
}

/** 顶栏只在确认该会话已有内容时显示头像；空会话由中央大头像承担身份。 */
export function useConversationHasContent(conversationId: string | null | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => Boolean(conversationId && conversationsWithContent.has(conversationId)),
    () => false,
  );
}

/** 空会话中央头像卸载时记录位置，供同一会话的顶栏头像接力。 */
export function useRecordIdentityAvatarDeparture(
  conversationId: string | null | undefined,
  ref: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    if (!conversationId) return undefined;
    const element = ref.current;
    return () => {
      // 布局清理先于 DOM 移除执行，此时还能读到中央头像的最终位置。
      const rect = element?.getBoundingClientRect();
      lastDeparture = rect && rect.width > 0
        ? { conversationId, rect, at: performance.now() }
        : null;
    };
  }, [conversationId, ref]);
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
