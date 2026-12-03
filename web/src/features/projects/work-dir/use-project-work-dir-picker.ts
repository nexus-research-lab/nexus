/**
 * INPUT: 当前运行环境（桌面原生选择器是否可用）与服务端候选目录接口。
 * OUTPUT: 桌面端原生选目录动作，或网页端候选目录列表、读取状态与新建目录动作；失败只给出文案键。
 * POS: 项目工作目录选择的唯一控制器；新建与设置复用，不拥有表单字段或提交。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { isDesktopRuntime } from "@/config/desktop-runtime";
import {
  chooseDesktopDirectory,
  isDesktopBridgeAvailable,
} from "@/lib/desktop-bridge/desktop-bridge";
import {
  createProjectWorkDirCandidateApi,
  listProjectWorkDirCandidatesApi,
} from "@/lib/api/project/project-api";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { ProjectWorkDirCandidate } from "@/types/project/project";

import { getProjectErrorKey } from "../directory/project-display-model";

export function useProjectWorkDirPicker() {
  const { t } = useI18n();
  const native = isDesktopRuntime() && isDesktopBridgeAvailable();
  const [candidates, setCandidates] = useState<ProjectWorkDirCandidate[]>([]);
  const [loading, setLoading] = useState(!native);
  const [loadFailed, setLoadFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
  const requestRef = useRef(0);

  const reload = useCallback(async () => {
    const id = ++requestRef.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const next = await listProjectWorkDirCandidatesApi();
      if (id === requestRef.current) setCandidates(next);
    } catch {
      if (id === requestRef.current) setLoadFailed(true);
    } finally {
      if (id === requestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!native) void reload();
    return () => {
      requestRef.current += 1;
    };
  }, [native, reload]);

  /** 新建成功返回新目录，调用方据此直接选中；失败把原因留给视图。 */
  const createCandidate = useCallback(async (name: string): Promise<ProjectWorkDirCandidate | null> => {
    const trimmed = name.trim();
    if (!trimmed || creating) return null;
    setCreating(true);
    setErrorKey(null);
    try {
      const created = await createProjectWorkDirCandidateApi(trimmed);
      setCandidates((current) => [...current.filter((item) => item.work_dir !== created.work_dir), created]
        .sort((left, right) => left.name.localeCompare(right.name)));
      return created;
    } catch (error) {
      setErrorKey(getProjectErrorKey(error, "project.work_dir_create_failed"));
      return null;
    } finally {
      setCreating(false);
    }
  }, [creating]);

  /** 取消返回 null；桥接失败说明原生选择器不可用，不当作目录本身的问题。 */
  const chooseNative = useCallback(async (initialPath: string): Promise<string | null> => {
    setErrorKey(null);
    try {
      const result = await chooseDesktopDirectory(
        initialPath,
        t("project.work_dir_picker_title"),
        t("project.work_dir_picker_prompt"),
      );
      return result.cancelled ? null : result.path?.trim() || null;
    } catch {
      setErrorKey("project.work_dir_picker_failed");
      return null;
    }
  }, [t]);

  return {
    candidates,
    chooseNative,
    createCandidate,
    creating,
    errorKey,
    loadFailed,
    loading,
    native,
    reload,
  };
}

export type ProjectWorkDirPickerController = ReturnType<typeof useProjectWorkDirPicker>;
