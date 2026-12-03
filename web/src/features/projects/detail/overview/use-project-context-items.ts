/**
 * INPUT: projectId 与附加上下文的列表 / 上传 / 删除接口。
 * OUTPUT: 附加文件列表、读取与命令状态、上传与删除动作及失败文案键。
 * POS: 项目「文件」tab 的附加上下文资源；调用方按 projectId 重挂载，卸载后的响应一律丢弃。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  deleteProjectContextItemApi,
  listProjectContextItemsApi,
  uploadProjectContextItemApi,
} from "@/lib/api/project/project-api";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { ProjectContextItem } from "@/types/project/project";

import { getProjectErrorKey } from "../../directory/project-display-model";

export function useProjectContextItems(projectId: string) {
  const [items, setItems] = useState<ProjectContextItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
  const aliveRef = useRef(true);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const next = await listProjectContextItemsApi(projectId);
      if (aliveRef.current) setItems(next);
    } catch {
      if (aliveRef.current) setLoadFailed(true);
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    aliveRef.current = true;
    void reload();
    return () => {
      aliveRef.current = false;
    };
  }, [reload]);

  const run = useCallback(async (command: () => Promise<void>, fallback: TranslationKey) => {
    setBusy(true);
    setErrorKey(null);
    try {
      await command();
    } catch (error) {
      if (aliveRef.current) setErrorKey(getProjectErrorKey(error, fallback));
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }, []);

  const upload = useCallback((files: readonly File[]) => run(async () => {
    for (const file of files) {
      const item = await uploadProjectContextItemApi(projectId, file);
      if (aliveRef.current) setItems((current) => [...current, item]);
    }
  }, "project.context_upload_failed"), [projectId, run]);

  const remove = useCallback((itemId: string) => run(async () => {
    await deleteProjectContextItemApi(projectId, itemId);
    if (aliveRef.current) setItems((current) => current.filter((item) => item.item_id !== itemId));
  }, "project.context_delete_failed"), [projectId, run]);

  return { busy, errorKey, items, loadFailed, loading, reload, remove, upload };
}
