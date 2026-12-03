/**
 * INPUT: projectId、tab 是否可见、线程的列出 / 收尾接口，以及 `resource_changed{resource: "project_threads", project_id}` 推送。
 * OUTPUT: 线程列表、读取状态、收尾动作与失败文案键。
 * POS: 项目「线程」tab 的资源；不轮询，由服务端推送驱动重读（合并抖动、重连与回到前台补读，见 use-app-event-refresh），卸载后的响应一律丢弃。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { closeProjectThreadApi, listProjectThreadsApi } from "@/lib/api/project/project-api";
import { useAppEventRefresh } from "@/lib/websocket/use-app-event-refresh";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { ProjectThread, ProjectThreadOutcome } from "@/types/project/project";

import { getProjectErrorKey } from "../../directory/project-display-model";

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

  // tab 隐藏时不读推送；从隐藏切回可见时补读一次，补上隐藏期间错过的变化。
  const wasVisibleRef = useRef(visible);
  useEffect(() => {
    if (visible && !wasVisibleRef.current) void refresh(false);
    wasVisibleRef.current = visible;
  }, [refresh, visible]);
  useAppEventRefresh({
    enabled: visible,
    onEvent: (event) => event.event_type === "resource_changed"
      && event.data.resource === "project_threads"
      && event.data.project_id === projectId,
    refresh: () => refresh(false),
  });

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
