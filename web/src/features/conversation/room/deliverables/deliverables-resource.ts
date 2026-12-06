/**
 * INPUT: 交付作用域（主窗口或指定项目）、`/main/deliverables` 与 `/projects/:id/deliverables` 客户端、`resource_changed{resource: "deliverables"}` 推送与 owner 代次。
 * OUTPUT: 按作用域隔离的交付列表快照（loading / ready / failed）与单飞重读。
 * POS: 主窗口与项目工作台「产出」面板共用的唯一前端资源；不轮询，旧 owner 的响应一律丢弃。
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

import { listMainDeliverablesApi } from "@/lib/api/conversation/conversation-resources-api";
import { listProjectDeliverablesApi } from "@/lib/api/project/project-api";
import { useAppEventRefresh } from "@/lib/websocket/use-app-event-refresh";
import {
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
  subscribeAuthOwnerScopeGeneration,
} from "@/shared/auth/auth-owner-generation";
import type { DeliveryView } from "@/types/conversation/conversation";
import type { EventMessage } from "@/types/generated/protocol";

export type DeliverablesScope =
  | { kind: "main" }
  | { kind: "project"; projectId: string };

export const MAIN_DELIVERABLES_SCOPE: DeliverablesScope = { kind: "main" };

export interface DeliverablesSnapshot {
  deliveries: readonly DeliveryView[];
  status: "loading" | "ready" | "failed";
}

interface DeliverablesSlot {
  inflight: Promise<void> | null;
  listeners: Set<() => void>;
  rerun: boolean;
  snapshot: DeliverablesSnapshot;
}

const LOADING: DeliverablesSnapshot = Object.freeze({ deliveries: Object.freeze([]), status: "loading" });
const slots = new Map<string, DeliverablesSlot>();
let ownerSubscribed = false;

function scopeKey(scope: DeliverablesScope): string {
  return scope.kind === "project" ? `project:${scope.projectId}` : "main";
}

function getSlot(key: string): DeliverablesSlot {
  let slot = slots.get(key);
  if (!slot) {
    slot = { inflight: null, listeners: new Set(), rerun: false, snapshot: LOADING };
    slots.set(key, slot);
  }
  return slot;
}

function publish(slot: DeliverablesSlot, next: DeliverablesSnapshot): void {
  slot.snapshot = next;
  for (const listener of slot.listeners) listener();
}

function ensureOwnerSubscription(): void {
  if (ownerSubscribed) return;
  ownerSubscribed = true;
  subscribeAuthOwnerScopeGeneration(() => {
    for (const slot of slots.values()) {
      publish(slot, LOADING);
    }
  });
}

function isDeliverablesChangedEvent(event: EventMessage): boolean {
  return event.event_type === "resource_changed" && event.data.resource === "deliverables";
}

/** 重读指定作用域的交付列表；在途时合并为一次尾随读取。失败不清空已显示的列表。 */
export function refreshDeliverables(scope: DeliverablesScope = MAIN_DELIVERABLES_SCOPE): Promise<void> {
  const slot = getSlot(scopeKey(scope));
  if (slot.inflight) {
    slot.rerun = true;
    return slot.inflight;
  }
  const generation = captureAuthOwnerScopeGeneration();
  const run = async (): Promise<void> => {
    do {
      slot.rerun = false;
      try {
        const deliveries = scope.kind === "project"
          ? await listProjectDeliverablesApi(scope.projectId)
          : await listMainDeliverablesApi();
        if (!isAuthOwnerScopeGenerationCurrent(generation)) return;
        publish(slot, { deliveries, status: "ready" });
      } catch {
        if (!isAuthOwnerScopeGenerationCurrent(generation)) return;
        if (slot.snapshot.status === "loading") publish(slot, { deliveries: [], status: "failed" });
      }
    } while (slot.rerun);
  };
  slot.inflight = run().finally(() => {
    slot.inflight = null;
  });
  return slot.inflight;
}

/** 订阅交付列表。`enabled=false`（面板隐藏）时不读推送，重新可见时补读一次。 */
export function useDeliverables(
  enabled: boolean,
  scope: DeliverablesScope = MAIN_DELIVERABLES_SCOPE,
): DeliverablesSnapshot & { reload: () => void } {
  const key = scopeKey(scope);
  const projectId = scope.kind === "project" ? scope.projectId : "";
  const subscribe = useCallback((listener: () => void) => {
    ensureOwnerSubscription();
    const slot = getSlot(key);
    slot.listeners.add(listener);
    return () => {
      slot.listeners.delete(listener);
    };
  }, [key]);
  const getSnapshot = useCallback(() => getSlot(key).snapshot, [key]);
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const refresh = useCallback(() => {
    const target: DeliverablesScope = projectId ? { kind: "project", projectId } : MAIN_DELIVERABLES_SCOPE;
    return refreshDeliverables(target);
  }, [projectId]);
  const reload = useCallback(() => {
    void refresh();
  }, [refresh]);

  const needsLoad = current === LOADING;
  useEffect(() => {
    if (enabled && needsLoad) reload();
  }, [enabled, needsLoad, reload]);
  const wasEnabledRef = useRef(enabled);
  useEffect(() => {
    if (enabled && !wasEnabledRef.current) reload();
    wasEnabledRef.current = enabled;
  }, [enabled, reload]);

  useAppEventRefresh({
    enabled,
    onEvent: isDeliverablesChangedEvent,
    refresh,
  });

  return { ...current, reload };
}
