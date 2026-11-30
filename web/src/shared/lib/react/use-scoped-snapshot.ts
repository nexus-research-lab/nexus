// INPUT: 当前作用域键与按作用域创建初始快照的函数。
// OUTPUT: 当前作用域快照、只写回发起作用域的原子提交，以及作用域/挂载判定。
// POS: 异步结果跨作用域切换时的通用快照边界；不维护请求代次，不解释业务状态。
"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface ScopedSnapshot {
  scopeKey: string;
}

export type ScopedSnapshotCommit<Snapshot extends ScopedSnapshot> = (
  expectedScopeKey: string,
  update: (current: Snapshot) => Snapshot,
) => void;

export interface ScopedSnapshotState<Snapshot extends ScopedSnapshot> {
  commit: ScopedSnapshotCommit<Snapshot>;
  /** 仍挂载且当前渲染作用域等于发起作用域。 */
  isCurrentScope: (expectedScopeKey: string) => boolean;
  snapshot: Snapshot;
}

/**
 * 提交同时校验调用时与 React 应用更新时的作用域：旧异步结果在排队期间遇到作用域切换
 * 或卸载都会被丢弃；作用域切换后的首次渲染直接投影新作用域的初始快照。
 */
export function useScopedSnapshot<Snapshot extends ScopedSnapshot>(
  scopeKey: string,
  createSnapshot: (scopeKey: string) => Snapshot,
): ScopedSnapshotState<Snapshot> {
  const mountedRef = useRef(true);
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const createSnapshotRef = useRef(createSnapshot);
  createSnapshotRef.current = createSnapshot;
  const [storedSnapshot, setStoredSnapshot] = useState<Snapshot>(() =>
    createSnapshot(scopeKey),
  );
  const snapshot = storedSnapshot.scopeKey === scopeKey
    ? storedSnapshot
    : createSnapshot(scopeKey);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isCurrentScope = useCallback(
    (expectedScopeKey: string) =>
      mountedRef.current && scopeKeyRef.current === expectedScopeKey,
    [],
  );

  const commit = useCallback<ScopedSnapshotCommit<Snapshot>>((expectedScopeKey, update) => {
    if (!isCurrentScope(expectedScopeKey)) return;
    setStoredSnapshot((current) => {
      if (!isCurrentScope(expectedScopeKey)) return current;
      const scopedSnapshot = current.scopeKey === expectedScopeKey
        ? current
        : createSnapshotRef.current(expectedScopeKey);
      return update(scopedSnapshot);
    });
  }, [isCurrentScope]);

  return { commit, isCurrentScope, snapshot };
}
