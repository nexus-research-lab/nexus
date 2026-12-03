/**
 * INPUT: projectId、工作目录路径、目录是否失效与「重新指定目录」入口。
 * OUTPUT: 「文件」tab：两个同构分区——工作目录（路径、刷新、只读树与只读预览）与附加上下文（上传、拖入、列表与删除）。
 * POS: 项目概览的文件面；资源归 use-project-work-dir-tree / use-project-context-items，本文件只编排视图。
 */
import { ArrowLeft, FileText, FolderSearch, RefreshCw, Trash2, Upload } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { getIntlLocale } from "@/shared/i18n/locale-settings";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiListActionButton } from "@/shared/ui/list/list-action";
import { UiListRow } from "@/shared/ui/list/list-row";
import { UiPanel } from "@/shared/ui/panel";
import { UiTooltip } from "@/shared/ui/overlay/tooltip";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { WorkspaceFileTree } from "@/shared/ui/workspace/tree/workspace-file-tree";

import { formatProjectFileSize } from "../../directory/project-display-model";
import { useProjectContextItems } from "./use-project-context-items";
import { useProjectWorkDirTree } from "./use-project-work-dir-tree";

interface ProjectFilesTabProps {
  onRepickWorkDir: () => void;
  projectId: string;
  workDir: string;
  workDirMissing: boolean;
}

export function ProjectFilesTab({ onRepickWorkDir, projectId, workDir, workDirMissing }: ProjectFilesTabProps) {
  const { t } = useI18n();
  const tree = useProjectWorkDirTree(projectId);
  return (
    <div className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-3 pb-4 pt-3">
      <section className="flex flex-col gap-2">
        <FilesSectionHeader
          action={workDirMissing ? null : (
            <UiIconButton
              aria-label={t("project.files_refresh")}
              onClick={tree.reloadRoot}
              size="sm"
              tooltip={t("project.files_refresh")}
              variant="ghost"
            >
              <RefreshCw aria-hidden className="h-3.5 w-3.5" />
            </UiIconButton>
          )}
          description={(
            <UiTooltip label={workDir}>
              <span className="block truncate font-mono">{workDir}</span>
            </UiTooltip>
          )}
          title={t("project.files_work_dir")}
        />
        {workDirMissing ? (
          <UiResourceState
            impact={t("project.work_dir_missing_impact")}
            primaryAction={{
              icon: <FolderSearch className="h-3.5 w-3.5" />,
              label: t("project.work_dir_repick"),
              onClick: onRepickWorkDir,
            }}
            size="sm"
            state="error"
            title={t("project.state_work_dir_missing")}
            tone="warning"
          />
        ) : (
          <WorkDirBrowser tree={tree} />
        )}
      </section>
      <ContextItemsSection projectId={projectId} />
    </div>
  );
}

/** 两个分区共用的头部：分区标题 + 一行说明，右侧至多一个图标动作。 */
function FilesSectionHeader({ action, description, title }: { action?: ReactNode; description: ReactNode; title: string }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h3 className={getUiTypographyClassName({ role: "sectionTitle", tone: "strong" })}>{title}</h3>
        <div className={cn("min-w-0", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>{description}</div>
      </div>
      {action ? <div className="-mr-1 -mt-1 shrink-0">{action}</div> : null}
    </div>
  );
}

function WorkDirBrowser({ tree }: { tree: ReturnType<typeof useProjectWorkDirTree> }) {
  const { t } = useI18n();

  if (tree.preview) {
    return (
      <div className="flex min-h-0 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <UiButton onClick={tree.closeFile} size="xs" variant="ghost">
            <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
            {t("project.files_back")}
          </UiButton>
          <span className={cn("min-w-0 truncate font-mono", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
            {tree.preview.path}
          </span>
        </div>
        {tree.preview.errorKey ? (
          <UiInlineNotice message={t(tree.preview.errorKey)} tone="danger" />
        ) : tree.preview.content ? (
          <pre className={cn(
            "soft-scrollbar max-h-[60vh] overflow-auto whitespace-pre-wrap break-words surface-radius-md bg-(--surface-control-background) p-3",
            getUiTypographyClassName({ role: "code" }),
          )}>
            {tree.preview.content.content}
          </pre>
        ) : (
          <UiResourceState size="sm" state="loading" title={t("common.loading")} variant="plain" />
        )}
      </div>
    );
  }
  if (tree.rootErrorKey) {
    return (
      <UiResourceState
        impact={t(tree.rootErrorKey)}
        primaryAction={{
          icon: <RefreshCw className="h-3.5 w-3.5" />,
          label: t("state.retry"),
          onClick: tree.reloadRoot,
        }}
        size="sm"
        state="error"
        title={t("project.files_failed")}
      />
    );
  }
  if (tree.entries.length === 0) {
    return tree.loadingDirectories.has("")
      ? <UiResourceState size="sm" state="loading" title={t("common.loading")} variant="plain" />
      : <p className={getUiTypographyClassName({ role: "metadata", tone: "muted" })}>{t("project.files_empty")}</p>;
  }
  return (
    <WorkspaceFileTree
      activePath={null}
      entries={tree.entries}
      focusedDirectoryPath={null}
      loadingDirectories={tree.loadingDirectories}
      onClickDirectory={() => undefined}
      onClickFile={(path) => void tree.openFile(path)}
      onExpandDirectory={(path) => void tree.loadDirectory(path)}
    />
  );
}

function ContextItemsSection({ projectId }: { projectId: string }) {
  const { locale, t } = useI18n();
  const context = useProjectContextItems(projectId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const pickFiles = () => inputRef.current?.click();
  const acceptsDrop = (event: DragEvent) => !context.busy && event.dataTransfer.types.includes("Files");
  const dropHandlers = {
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDragOver: (event: DragEvent) => {
      if (!acceptsDrop(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    onDrop: (event: DragEvent) => {
      if (!acceptsDrop(event)) return;
      event.preventDefault();
      setDragging(false);
      const files = [...event.dataTransfer.files];
      if (files.length > 0) void context.upload(files);
    },
  };

  return (
    <section className="flex flex-col gap-2" {...dropHandlers}>
      <FilesSectionHeader
        action={(
          <UiIconButton
            aria-busy={context.busy || undefined}
            aria-label={t("project.context_upload")}
            disabled={context.busy}
            onClick={pickFiles}
            size="sm"
            tooltip={t("project.context_upload")}
            variant="ghost"
          >
            <Upload aria-hidden className="h-3.5 w-3.5" />
          </UiIconButton>
        )}
        description={t("project.context_description")}
        title={t("project.context_title")}
      />
      <input
        className="hidden"
        multiple
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length > 0) void context.upload(files);
        }}
        ref={inputRef}
        type="file"
      />
      {context.errorKey ? <UiInlineNotice message={t(context.errorKey)} tone="danger" /> : null}
      {context.loading ? (
        <UiResourceState size="sm" state="loading" title={t("common.loading")} variant="plain" />
      ) : context.loadFailed ? (
        <UiResourceState
          impact={t("state.read_failure_impact")}
          primaryAction={{
            icon: <RefreshCw className="h-3.5 w-3.5" />,
            label: t("state.retry"),
            onClick: () => void context.reload(),
          }}
          size="sm"
          state="error"
          title={t("project.context_failed")}
        />
      ) : context.items.length === 0 ? (
        <UiPanel
          className={cn(
            "flex flex-col items-center gap-2 text-center transition-colors",
            dragging && "border-(--divider-strong-color) bg-(--surface-interactive-hover-background)",
          )}
          padding="md"
          variant="dashed"
        >
          <p className={getUiTypographyClassName({ role: "supporting", tone: "muted" })}>{t("project.context_drop_hint")}</p>
          <UiButton aria-busy={context.busy || undefined} disabled={context.busy} onClick={pickFiles} size="sm" variant="surface">
            <Upload aria-hidden className="h-4 w-4" />
            {t("project.context_upload")}
          </UiButton>
        </UiPanel>
      ) : (
        <div className={cn(
          "flex flex-col gap-0.5 surface-radius-md transition-colors",
          dragging && "bg-(--surface-interactive-hover-background)",
        )}>
          {context.items.map((item) => (
            <UiListRow
              density="dense"
              key={item.item_id}
              leading={<FileText aria-hidden className="h-4 w-4 shrink-0 text-(--icon-default)" />}
              meta={(
                <span className={cn("shrink-0", getUiTypographyClassName({ role: "caption", tone: "muted" }))}>
                  {formatProjectFileSize(item.size, getIntlLocale(locale))}
                </span>
              )}
              right={(
                <UiListActionButton
                  disabled={context.busy}
                  onClick={() => void context.remove(item.item_id)}
                  size="sm"
                  title={t("common.delete")}
                  tone="danger"
                  type="button"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </UiListActionButton>
              )}
              title={item.label}
            />
          ))}
        </div>
      )}
    </section>
  );
}
