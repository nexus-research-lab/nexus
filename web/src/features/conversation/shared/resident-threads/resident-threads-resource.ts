/**
 * INPUT: 线程作用域、`/main/threads` 与 `/projects/{id}/threads` 客户端、`resource_changed{resource: "threads"}` 推送与 owner 代次。
 * OUTPUT: 按作用域共享的线程列表快照（loading / ready / failed）、单飞重读，以及收尾、新建命令。
 * POS: 常驻线程的唯一前端资源；任务面板、流内任务卡与入口圆点同读一份快照，不轮询，旧 owner 的响应一律丢弃。
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

import { closeThreadApi, listThreadsApi, startMainThreadApi } from "@/lib/api/conversation/thread-api";
import { useAppEventRefresh } from "@/lib/websocket/use-app-event-refresh";
import {
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
  subscribeAuthOwnerScopeGeneration,
} from "@/shared/auth/auth-owner-generation";
import type {
  MainThreadStartInput,
  ThreadOutcome,
  ThreadScope,
  ThreadView,
} from "@/types/conversation/thread";

import { isThreadsChangedEvent, threadScopeKey } from "./resident-thread-model";

export interface ResidentThreadsSnapshot {
  status: "loading" | "ready" | "failed";
  threads: readonly ThreadView[];
}

interface Entry {
  inflight: Promise<void> | null;
  key: string;
  /** 在途读取期间又失效时只补读一次。 */
  rerun: boolean;
  snapshot: ResidentThreadsSnapshot;
}

const LOADING: ResidentThreadsSnapshot = Object.freeze({ status: "loading", threads: Object.freeze([]) });
const entries = new Map<string, Entry>();
// 订阅者按作用域键独立保存：owner 切换清空快照后，存活的订阅者仍能收到新 owner 的结果。
const listenersByKey = new Map<string, Set<() => void>>();
let ownerSubscribed = false;

function entryOf(scope: ThreadScope): Entry {
  ensureOwnerSubscription();
  const key = threadScopeKey(scope);
  let entry = entries.get(key);
  if (!entry) {
    entry = { inflight: null, key, rerun: false, snapshot: LOADING };
    entries.set(key, entry);
  }
  return entry;
}

// 切换账号时清空全部作用域，存活的订阅者回到加载态并按新 owner 重读。
function ensureOwnerSubscription(): void {
  if (ownerSubscribed) return;
  ownerSubscribed = true;
  subscribeAuthOwnerScopeGeneration(() => {
    entries.clear();
    for (const listeners of listenersByKey.values()) {
      for (const listener of listeners) listener();
    }
  });
}

function publish(entry: Entry, snapshot: ResidentThreadsSnapshot): void {
  entry.snapshot = snapshot;
  for (const listener of listenersByKey.get(entry.key) ?? []) listener();
}

/** 重读一个作用域；在途时合并为一次尾随读取。失败不清空已显示的列表。 */
export function refreshResidentThreads(scope: ThreadScope): Promise<void> {
  const entry = entryOf(scope);
  if (entry.inflight) {
    entry.rerun = true;
    return entry.inflight;
  }
  const generation = captureAuthOwnerScopeGeneration();
  const run = async (): Promise<void> => {
    do {
      entry.rerun = false;
      try {
        const threads = await listThreadsApi(scope);
        if (!isAuthOwnerScopeGenerationCurrent(generation)) return;
        publish(entry, { status: "ready", threads });
      } catch {
        if (!isAuthOwnerScopeGenerationCurrent(generation)) return;
        if (entry.snapshot.status === "loading") publish(entry, { status: "failed", threads: [] });
      }
    } while (entry.rerun);
  };
  entry.inflight = run().finally(() => {
    entry.inflight = null;
  });
  return entry.inflight;
}

function replaceThread(scope: ThreadScope, updated: ThreadView): void {
  const entry = entryOf(scope);
  const exists = entry.snapshot.threads.some((thread) => thread.thread_id === updated.thread_id);
  publish(entry, {
    status: "ready",
    threads: exists
      ? entry.snapshot.threads.map((thread) => (thread.thread_id === updated.thread_id ? updated : thread))
      : [...entry.snapshot.threads, updated],
  });
}

export async function closeResidentThread(scope: ThreadScope, threadId: string, outcome: ThreadOutcome): Promise<void> {
  const generation = captureAuthOwnerScopeGeneration();
  const updated = await closeThreadApi(scope, threadId, outcome);
  if (isAuthOwnerScopeGenerationCurrent(generation)) replaceThread(scope, updated);
}

export async function startMainResidentThread(input: MainThreadStartInput): Promise<ThreadView> {
  const generation = captureAuthOwnerScopeGeneration();
  const created = await startMainThreadApi(input);
  if (isAuthOwnerScopeGenerationCurrent(generation)) replaceThread({ kind: "main" }, created);
  return created;
}

/**
 * 订阅一个作用域的线程快照。首个订阅者触发读取；`enabled=false`（面板隐藏）时不读推送，
 * 重新可见时补读一次，补上隐藏期间错过的变化。
 */
export function useResidentThreads(scope: ThreadScope | null, enabled = true): ResidentThreadsSnapshot & { reload: () => void } {
  const key = scope ? threadScopeKey(scope) : null;
  const subscribe = useCallback((listener: () => void) => {
    if (!key) return () => undefined;
    const listeners = listenersByKey.get(key) ?? new Set<() => void>();
    listenersByKey.set(key, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) listenersByKey.delete(key);
    };
  }, [key]);
  // scope 对象每次渲染都可能是新的，身份由 key 决定。
  const getSnapshot = useCallback(
    () => (scope ? entryOf(scope).snapshot : LOADING),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const reload = useCallback(() => {
    if (scope) void refreshResidentThreads(scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // 快照还在加载（首次订阅、owner 切换后）时读一次；面板从隐藏切回可见时补读隐藏期间错过的变化。
  const needsLoad = snapshot === LOADING;
  useEffect(() => {
    if (scope && enabled && needsLoad) void refreshResidentThreads(scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, needsLoad]);
  const wasEnabledRef = useRef(enabled);
  useEffect(() => {
    if (scope && enabled && !wasEnabledRef.current) void refreshResidentThreads(scope);
    wasEnabledRef.current = enabled;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  useAppEventRefresh({
    enabled: Boolean(scope) && enabled,
    onEvent: (event) => (scope ? isThreadsChangedEvent(event, scope) : false),
    refresh: () => (scope ? refreshResidentThreads(scope) : Promise.resolve()),
  });

  return { ...snapshot, reload };
}
