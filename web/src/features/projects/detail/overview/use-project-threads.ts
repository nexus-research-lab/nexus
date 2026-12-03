/**
 * INPUT: projectId、tab 是否可见，以及线程的列出 / 收尾接口。
 * OUTPUT: 线程列表、读取状态、收尾动作与失败文案键。
 * POS: 项目「线程」tab 的资源；可见时轮询（有线程在推进时 5 秒，否则 20 秒），卸载后的响应一律丢弃。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { closeProjectThreadApi, listProjectThreadsApi } from "@/lib/api/project/project-api";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { ProjectThread, ProjectThreadOutcome } from "@/types/project/project";

import { getProjectErrorKey, isProjectThreadActive } from "../../directory/project-display-model";

const ACTIVE_POLL_MS = 5_000;
const IDLE_POLL_MS = 20_000;

export function useProjectThreads(projectId: string, visible: boolean) {
  const [threads, setThreads] = useState<ProjectThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
  const aliveRef = useRef(true);

  // 轮询刷新不切回加载态，失败也不清空已显示的列表。
  const refresh = useCallback(async (initial: boolean) => {
    if (initial) {
      setLoading(true);
      setLoadFailed(false);
    }
    try {
      const next = await listProjectThreadsApi(projectId);
      if (aliveRef.current) {
        setThreads(next);
        setLoadFailed(false);
      }
    } catch {
      if (aliveRef.current && initial) setLoadFailed(true);
    } finally {
      if (aliveRef.current && initial) setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    aliveRef.current = true;
    void refresh(true);
    return () => {
      aliveRef.current = false;
    };
  }, [refresh]);

  const anyActive = threads.some((thread) => isProjectThreadActive(thread.status));
  useEffect(() => {
    if (!visible) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh(false);
    }, anyActive ? ACTIVE_POLL_MS : IDLE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [anyActive, refresh, visible]);

  const close = useCallback(async (threadId: string, outcome: ProjectThreadOutcome) => {
    setBusy(true);
    setErrorKey(null);
    try {
      const updated = await closeProjectThreadApi(projectId, threadId, outcome);
      if (aliveRef.current) {
        setThreads((current) => current.map((thread) => (thread.thread_id === updated.thread_id ? updated : thread)));
      }
    } catch (error) {
      if (aliveRef.current) setErrorKey(getProjectErrorKey(error, "project.thread_close_failed"));
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }, [projectId]);

  return { busy, close, errorKey, loadFailed, loading, reload: () => refresh(true), threads };
}
