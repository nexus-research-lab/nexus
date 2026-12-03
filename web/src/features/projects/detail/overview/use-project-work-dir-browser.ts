/**
 * INPUT: projectId 与工作目录浏览 / 读取接口。
 * OUTPUT: 逐层进入的目录浏览状态：当前目录、该层条目（文件夹在前、按修改时间倒序）、读取中 / 失败文案键，以及当前预览文件。
 * POS: 项目「上下文」tab 的工作目录资源；只读，调用方按 projectId 重挂载以隔离作用域，过期或卸载后的响应一律丢弃。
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

interface WorkDirListing {
  entries: WorkspaceFileEntry[];
  errorKey: TranslationKey | null;
  loading: boolean;
}

const LOADING: WorkDirListing = { entries: [], errorKey: null, loading: true };

function sortEntries(entries: WorkspaceFileEntry[]): WorkspaceFileEntry[] {
  return [...entries].sort((left, right) => (
    Number(right.is_dir) - Number(left.is_dir)
    || Date.parse(right.modified_at) - Date.parse(left.modified_at)
    || left.name.localeCompare(right.name)
  ));
}

export function useProjectWorkDirBrowser(projectId: string) {
  const [dir, setDir] = useState("");
  const [listing, setListing] = useState<WorkDirListing>(LOADING);
  const [preview, setPreview] = useState<WorkDirPreview | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const previewRequestRef = useRef(0);

  useEffect(() => {
    let alive = true;
    setListing(LOADING);
    listProjectWorkDirApi(projectId, dir)
      .then((result) => {
        if (alive) setListing({ entries: sortEntries(result.entries), errorKey: null, loading: false });
      })
      .catch((error: unknown) => {
        if (alive) setListing({ entries: [], errorKey: getProjectErrorKey(error, "project.files_failed"), loading: false });
      });
    return () => {
      alive = false;
    };
  }, [dir, projectId, reloadToken]);

  const openFile = useCallback(async (path: string) => {
    const id = ++previewRequestRef.current;
    setPreview({ content: null, errorKey: null, path });
    try {
      const content = await getProjectWorkDirFileApi(projectId, path);
      if (id === previewRequestRef.current) setPreview({ content, errorKey: null, path });
    } catch (error) {
      if (id === previewRequestRef.current) {
        setPreview({ content: null, errorKey: getProjectErrorKey(error, "project.file_preview_failed"), path });
      }
    }
  }, [projectId]);

  const closeFile = useCallback(() => {
    previewRequestRef.current += 1;
    setPreview(null);
  }, []);

  const openDir = useCallback((path: string) => {
    previewRequestRef.current += 1;
    setPreview(null);
    setDir(path);
  }, []);

  const reload = useCallback(() => setReloadToken((value) => value + 1), []);

  return { closeFile, dir, listing, openDir, openFile, preview, reload };
}
