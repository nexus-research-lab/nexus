/**
 * INPUT: 弹窗开关、关闭动作、创建成功回调，以及「转为项目」时来源对话的 session key。
 * OUTPUT: 两步新建项目弹窗：先选工作目录（桌面原生选择器 / 网页候选目录），再填名称、目标和指令；转为项目时目标由对话摘要预填，失败可手填；错误就地显示。
 * POS: 新建项目的唯一入口视图；侧栏、列表页与主窗口「转为项目」共用，提交与不变量归 use-project-create-form。
 */
import { ArrowLeft, ArrowRight, LoaderCircle } from "lucide-react";
import { useId } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { UiButton } from "@/shared/ui/button/button";
import {
  UiDialogBackdrop,
  UiDialogBody,
  UiDialogFooter,
  UiDialogFormShell,
  UiDialogHeader,
  UiDialogPortal,
} from "@/shared/ui/dialog/dialog";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import type { Project } from "@/types/project/project";

import { ProjectWorkDirPicker } from "../work-dir/project-work-dir-picker";
import { useProjectWorkDirPicker } from "../work-dir/use-project-work-dir-picker";
import { ProjectProfileFields } from "../settings/project-profile-fields";
import { useProjectCreateForm } from "./use-project-create-form";
import { type ProjectGoalDraftStatus, useProjectGoalDraft } from "./use-project-goal-draft";

const GOAL_DRAFT_HINT_KEYS: Record<ProjectGoalDraftStatus, TranslationKey | undefined> = {
  failed: "project.goal_draft_failed",
  idle: undefined,
  loading: "project.goal_draft_loading",
  ready: "project.goal_draft_ready",
};

interface ProjectCreateDialogProps {
  onClose: () => void;
  onCreated: (project: Project) => void;
  open: boolean;
  /** 「转为项目」的来源对话；只用于草拟目标，原对话不迁移、不改动。 */
  sourceSessionKey?: string;
}

export function ProjectCreateDialog({ open, ...props }: ProjectCreateDialogProps) {
  if (!open) return null;
  return <ProjectCreateDialogContent {...props} />;
}

function ProjectCreateDialogContent({ onClose, onCreated, sourceSessionKey }: Omit<ProjectCreateDialogProps, "open">) {
  const { t } = useI18n();
  const titleId = useId();
  const form = useProjectCreateForm(onCreated);
  const picker = useProjectWorkDirPicker();
  const goalDraft = useProjectGoalDraft(sourceSessionKey, form.applyGoalDraft);
  const close = form.submitting ? () => undefined : onClose;

  return (
    <UiDialogPortal>
      <UiDialogBackdrop labelledBy={titleId} layer="dialog" onClose={close}>
        <UiDialogFormShell
          onSubmit={(event) => {
            event.preventDefault();
            if (form.step === "work_dir") {
              if (form.canContinue) form.setStep("details");
              return;
            }
            void form.submit();
          }}
          size="md"
          viewport="adaptiveMax"
        >
          <UiDialogHeader
            appearance="plain"
            onClose={close}
            title={t(sourceSessionKey ? "project.convert_title" : "project.create_title")}
            titleId={titleId}
          />
          <UiDialogBody className="min-h-0 space-y-4" scrollable>
            {form.step === "work_dir" ? (
              <ProjectWorkDirPicker
                controller={picker}
                errorKey={form.workDirErrorKey}
                onChange={form.selectWorkDir}
                value={form.draft.workDir}
              />
            ) : (
              <ProjectProfileFields
                disabled={form.submitting}
                goal={form.draft.goal}
                goalHintKey={GOAL_DRAFT_HINT_KEYS[goalDraft]}
                goalPending={goalDraft === "loading" && !form.draft.goal}
                instructions={form.draft.instructions}
                name={form.draft.name}
                onGoalChange={(value) => form.setField("goal", value)}
                onInstructionsChange={(value) => form.setField("instructions", value)}
                onNameChange={form.setName}
                workDir={form.draft.workDir}
              />
            )}
            {form.errorKey ? (
              <UiInlineNotice message={t(form.errorKey)} title={t("project.create_failed")} tone="danger" />
            ) : null}
          </UiDialogBody>
          <UiDialogFooter appearance="plain" className="gap-2">
            {form.step === "details" ? (
              <UiButton disabled={form.submitting} onClick={() => form.setStep("work_dir")} size="sm" variant="surface">
                <ArrowLeft aria-hidden className="h-4 w-4" />
                {t("project.create_back")}
              </UiButton>
            ) : (
              <UiButton onClick={onClose} size="sm" variant="surface">
                {t("common.cancel")}
              </UiButton>
            )}
            {form.step === "work_dir" ? (
              <UiButton disabled={!form.canContinue} size="sm" tone="primary" type="submit" variant="solid">
                {t("project.create_next")}
                <ArrowRight aria-hidden className="h-4 w-4" />
              </UiButton>
            ) : (
              <UiButton
                aria-busy={form.submitting || undefined}
                disabled={!form.canSubmit}
                size="sm"
                tone="primary"
                type="submit"
                variant="solid"
              >
                {form.submitting ? <LoaderCircle aria-hidden className={getUiSpinnerClassName({ size: "sm" })} /> : null}
                {t("project.create_submit")}
              </UiButton>
            )}
          </UiDialogFooter>
        </UiDialogFormShell>
      </UiDialogBackdrop>
    </UiDialogPortal>
  );
}
