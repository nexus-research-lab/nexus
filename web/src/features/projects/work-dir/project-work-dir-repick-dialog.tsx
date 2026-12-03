/**
 * INPUT: 要重新指定目录的项目、关闭动作与更新成功回调。
 * OUTPUT: 只含工作目录选择的弹窗；按 revision 提交新目录，目录问题就地提示。
 * POS: 目录失效恢复与设置里「重新指定目录」的共用入口；不删除或移动旧目录。
 */
import { LoaderCircle } from "lucide-react";
import { useId, useState } from "react";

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
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { Project } from "@/types/project/project";

import { isProjectWorkDirErrorKey } from "../directory/project-display-model";
import { useProjectUpdate } from "../settings/use-project-update";
import { ProjectWorkDirPicker } from "./project-work-dir-picker";
import { useProjectWorkDirPicker } from "./use-project-work-dir-picker";

interface ProjectWorkDirRepickDialogProps {
  onClose: () => void;
  onUpdated: (project: Project) => void;
  project: Project | null;
}

export function ProjectWorkDirRepickDialog({ onClose, onUpdated, project }: ProjectWorkDirRepickDialogProps) {
  if (!project) return null;
  return <RepickDialogContent onClose={onClose} onUpdated={onUpdated} project={project} />;
}

function RepickDialogContent({
  onClose,
  onUpdated,
  project,
}: ProjectWorkDirRepickDialogProps & { project: Project }) {
  const { t } = useI18n();
  const titleId = useId();
  const picker = useProjectWorkDirPicker();
  const [workDir, setWorkDir] = useState(project.work_dir_state === "missing" ? "" : project.work_dir);
  const command = useProjectUpdate(project, onUpdated);
  const workDirErrorKey = command.errorKey && isProjectWorkDirErrorKey(command.errorKey) ? command.errorKey : null;
  const otherErrorKey = command.errorKey && !workDirErrorKey ? command.errorKey : null;
  const unchanged = workDir === project.work_dir && project.work_dir_state === "ok";
  const close = command.pending ? () => undefined : onClose;

  return (
    <UiDialogPortal>
      <UiDialogBackdrop labelledBy={titleId} layer="dialog" onClose={close}>
        <UiDialogFormShell
          onSubmit={async (event) => {
            event.preventDefault();
            if (!workDir || unchanged) return;
            if (await command.update({ work_dir: workDir }, "project.work_dir_update_failed")) onClose();
          }}
          size="md"
          viewport="adaptiveMax"
        >
          <UiDialogHeader appearance="plain" onClose={close} title={t("project.work_dir_repick_title")} titleId={titleId} />
          <UiDialogBody className="min-h-0 space-y-4" scrollable>
            <p className={getUiTypographyClassName({ role: "supporting", tone: "muted" })}>
              {t("project.work_dir_repick_description")}
            </p>
            <ProjectWorkDirPicker
              controller={picker}
              disabled={command.pending}
              errorKey={workDirErrorKey}
              onChange={(value) => {
                command.clearError();
                setWorkDir(value);
              }}
              ownWorkDir={project.work_dir}
              value={workDir}
            />
            {otherErrorKey ? (
              <UiInlineNotice message={t(otherErrorKey)} title={t("project.work_dir_update_failed")} tone="danger" />
            ) : null}
          </UiDialogBody>
          <UiDialogFooter appearance="plain" className="gap-2">
            <UiButton disabled={command.pending} onClick={onClose} size="sm" variant="surface">
              {t("common.cancel")}
            </UiButton>
            <UiButton
              aria-busy={command.pending || undefined}
              disabled={command.pending || !workDir || unchanged}
              size="sm"
              tone="primary"
              type="submit"
              variant="solid"
            >
              {command.pending ? <LoaderCircle aria-hidden className={getUiSpinnerClassName({ size: "sm" })} /> : null}
              {t("common.save")}
            </UiButton>
          </UiDialogFooter>
        </UiDialogFormShell>
      </UiDialogBackdrop>
    </UiDialogPortal>
  );
}
