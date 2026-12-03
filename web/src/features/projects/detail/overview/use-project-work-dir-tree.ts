/**
 * INPUT: projectId 与工作目录浏览 / 读取接口。
 * OUTPUT: 按目录懒加载合并的条目快照、加载中目录、根读取失败文案键、当前预览文件及其读取状态。
 * POS: 项目「文件」tab 的工作目录资源；只读，调用方按 projectId 重挂载以隔离作用域，卸载后的响应一律丢弃。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { getProjectWorkDirFileApi, listProjectWorkDirApi } from "@/lib/api/project/project-api";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { WorkspaceFileContent, WorkspaceFileEntry } from "@/types/agent/agent";

import { getProjectErrorKey } from "../../directory/project-display-model";

interface WorkDirPreview {
  content: WorkspaceFileContent | null;
  errorKey: TranslationKey | null;
  path: string;
}

export function useProjectWorkDirTree(projectId: string) {
  const [entries, setEntries] = useState<WorkspaceFileEntry[]>([]);
  const [loadingDirectories, setLoadingDirectories] = useState<ReadonlySet<string>>(new Set([""]));
  const [rootErrorKey, setRootErrorKey] = useState<TranslationKey | null>(null);
  const [preview, setPreview] = useState<WorkDirPreview | null>(null);
  const loadedRef = useRef(new Set<string>());
  const aliveRef = useRef(true);
  const previewRequestRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadDirectory = useCallback(async (dir: string) => {
    if (loadedRef.current.has(dir)) return;
    loadedRef.current.add(dir);
    setLoadingDirectories((current) => new Set(current).add(dir));
    if (!dir) setRootErrorKey(null);
    try {
      const listing = await listProjectWorkDirApi(projectId, dir);
      if (!aliveRef.current) return;
      setEntries((current) => {
        const byPath = new Map(current.map((entry) => [entry.path, entry]));
        for (const entry of listing.entries) byPath.set(entry.path, entry);
        return [...byPath.values()];
      });
    } catch (error) {
      loadedRef.current.delete(dir);
      if (aliveRef.current && !dir) setRootErrorKey(getProjectErrorKey(error, "project.files_failed"));
    } finally {
      if (aliveRef.current) {
        setLoadingDirectories((current) => {
          const next = new Set(current);
          next.delete(dir);
          return next;
        });
      }
    }
  }, [projectId]);

  useEffect(() => {
    void loadDirectory("");
  }, [loadDirectory]);

  const openFile = useCallback(async (path: string) => {
    const id = ++previewRequestRef.current;
    setPreview({ content: null, errorKey: null, path });
    try {
      const content = await getProjectWorkDirFileApi(projectId, path);
      if (aliveRef.current && id === previewRequestRef.current) setPreview({ content, errorKey: null, path });
    } catch (error) {
      if (aliveRef.current && id === previewRequestRef.current) {
        setPreview({ content: null, errorKey: getProjectErrorKey(error, "project.file_preview_failed"), path });
      }
    }
  }, [projectId]);

  const closeFile = useCallback(() => {
    previewRequestRef.current += 1;
    setPreview(null);
  }, []);

  const reloadRoot = useCallback(() => {
    loadedRef.current.clear();
    setEntries([]);
    void loadDirectory("");
  }, [loadDirectory]);

  return {
    closeFile,
    entries,
    loadDirectory,
    loadingDirectories,
    openFile,
    preview,
    reloadRoot,
    rootErrorKey,
  };
}
