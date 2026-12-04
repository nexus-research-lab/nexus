/**
 * INPUT: `/main/deliverables` 客户端、`resource_changed{resource: "deliverables"}` 推送与 owner 代次。
 * OUTPUT: 主窗口交付列表快照（loading / ready / failed）与单飞重读。
 * POS: 「产出」面板的唯一前端资源；不轮询，旧 owner 的响应一律丢弃。
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

import { listMainDeliverablesApi } from "@/lib/api/conversation/conversation-resources-api";
import { useAppEventRefresh } from "@/lib/websocket/use-app-event-refresh";
import {
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
  subscribeAuthOwnerScopeGeneration,
} from "@/shared/auth/auth-owner-generation";
import type { DeliveryView } from "@/types/conversation/conversation";
import type { EventMessage } from "@/types/generated/protocol";

export interface DeliverablesSnapshot {
  deliveries: readonly DeliveryView[];
  status: "loading" | "ready" | "failed";
}

const LOADING: DeliverablesSnapshot = Object.freeze({ deliveries: Object.freeze([]), status: "loading" });
const listeners = new Set<() => void>();
let snapshot: DeliverablesSnapshot = LOADING;
let inflight: Promise<void> | null = null;
let rerun = false;
let ownerSubscribed = false;

function publish(next: DeliverablesSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function ensureOwnerSubscription(): void {
  if (ownerSubscribed) return;
  ownerSubscribed = true;
  subscribeAuthOwnerScopeGeneration(() => publish(LOADING));
}

function isDeliverablesChangedEvent(event: EventMessage): boolean {
  return event.event_type === "resource_changed" && event.data.resource === "deliverables";
}

/** 重读交付列表；在途时合并为一次尾随读取。失败不清空已显示的列表。 */
export function refreshDeliverables(): Promise<void> {
  if (inflight) {
    rerun = true;
    return inflight;
  }
  const generation = captureAuthOwnerScopeGeneration();
  const run = async (): Promise<void> => {
    do {
      rerun = false;
      try {
        const deliveries = await listMainDeliverablesApi();
        if (!isAuthOwnerScopeGenerationCurrent(generation)) return;
        publish({ deliveries, status: "ready" });
      } catch {
        if (!isAuthOwnerScopeGenerationCurrent(generation)) return;
        if (snapshot.status === "loading") publish({ deliveries: [], status: "failed" });
      }
    } while (rerun);
  };
  inflight = run().finally(() => {
    inflight = null;
  });
  return inflight;
}

function subscribe(listener: () => void): () => void {
  ensureOwnerSubscription();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): DeliverablesSnapshot {
  return snapshot;
}

/** 订阅交付列表。`enabled=false`（面板隐藏）时不读推送，重新可见时补读一次。 */
export function useDeliverables(enabled: boolean): DeliverablesSnapshot & { reload: () => void } {
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const reload = useCallback(() => {
    void refreshDeliverables();
  }, []);

  const needsLoad = current === LOADING;
  useEffect(() => {
    if (enabled && needsLoad) void refreshDeliverables();
  }, [enabled, needsLoad]);
  const wasEnabledRef = useRef(enabled);
  useEffect(() => {
    if (enabled && !wasEnabledRef.current) void refreshDeliverables();
    wasEnabledRef.current = enabled;
  }, [enabled]);

  useAppEventRefresh({
    enabled,
    onEvent: isDeliverablesChangedEvent,
    refresh: refreshDeliverables,
  });

  return { ...current, reload };
}
