/**
 * INPUT: 当前权威 Project、更新 / 删除成功回调与「重新指定目录」入口。
 * OUTPUT: 项目设置弹窗：名称、目标、指令的保存，工作目录与重新指定入口，暂停 / 恢复、归档 / 取消归档，以及二次确认的删除（不删除工作目录）。
 * POS: 项目设置的唯一视图；修改走 use-project-update 的 revision 条件写入，版本冲突后草稿重置为最新内容。
 */
import { Archive, ArchiveRestore, FolderSearch, LoaderCircle, Pause, Play, Trash2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { deleteProjectApi } from "@/lib/api/project/project-api";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { ConfirmDialog } from "@/shared/ui/dialog/decision/decision-dialog";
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
import { PROJECT_INSTRUCTIONS_MAX_LENGTH, type Project } from "@/types/project/project";

import { getProjectErrorKey } from "../directory/project-display-model";
import { removeProjectFromDirectory } from "../directory/project-directory-resource";
import { ProjectProfileFields } from "./project-profile-fields";
import { type ProjectPatch, useProjectUpdate } from "./use-project-update";

interface ProjectSettingsDialogProps {
  onClose: () => void;
  onDeleted: () => void;
  onRepickWorkDir: () => void;
  onUpdated: (project: Project) => void;
  open: boolean;
  project: Project;
}

export function ProjectSettingsDialog(props: ProjectSettingsDialogProps) {
  if (!props.open) return null;
  return <ProjectSettingsDialogContent {...props} />;
}

function ProjectSettingsDialogContent({
  onClose,
  onDeleted,
  onRepickWorkDir,
  onUpdated,
  project,
}: ProjectSettingsDialogProps) {
  const { t } = useI18n();
  const titleId = useId();
  const command = useProjectUpdate(project, onUpdated);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteErrorKey, setDeleteErrorKey] = useState<TranslationKey | null>(null);
  const busy = command.pending || deleting;
  const close = busy ? () => undefined : onClose;

  const deleteProject = async () => {
    setDeleting(true);
    setDeleteErrorKey(null);
    try {
      await deleteProjectApi(project.project_id);
      removeProjectFromDirectory(project.project_id);
      setConfirmingDelete(false);
      onDeleted();
    } catch (error) {
      setDeleteErrorKey(getProjectErrorKey(error, "project.delete_failed"));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <UiDialogPortal>
      <UiDialogBackdrop labelledBy={titleId} layer="dialog" onClose={close}>
        {/* revision 变化（保存成功或冲突读回）时重置草稿，避免在旧版本上继续编辑。 */}
        <ProfileForm
          busy={busy}
          command={command}
          key={project.revision}
          onClose={close}
          project={project}
          titleId={titleId}
        >
          <section className="space-y-2">
            <h3 className={getUiTypographyClassName({ role: "sectionTitle", tone: "strong" })}>{t("project.work_dir_label")}</h3>
            <div className="flex min-w-0 items-center gap-2">
              <p
                className={cn("min-w-0 flex-1 truncate font-mono", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}
                title={project.work_dir}
              >
                {project.work_dir}
              </p>
              <UiButton disabled={busy} onClick={onRepickWorkDir} size="sm" variant="outline">
                <FolderSearch aria-hidden className="h-4 w-4" />
                {t("project.work_dir_repick")}
              </UiButton>
            </div>
          </section>
          <section className="space-y-2">
            <h3 className={getUiTypographyClassName({ role: "sectionTitle", tone: "strong" })}>{t("project.lifecycle_title")}</h3>
            <LifecycleRow
              action={(
                <UiButton
                  disabled={busy || project.status === "archived"}
                  onClick={() => void command.update(
                    { status: project.status === "paused" ? "active" : "paused" },
                    "project.update_failed",
                  )}
                  size="sm"
                  variant="outline"
                >
                  {project.status === "paused" ? <Play aria-hidden className="h-4 w-4" /> : <Pause aria-hidden className="h-4 w-4" />}
                  {t(project.status === "paused" ? "project.resume" : "project.pause")}
                </UiButton>
              )}
              description={t("project.pause_description")}
            />
            <LifecycleRow
              action={(
                <UiButton
                  disabled={busy}
                  onClick={() => void command.update(
                    { status: project.status === "archived" ? "active" : "archived" },
                    "project.update_failed",
                  )}
                  size="sm"
                  variant="outline"
                >
                  {project.status === "archived" ? <ArchiveRestore aria-hidden className="h-4 w-4" /> : <Archive aria-hidden className="h-4 w-4" />}
                  {t(project.status === "archived" ? "project.unarchive" : "project.archive")}
                </UiButton>
              )}
              description={t("project.archive_description")}
            />
            <LifecycleRow
              action={(
                <UiButton disabled={busy} onClick={() => setConfirmingDelete(true)} size="sm" tone="danger" variant="outline">
                  <Trash2 aria-hidden className="h-4 w-4" />
                  {t("project.delete")}
                </UiButton>
              )}
              description={t("project.delete_description")}
            />
          </section>
        </ProfileForm>
      </UiDialogBackdrop>
      <ConfirmDialog
        busy={deleting}
        confirmText={t("project.delete")}
        failure={deleteErrorKey ? {
          impact: t(deleteErrorKey),
          nextStep: t("project.delete_failed_next_step"),
          title: t("project.delete_failed"),
        } : undefined}
        isOpen={confirmingDelete}
        message={t("project.delete_confirm_message", { name: project.name })}
        onCancel={() => {
          setConfirmingDelete(false);
          setDeleteErrorKey(null);
        }}
        onConfirm={() => void deleteProject()}
        title={t("project.delete_confirm_title")}
        variant="danger"
      />
    </UiDialogPortal>
  );
}

function ProfileForm({
  busy,
  children,
  command,
  onClose,
  project,
  titleId,
}: {
  busy: boolean;
  children: ReactNode;
  command: ReturnType<typeof useProjectUpdate>;
  onClose: () => void;
  project: Project;
  titleId: string;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(project.name);
  const [goal, setGoal] = useState(project.goal);
  const [instructions, setInstructions] = useState(project.instructions);
  const patch: ProjectPatch = {
    ...(name.trim() !== project.name ? { name: name.trim() } : {}),
    ...(goal.trim() !== project.goal ? { goal: goal.trim() } : {}),
    ...(instructions.trim() !== project.instructions ? { instructions: instructions.trim() } : {}),
  };
  const dirty = Object.keys(patch).length > 0;
  const valid = name.trim() !== "" && instructions.length <= PROJECT_INSTRUCTIONS_MAX_LENGTH;

  return (
    <UiDialogFormShell
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && valid) void command.update(patch, "project.update_failed");
      }}
      size="md"
      viewport="adaptiveMax"
    >
      <UiDialogHeader appearance="plain" onClose={onClose} title={t("project.settings_title")} titleId={titleId} />
      <UiDialogBody className="min-h-0 space-y-6" scrollable>
        <ProjectProfileFields
          disabled={busy}
          goal={goal}
          instructions={instructions}
          name={name}
          onGoalChange={setGoal}
          onInstructionsChange={setInstructions}
          onNameChange={setName}
        />
        {command.errorKey ? (
          <UiInlineNotice message={t(command.errorKey)} title={t("project.update_failed")} tone="danger" />
        ) : null}
        {children}
      </UiDialogBody>
      <UiDialogFooter appearance="plain" className="gap-2">
        <UiButton disabled={busy} onClick={onClose} size="sm" variant="surface">
          {t("common.close")}
        </UiButton>
        <UiButton
          aria-busy={command.pending || undefined}
          disabled={busy || !dirty || !valid}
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
  );
}

function LifecycleRow({ action, description }: { action: ReactNode; description: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className={cn("min-w-0", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>{description}</p>
      <div className="shrink-0">{action}</div>
    </div>
  );
}
