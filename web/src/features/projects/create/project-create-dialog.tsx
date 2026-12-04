/**
 * INPUT: 弹窗开关、关闭动作与创建成功回调。
 * OUTPUT: 两步新建项目弹窗：先选工作目录（桌面原生选择器 / 网页候选目录），再填名称（带按名称生成的图标预览）和指令；错误就地显示。
 * POS: 新建项目的唯一入口视图；侧栏与列表页共用，提交与不变量归 use-project-create-form。
 */
import { ArrowLeft, ArrowRight, LoaderCircle } from "lucide-react";
import { useId } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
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

interface ProjectCreateDialogProps {
  onClose: () => void;
  onCreated: (project: Project) => void;
  open: boolean;
}

export function ProjectCreateDialog({ onClose, onCreated, open }: ProjectCreateDialogProps) {
  if (!open) return null;
  return <ProjectCreateDialogContent onClose={onClose} onCreated={onCreated} />;
}

function ProjectCreateDialogContent({ onClose, onCreated }: Omit<ProjectCreateDialogProps, "open">) {
  const { t } = useI18n();
  const titleId = useId();
  const form = useProjectCreateForm(onCreated);
  const picker = useProjectWorkDirPicker();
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
            title={t("project.create_title")}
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
                instructions={form.draft.instructions}
                name={form.draft.name}
                onInstructionsChange={form.setInstructions}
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
                <span className="inline-grid items-center justify-items-center">
                  {/* 提交中只隐藏视觉文案、仍保留在可访问树中，避免按钮失去可访问名称。 */}
                  <span className={form.submitting ? "col-start-1 row-start-1 opacity-0" : "col-start-1 row-start-1"}>
                    {t("project.create_submit")}
                  </span>
                  {form.submitting ? (
                    <span className="col-start-1 row-start-1 inline-flex items-center justify-center">
                      <LoaderCircle aria-hidden className={getUiSpinnerClassName({ size: "sm" })} />
                    </span>
                  ) : null}
                </span>
              </UiButton>
            )}
          </UiDialogFooter>
        </UiDialogFormShell>
      </UiDialogBackdrop>
    </UiDialogPortal>
  );
}
