// INPUT: 当前 Agent 与共享按目录缓存的文件 Store。
// OUTPUT: 精确作用域的懒加载目录资源、单目录按需展开与可关闭的读取失败反馈。
// POS: 目录读取 owner；首次只加载根目录一层，展开子目录时按需拉取，不触发全仓递归。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useWorkspaceFilesStore } from "@/store/workspace-files";
import type { WorkspaceFileEntry } from "@/types/agent/agent";

const EMPTY_FILES: WorkspaceFileEntry[] = [];
const EMPTY_DIRS: Record<string, { truncated: boolean }> = {};
const EMPTY_LOADING_DIRS: Record<string, boolean> = {};

interface WorkspaceFilesResourceState {
  scopeKey: string;
  hasError: boolean;
  errorDismissed: boolean;
  isLoading: boolean;
}

export function useWorkspaceFilesResource(agentId: string) {
  const files = useWorkspaceFilesStore(
    (state) => state.files_by_agent[agentId] ?? EMPTY_FILES,
  );
  const dirsRecord = useWorkspaceFilesStore(
    (state) => state.dirs_by_agent[agentId] ?? EMPTY_DIRS,
  );
  const loadingDirRecord = useWorkspaceFilesStore(
    (state) => state.loading_dirs_by_agent[agentId] ?? EMPTY_LOADING_DIRS,
  );
  const loadDirectory = useWorkspaceFilesStore((state) => state.load_directory);
  const reloadLoadedDirectories = useWorkspaceFilesStore(
    (state) => state.reload_loaded_directories,
  );
  const requestSequenceRef = useRef(0);
  const scopeRef = useRef(agentId);
  const [state, setState] = useState<WorkspaceFilesResourceState>({
    scopeKey: agentId,
    hasError: false,
    errorDismissed: false,
    isLoading: true,
  });
  scopeRef.current = agentId;

  const loadingDirectories = useMemo(
    () => new Set(Object.keys(loadingDirRecord).filter((dir) => loadingDirRecord[dir])),
    [loadingDirRecord],
  );
  const hasTruncatedDirectories = useMemo(
    () => Object.values(dirsRecord).some((entry) => entry.truncated),
    [dirsRecord],
  );

  const reload = useCallback(async (): Promise<WorkspaceFileEntry[] | null> => {
    const token = { scopeKey: agentId, requestId: ++requestSequenceRef.current };
    setState({ scopeKey: agentId, hasError: false, errorDismissed: false, isLoading: true });
    try {
      const nextFiles = await reloadLoadedDirectories(agentId);
      if (scopeRef.current !== token.scopeKey || requestSequenceRef.current !== token.requestId) {
        return null;
      }
      setState({ scopeKey: agentId, hasError: false, errorDismissed: false, isLoading: false });
      return nextFiles;
    } catch {
      if (scopeRef.current !== token.scopeKey || requestSequenceRef.current !== token.requestId) {
        return null;
      }
      setState({
        scopeKey: agentId,
        hasError: true,
        errorDismissed: false,
        isLoading: false,
      });
      return null;
    }
  }, [agentId, reloadLoadedDirectories]);

  const expandDirectory = useCallback((dirPath: string) => {
    const normalized = dirPath.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    if (!normalized) {
      return;
    }
    void loadDirectory(agentId, normalized, false).catch(() => undefined);
  }, [agentId, loadDirectory]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const dismissError = useCallback(() => {
    setState((current) => (
      current.scopeKey === agentId ? { ...current, errorDismissed: true } : current
    ));
  }, [agentId]);

  const currentState = state.scopeKey === agentId
    ? state
    : { scopeKey: agentId, hasError: false, errorDismissed: false, isLoading: true };

  return {
    files,
    hasTruncatedDirectories,
    loadingDirectories,
    hasError: currentState.hasError,
    errorFeedbackVisible: currentState.hasError && !currentState.errorDismissed,
    isLoading: currentState.isLoading,
    expandDirectory,
    reload,
    dismissError,
  };
}
