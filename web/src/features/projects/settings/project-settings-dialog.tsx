/**
 * INPUT: 当前权威 Project、打开时的栏目、更新 / 删除成功回调与「重新指定目录」入口。
 * OUTPUT: 左侧栏目、右侧内容的项目设置弹窗：常规（名称与图标、暂停、归档、删除）、记忆（项目指令 + 自动记忆文件列表）、工作目录；名称与指令由底部保存按 revision 写入，记忆文件由 `features/memory` 的 MemoryView 各自保存。
 * POS: 项目设置的唯一视图；修改走 use-project-update 的 revision 条件写入，版本冲突后草稿重置为最新内容。
 */
import { Archive, ArchiveRestore, Brain, FolderOpen, FolderSearch, LoaderCircle, Paperclip, Pause, Play, Settings2, Trash2 } from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";

import { MemoryView } from "@/features/memory/memory-view";
import { deleteProjectApi } from "@/lib/api/project/project-api";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { ConfirmDialog } from "@/shared/ui/dialog/decision/decision-dialog";
import {
  UiDialogBackdrop,
  UiDialogFooter,
  UiDialogFormShell,
  UiDialogHeader,
  UiDialogPortal,
} from "@/shared/ui/dialog/dialog";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiTextarea } from "@/shared/ui/form/form-control";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { PROJECT_INSTRUCTIONS_MAX_LENGTH, type Project } from "@/types/project/project";

import { getProjectErrorKey } from "../directory/project-display-model";
import { removeProjectFromDirectory } from "../directory/project-directory-resource";
import { ProjectContextItemsSection } from "./project-context-items-section";
import { createProjectMemorySource } from "./project-memory-source";
import { ProjectNameInput } from "./project-profile-fields";
import { type ProjectPatch, useProjectUpdate } from "./use-project-update";

export type ProjectSettingsSection = "general" | "context" | "memory" | "work_dir";

const SECTIONS = [
  { icon: Settings2, key: "general", labelKey: "settings.tabs.general" },
  { icon: Paperclip, key: "context", labelKey: "project.context_title" },
  { icon: Brain, key: "memory", labelKey: "agent_options.nav.memory" },
  { icon: FolderOpen, key: "work_dir", labelKey: "project.work_dir_label" },
] as const satisfies ReadonlyArray<{ key: ProjectSettingsSection; labelKey: TranslationKey; icon: unknown }>;

interface ProjectSettingsDialogProps {
  /** 打开时先显示的栏目；概览里的指令卡直接打开「记忆」（项目指令在其中）。 */
  initialSection?: ProjectSettingsSection;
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
  initialSection = "general",
  onClose,
  onDeleted,
  onRepickWorkDir,
  onUpdated,
  project,
}: ProjectSettingsDialogProps) {
  const { t } = useI18n();
  const titleId = useId();
  const command = useProjectUpdate(project, onUpdated);
  const [section, setSection] = useState<ProjectSettingsSection>(initialSection);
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

  const lifecycle = (
    <>
      <SettingsRow
        action={(
          <UiButton
            disabled={busy || project.status === "archived"}
            onClick={() => void command.update(
              { status: project.status === "paused" ? "active" : "paused" },
              "project.update_failed",
            )}
            size="sm"
            variant="surface"
          >
            {project.status === "paused" ? <Play aria-hidden className="h-4 w-4" /> : <Pause aria-hidden className="h-4 w-4" />}
            {t(project.status === "paused" ? "project.resume" : "project.pause")}
          </UiButton>
        )}
        description={t("project.pause_description")}
        title={t("project.pause_title")}
      />
      <SettingsRow
        action={(
          <UiButton
            disabled={busy}
            onClick={() => void command.update(
              { status: project.status === "archived" ? "active" : "archived" },
              "project.update_failed",
            )}
            size="sm"
            variant="surface"
          >
            {project.status === "archived" ? <ArchiveRestore aria-hidden className="h-4 w-4" /> : <Archive aria-hidden className="h-4 w-4" />}
            {t(project.status === "archived" ? "project.unarchive" : "project.archive")}
          </UiButton>
        )}
        description={t("project.archive_description")}
        title={t("project.archive_title")}
      />
      <h4 className={cn("pt-4", getUiTypographyClassName({ role: "body", tone: "strong", weight: "semibold" }))}>
        {t("project.danger_zone")}
      </h4>
      <SettingsRow
        action={(
          <UiButton disabled={busy} onClick={() => setConfirmingDelete(true)} size="sm" tone="danger" variant="surface">
            <Trash2 aria-hidden className="h-4 w-4" />
            {t("common.delete")}
          </UiButton>
        )}
        description={t("project.delete_description")}
        title={t("project.delete")}
      />
    </>
  );

  const workDir = (
    <div className="flex min-w-0 items-center gap-3">
      <p
        className={cn("min-w-0 flex-1 truncate font-mono", getUiTypographyClassName({ role: "supporting", tone: "default" }))}
        title={project.work_dir}
      >
        {project.work_dir}
      </p>
      <UiButton disabled={busy} onClick={onRepickWorkDir} size="sm" variant="surface">
        <FolderSearch aria-hidden className="h-4 w-4" />
        {t("project.work_dir_repick")}
      </UiButton>
    </div>
  );

  return (
    <UiDialogPortal>
      <UiDialogBackdrop labelledBy={titleId} layer="dialog" onClose={close}>
        {/* revision 变化（保存成功或冲突读回）时重置草稿，避免在旧版本上继续编辑。 */}
        <ProfileForm
          busy={busy}
          command={command}
          key={project.revision}
          lifecycle={lifecycle}
          onClose={close}
          onSectionChange={setSection}
          project={project}
          section={section}
          titleId={titleId}
          workDir={workDir}
        />
      </UiDialogBackdrop>
      <ConfirmDialog
        busy={deleting}
        confirmText={t("common.delete")}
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
  command,
  lifecycle,
  onClose,
  onSectionChange,
  project,
  section,
  titleId,
  workDir,
}: {
  busy: boolean;
  command: ReturnType<typeof useProjectUpdate>;
  lifecycle: ReactNode;
  onClose: () => void;
  onSectionChange: (section: ProjectSettingsSection) => void;
  project: Project;
  section: ProjectSettingsSection;
  titleId: string;
  workDir: ReactNode;
}) {
  const { t } = useI18n();
  const nameId = useId();
  const instructionsId = useId();
  const memorySource = useMemo(() => createProjectMemorySource(project.project_id), [project.project_id]);
  const [name, setName] = useState(project.name);
  const [instructions, setInstructions] = useState(project.instructions);
  const patch: ProjectPatch = {
    ...(name.trim() !== project.name ? { name: name.trim() } : {}),
    ...(instructions.trim() !== project.instructions ? { instructions: instructions.trim() } : {}),
  };
  const dirty = Object.keys(patch).length > 0;
  const instructionsTooLong = instructions.length > PROJECT_INSTRUCTIONS_MAX_LENGTH;
  const valid = name.trim() !== "" && !instructionsTooLong;
  const sectionLabel = t(SECTIONS.find((item) => item.key === section)?.labelKey ?? "settings.tabs.general");

  return (
    <UiDialogFormShell
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && valid) void command.update(patch, "project.update_failed");
      }}
      size="xl"
      viewport="adaptive"
    >
      <UiDialogHeader appearance="plain" onClose={onClose} title={t("project.settings_title")} titleId={titleId} />
      {/* 弹窗高度固定，切换栏目不跳动；栏目内容超出时只在右侧内容区内滚动，上下分隔线收住滚动边缘。 */}
      <div className="flex min-h-0 flex-1 border-y border-(--divider-subtle-color) max-md:flex-col">
        <nav
          aria-label={t("project.settings_title")}
          className="flex w-52 shrink-0 flex-col gap-1 border-r border-(--divider-subtle-color) p-3 max-md:w-full max-md:flex-row max-md:overflow-x-auto max-md:border-r-0 max-md:border-b"
        >
          {SECTIONS.map(({ icon: Icon, key, labelKey }) => (
            <UiButton
              aria-current={section === key ? "page" : undefined}
              className="w-full justify-start text-left max-md:w-auto"
              key={key}
              onClick={() => onSectionChange(key)}
              size="md"
              variant="ghost"
            >
              <Icon aria-hidden className="h-4 w-4" />
              {t(labelKey)}
            </UiButton>
          ))}
        </nav>
        <div className="soft-scrollbar flex min-h-0 min-w-0 flex-1 flex-col space-y-6 overflow-y-auto px-8 py-6">
          <h3 className={getUiTypographyClassName({ role: "pageTitle", tone: "strong" })}>{sectionLabel}</h3>
          {command.errorKey ? (
            <UiInlineNotice message={t(command.errorKey)} title={t("project.update_failed")} tone="danger" />
          ) : null}
          {section === "general" ? (
            <>
              <SettingsRow
                action={(
                  <div className="w-64 max-sm:w-full">
                    <ProjectNameInput disabled={busy} id={nameId} onChange={setName} value={name} />
                  </div>
                )}
                labelFor={nameId}
                title={t("project.name_and_icon")}
              />
              {lifecycle}
            </>
          ) : null}
          {section === "context" ? (
            <ProjectContextItemsSection projectId={project.project_id} />
          ) : null}
          {section === "work_dir" ? (
            <>
              <SettingsBlock description={t("project.work_dir_settings_description")} title={t("project.work_dir_label")}>
                {workDir}
              </SettingsBlock>
            </>
          ) : null}
          {section === "memory" ? (
            <>
              <SettingsBlock
                description={t("project.settings_instructions_description")}
                labelFor={instructionsId}
                title={t("project.settings_instructions_title")}
              >
                <UiTextarea
                  aria-invalid={instructionsTooLong || undefined}
                  disabled={busy}
                  id={instructionsId}
                  onChange={(event) => setInstructions(event.target.value)}
                  placeholder={t("project.instructions_placeholder")}
                  rows={6}
                  value={instructions}
                />
                <p
                  className={cn(
                    "mt-2 text-right tabular-nums",
                    getUiTypographyClassName({ role: "metadata", tone: instructionsTooLong ? "danger" : "muted" }),
                  )}
                >
                  {t("project.instructions_count", { count: instructions.length, max: PROJECT_INSTRUCTIONS_MAX_LENGTH })}
                </p>
              </SettingsBlock>
              <SettingsBlock
                description={t("project.settings_auto_memory_description")}
                title={t("project.settings_auto_memory_title")}
              >
                {/* 文件列表随内容撑高、由栏目整体滚动；点开文件在原处显示正文，保存与删除由记忆组件自己完成。 */}
                <div className="-mx-3 flex min-w-0 flex-col">
                  <MemoryView catalog="files" source={memorySource} />
                </div>
              </SettingsBlock>
            </>
          ) : null}
        </div>
      </div>
      <UiDialogFooter appearance="plain" className="gap-2 py-4">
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

/** 设置行：左侧标题与说明，右侧控件；窄窗时控件换到下一行。 */
function SettingsRow({
  action,
  description,
  labelFor,
  title,
}: {
  action: ReactNode;
  description?: string;
  labelFor?: string;
  title: string;
}) {
  const TitleTag = labelFor ? "label" : "p";
  return (
    <div className="flex items-center justify-between gap-4 max-sm:flex-col max-sm:items-start">
      <div className="min-w-0 flex-1">
        <TitleTag
          className={getUiTypographyClassName({ role: "body", tone: "strong" })}
          {...(labelFor ? { htmlFor: labelFor } : {})}
        >
          {title}
        </TitleTag>
        {description ? (
          <p className={cn("mt-0.5", getUiTypographyClassName({ role: "supporting", tone: "muted" }))}>{description}</p>
        ) : null}
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  );
}

/** 设置块：标题与一句说明在上，内容在下；记忆与工作目录这类整块内容用它，不再套框。 */
function SettingsBlock({
  children,
  description,
  labelFor,
  title,
}: {
  children: ReactNode;
  description: string;
  labelFor?: string;
  title: string;
}) {
  const TitleTag = labelFor ? "label" : "h4";
  return (
    <section className="flex min-w-0 flex-col">
      <TitleTag
        className={getUiTypographyClassName({ role: "body", tone: "strong", weight: "semibold" })}
        {...(labelFor ? { htmlFor: labelFor } : {})}
      >
        {title}
      </TitleTag>
      <p className={cn("mt-1 mb-3", getUiTypographyClassName({ role: "supporting", tone: "muted" }))}>{description}</p>
      {children}
    </section>
  );
}
