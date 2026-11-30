// INPUT: Memory Agent/文档作用域对象与按作用域键创建初始状态的函数。
// OUTPUT: 当前作用域状态、只写回发起作用域的原子提交与最新作用域引用。
// POS: Agent 记忆目录与文档状态共用的作用域边界；提交协议复用共享作用域快照。
import { useRef } from "react";

import {
  type ScopedSnapshot,
  type ScopedSnapshotCommit,
  useScopedSnapshot,
} from "@/shared/lib/react/use-scoped-snapshot";

export interface ScopedMemoryScope {
  key: string;
}

export type ScopedMemoryState = ScopedSnapshot;

export interface ScopedMemoryScopeRef<Scope extends ScopedMemoryScope> {
  current: Scope;
}

export type ScopedMemoryCommit<State extends ScopedMemoryState> = ScopedSnapshotCommit<State>;

/**
 * Memory 请求可能跨越 Agent 或文档切换；提交入口同时校验渲染作用域和更新时作用域，
 * 避免旧异步结果在 React 排队更新期间写入新页面。`scopeRef` 额外暴露完整作用域对象，
 * 供命令在异步阶段之间比对 Agent/文档身份。
 */
export function useScopedMemoryState<
  Scope extends ScopedMemoryScope,
  State extends ScopedMemoryState,
>(
  scope: Scope,
  createState: (scopeKey: string) => State,
): {
  commit: ScopedMemoryCommit<State>;
  scopeRef: ScopedMemoryScopeRef<Scope>;
  state: State;
} {
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const { commit, snapshot } = useScopedSnapshot(scope.key, createState);
  return { commit, scopeRef, state: snapshot };
}
