/**
 * INPUT: 当前 session_key 与历史图 API。
 * OUTPUT: 按需刷新的 exact managed WorkGraph 历史资源。
 * POS: WorkGraph Surface 的历史读取控制器；不读取或修改命名工作图目录，读取防过期复用共享边界。
 */
"use client";

import { useMemo } from "react";

import { getExecutionHistoryApi } from "@/lib/api/conversation/execution-api";
import type { ExecutionSummary } from "@/types/conversation/execution";

import { useWorkGraphReadResource } from "./use-workgraph-read-resource";

export interface WorkGraphHistoryResource {
  error: string | null;
  history: ExecutionSummary[];
  isLoading: boolean;
  isStale: boolean;
  refresh: () => void;
}

const EMPTY_HISTORY: ExecutionSummary[] = [];

export function useWorkGraphHistoryResource(
  sessionKey: string | null,
  enabled: boolean,
): WorkGraphHistoryResource {
  const load = useMemo(
    () => sessionKey && enabled ? () => getExecutionHistoryApi(sessionKey) : null,
    [enabled, sessionKey],
  );
  const { error, isLoading, refresh, value } = useWorkGraphReadResource(sessionKey, load, EMPTY_HISTORY);
  return {
    error,
    history: value,
    isLoading,
    isStale: Boolean(error && value.length > 0),
    refresh,
  };
}
