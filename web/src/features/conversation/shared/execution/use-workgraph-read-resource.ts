/**
 * INPUT: 资源作用域键、当前可执行的读取动作（不可读时为 null）与访问丢失时的空值。
 * OUTPUT: 作用域切换即重置的值/错误/加载态；迟到响应不得跨请求或作用域写回，访问丢失清空旧值。
 * POS: WorkGraph 历史目录与历史详情共用的只读资源边界；不解释图结构或历史排序。
 */
"use client";

import { useCallback, useEffect, useRef } from "react";

import { getErrorMessage, getResourceFailure } from "@/lib/error-message";
import { useResettableState } from "@/shared/lib/react/use-resettable-state";

export interface WorkGraphReadResource<T> {
  error: string | null;
  isLoading: boolean;
  refresh: () => void;
  value: T;
}

export function useWorkGraphReadResource<T>(
  scope: string | null,
  load: (() => Promise<T>) | null,
  emptyValue: T,
): WorkGraphReadResource<T> {
  const [value, setValue] = useResettableState<T>(emptyValue, scope);
  const [error, setError] = useResettableState<string | null>(null, scope);
  const [isLoading, setLoading] = useResettableState(false, scope);
  const requestRef = useRef(0);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const emptyValueRef = useRef(emptyValue);
  emptyValueRef.current = emptyValue;

  const read = useCallback(async () => {
    if (!load) return;
    const request = ++requestRef.current;
    const current = () => requestRef.current === request && scopeRef.current === scope;
    setLoading(true);
    setError(null);
    try {
      const nextValue = await load();
      if (current()) setValue(nextValue);
    } catch (reason) {
      if (current()) {
        if (getResourceFailure(reason, "").access) setValue(emptyValueRef.current);
        setError(getErrorMessage(reason, "WorkGraph 历史读取失败"));
      }
    } finally {
      if (current()) setLoading(false);
    }
  }, [load, scope, setError, setLoading, setValue]);

  useEffect(() => {
    void read();
    return () => { requestRef.current += 1; };
  }, [read]);

  const refresh = useCallback(() => { void read(); }, [read]);

  return { error, isLoading, refresh, value };
}
