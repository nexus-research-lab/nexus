/**
 * INPUT: 当前权威 Project（含 revision）、更新成功回调与要修改的字段。
 * OUTPUT: 按 revision 条件 PATCH 的单飞命令、进行中状态与失败文案键；版本冲突时读回最新项目交给调用方。
 * POS: 设置、重新指定目录、暂停 / 归档共用的项目修改事务；成功后同步共享目录。
 */
import { useCallback, useRef, useState } from "react";

import { getProjectApi, updateProjectApi } from "@/lib/api/project/project-api";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { Project, ProjectUpdateInput } from "@/types/project/project";

import { getProjectErrorKey } from "../directory/project-display-model";
import { upsertProjectInDirectory } from "../directory/project-directory-resource";

export type ProjectPatch = Omit<ProjectUpdateInput, "revision">;

export function useProjectUpdate(project: Project, onUpdated: (project: Project) => void) {
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
  const inFlightRef = useRef(false);

  const update = useCallback(async (patch: ProjectPatch, fallback: TranslationKey): Promise<boolean> => {
    if (inFlightRef.current) return false;
    inFlightRef.current = true;
    setPending(true);
    setErrorKey(null);
    try {
      const next = await updateProjectApi(project.project_id, { ...patch, revision: project.revision });
      upsertProjectInDirectory(next);
      onUpdated(next);
      return true;
    } catch (error) {
      const key = getProjectErrorKey(error, fallback);
      setErrorKey(key);
      if (key === "project.error_revision_conflict") {
        // 别处已改过：读回最新版本，用户核对后再提交，不自动重放。
        const latest = await getProjectApi(project.project_id).catch(() => null);
        if (latest) {
          upsertProjectInDirectory(latest);
          onUpdated(latest);
        }
      }
      return false;
    } finally {
      inFlightRef.current = false;
      setPending(false);
    }
  }, [onUpdated, project.project_id, project.revision]);

  return {
    clearError: useCallback(() => setErrorKey(null), []),
    errorKey,
    pending,
    update,
  };
}
