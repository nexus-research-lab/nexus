/**
 * INPUT: 弹窗开关、创建成功回调与新建草稿不变量。
 * OUTPUT: 两步表单（先选目录、再填信息）的状态、字段动作、只填空目标的草稿写入、提交与按字段归位的失败文案键。
 * POS: 新建项目事务控制器；成功后写入共享目录，导航由调用方决定。
 */
import { useCallback, useState } from "react";

import { createProjectApi } from "@/lib/api/project/project-api";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { Project } from "@/types/project/project";

import {
  getProjectErrorKey,
  isProjectWorkDirErrorKey,
} from "../directory/project-display-model";
import { upsertProjectInDirectory } from "../directory/project-directory-resource";
import {
  canSubmitProjectDraft,
  editProjectName,
  EMPTY_PROJECT_CREATE_DRAFT,
  selectProjectWorkDir,
  toProjectCreateInput,
  type ProjectCreateDraft,
} from "./project-create-form-model";

export type ProjectCreateStep = "work_dir" | "details";

export function useProjectCreateForm(onCreated: (project: Project) => void) {
  const [draft, setDraft] = useState<ProjectCreateDraft>(EMPTY_PROJECT_CREATE_DRAFT);
  const [step, setStep] = useState<ProjectCreateStep>("work_dir");
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
  const [workDirErrorKey, setWorkDirErrorKey] = useState<TranslationKey | null>(null);

  const selectWorkDir = useCallback((workDir: string) => {
    setDraft((current) => selectProjectWorkDir(current, workDir));
    setWorkDirErrorKey(null);
  }, []);

  const setName = useCallback((name: string) => {
    setDraft((current) => editProjectName(current, name));
  }, []);

  const setField = useCallback((field: "goal" | "instructions", value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
  }, []);

  /** 目标草稿只填进空的目标框，用户已经写了就不覆盖。 */
  const applyGoalDraft = useCallback((goal: string) => {
    setDraft((current) => current.goal.trim() ? current : { ...current, goal });
  }, []);

  const reset = useCallback(() => {
    setDraft(EMPTY_PROJECT_CREATE_DRAFT);
    setStep("work_dir");
    setErrorKey(null);
    setWorkDirErrorKey(null);
  }, []);

  const submit = useCallback(async () => {
    if (submitting || !canSubmitProjectDraft(draft)) return;
    setSubmitting(true);
    setErrorKey(null);
    try {
      const project = await createProjectApi(toProjectCreateInput(draft));
      upsertProjectInDirectory(project);
      reset();
      onCreated(project);
    } catch (error) {
      const key = getProjectErrorKey(error, "project.create_failed");
      if (isProjectWorkDirErrorKey(key)) {
        // 目录问题回到第一步就地提示，已填的名称、目标和指令保留。
        setWorkDirErrorKey(key);
        setStep("work_dir");
      } else {
        setErrorKey(key);
      }
    } finally {
      setSubmitting(false);
    }
  }, [draft, onCreated, reset, submitting]);

  return {
    applyGoalDraft,
    canContinue: draft.workDir.trim() !== "",
    canSubmit: canSubmitProjectDraft(draft) && !submitting,
    draft,
    errorKey,
    reset,
    selectWorkDir,
    setField,
    setName,
    setStep,
    step,
    submit,
    submitting,
    workDirErrorKey,
  };
}
