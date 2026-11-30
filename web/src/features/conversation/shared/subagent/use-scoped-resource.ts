// INPUT: 子智能体来源/任务作用域键与初始快照工厂。
// OUTPUT: 作用域快照、原子提交，以及只在原作用域与最新代次成立的请求判定。
// POS: 子智能体列表和线程共用的资源边界；快照提交复用共享作用域快照，只追加请求代次。
"use client";

import { useCallback, useEffect, useRef } from "react";

import {
  type ScopedSnapshot,
  type ScopedSnapshotCommit,
  useScopedSnapshot,
} from "@/shared/lib/react/use-scoped-snapshot";

interface ScopedResource<Snapshot extends ScopedSnapshot> {
  beginRequest: (expectedScopeKey: string) => number | null;
  commit: ScopedSnapshotCommit<Snapshot>;
  invalidateRequests: () => void;
  isCurrentRequest: (expectedScopeKey: string, requestId: number) => boolean;
  snapshot: Snapshot;
}

/**
 * 子智能体列表和线程都依赖同一条异步边界：结果只能写回发起请求时的作用域。
 * 该 Hook 只维护作用域与请求代次，不解释任何任务业务状态。
 */
export function useScopedResource<Snapshot extends ScopedSnapshot>(
  scopeKey: string,
  createSnapshot: (scopeKey: string) => Snapshot,
): ScopedResource<Snapshot> {
  const { commit, isCurrentScope, snapshot } = useScopedSnapshot(scopeKey, createSnapshot);
  const requestSequenceRef = useRef(0);

  useEffect(() => () => {
    requestSequenceRef.current += 1;
  }, []);

  const beginRequest = useCallback((expectedScopeKey: string) => {
    if (!isCurrentScope(expectedScopeKey)) return null;
    requestSequenceRef.current += 1;
    return requestSequenceRef.current;
  }, [isCurrentScope]);

  const invalidateRequests = useCallback(() => {
    requestSequenceRef.current += 1;
  }, []);

  const isCurrentRequest = useCallback((
    expectedScopeKey: string,
    requestId: number,
  ) => isCurrentScope(expectedScopeKey)
    && requestSequenceRef.current === requestId, [isCurrentScope]);

  return {
    beginRequest,
    commit,
    invalidateRequests,
    isCurrentRequest,
    snapshot,
  };
}
