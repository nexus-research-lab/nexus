/**
 * INPUT: projectId、工作目录路径与是否失效、项目指令，以及「编辑指令」「重新指定目录」入口。
 * OUTPUT: 「上下文」tab：顶栏是目录面包屑与上传 / 刷新；根目录下先是指令卡与附加上下文（拖入即上传），再是工作目录文件表（名称 / 修改时间，逐层进入、只读预览）。
 * POS: 项目概览的上下文面；资源归 use-project-work-dir-browser / use-project-context-items，本文件只编排视图。
 */
import { ArrowLeft, FileText, Folder, FolderSearch, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";

import { formatRelativeTime } from "@/lib/format/relative-time";
import { useI18n } from "@/shared/i18n/i18n-context";
import { getIntlLocale } from "@/shared/i18n/locale-settings";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiListActionButton } from "@/shared/ui/list/list-action";
import { UiListRow } from "@/shared/ui/list/list-row";
import { UiBreadcrumb } from "@/shared/ui/navigation/breadcrumb";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { formatProjectFileSize } from "../../directory/project-display-model";
import { useProjectContextItems } from "./use-project-context-items";
import { useProjectWorkDirBrowser } from "./use-project-work-dir-browser";

interface ProjectContextTabProps {
  instructions: string;
  onEditInstructions: () => void;
  onRepickWorkDir: () => void;
  projectId: string;
  workDir: string;
  workDirMissing: boolean;
}

export function ProjectContextTab({
  instructions,
  onEditInstructions,
  onRepickWorkDir,
  projectId,
  workDir,
  workDirMissing,
}: ProjectContextTabProps) {
  const { t } = useI18n();
  const browser = useProjectWorkDirBrowser(projectId);
  const context = useProjectContextItems(projectId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const pickFiles = () => inputRef.current?.click();
  const segments = browser.dir ? browser.dir.split("/").filter(Boolean) : [];
  const atRoot = segments.length === 0 && !browser.preview;

  // 整个 tab 都能接住拖入的文件，统一交给附加上下文。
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
    <div className="flex min-h-0 flex-1 flex-col" {...dropHandlers}>
      <div className="flex h-11 shrink-0 items-center gap-1 border-b divider-subtle pl-3 pr-2">
        <UiBreadcrumb
          ariaLabel={t("project.files_location")}
          className="min-w-0 flex-1"
          density="compact"
          items={[
            { id: "", label: t("project.files_all"), onSelect: () => browser.openDir(""), title: workDir },
            ...segments.map((segment, index) => ({
              id: segments.slice(0, index + 1).join("/"),
              label: segment,
              onSelect: () => browser.openDir(segments.slice(0, index + 1).join("/")),
            })),
          ]}
        />
        <UiIconButton
          aria-busy={context.busy || undefined}
          aria-label={t("project.context_upload")}
          disabled={context.busy}
          onClick={pickFiles}
          size="sm"
          tooltip={t("project.context_upload")}
          variant="ghost"
        >
          <Plus aria-hidden className="h-4 w-4" />
        </UiIconButton>
        {workDirMissing ? null : (
          <UiIconButton
            aria-label={t("project.files_refresh")}
            onClick={browser.reload}
            size="sm"
            tooltip={t("project.files_refresh")}
            variant="ghost"
          >
            <RefreshCw aria-hidden className="h-3.5 w-3.5" />
          </UiIconButton>
        )}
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
      </div>
      <div className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4 pt-4">
        {context.errorKey ? <UiInlineNotice message={t(context.errorKey)} tone="danger" /> : null}
        {atRoot ? (
          <>
            <InstructionsCard instructions={instructions} onEdit={onEditInstructions} />
            <ContextItems context={context} dragging={dragging} onPick={pickFiles} />
          </>
        ) : null}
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
          <WorkDirFiles browser={browser} />
        )}
      </div>
    </div>
  );
}

/** 叠在浅底上的一张指令卡：露出上半截，点开进入设置的「记忆」栏目（项目指令在其中）。 */
function InstructionsCard({ instructions, onEdit }: { instructions: string; onEdit: () => void }) {
  const { t } = useI18n();
  return (
    <button
      className="block w-full overflow-hidden surface-radius-lg bg-(--surface-control-background) px-5 pt-4 text-left transition-colors hover:bg-(--surface-interactive-hover-background) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--ring)"
      onClick={onEdit}
      type="button"
    >
      <span className="block surface-radius-md rounded-b-none border border-b-0 border-(--divider-subtle-color) bg-(--material-input-background) px-4 pb-4 pt-3">
        <span className={cn("block", getUiTypographyClassName({ role: "supporting", tone: "strong" }))}>
          {t("project.instructions_label")}
        </span>
        <span className={cn("mt-0.5 line-clamp-2 block", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
          {instructions.trim() || t("project.instructions_card_empty")}
        </span>
      </span>
    </button>
  );
}

function ContextItems({
  context,
  dragging,
  onPick,
}: {
  context: ReturnType<typeof useProjectContextItems>;
  dragging: boolean;
  onPick: () => void;
}) {
  const { locale, t } = useI18n();
  return (
    <section className="flex flex-col gap-2">
      <h3 className={getUiTypographyClassName({ role: "metadata", tone: "muted" })}>{t("project.context_title")}</h3>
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
        <button
          className={cn(
            "w-full surface-radius-md border border-dashed border-(--divider-subtle-color) px-4 py-6 text-center transition-colors hover:bg-(--surface-interactive-hover-background) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--ring)",
            dragging && "border-(--divider-strong-color) bg-(--surface-interactive-hover-background)",
            getUiTypographyClassName({ role: "supporting", tone: "muted" }),
          )}
          onClick={onPick}
          type="button"
        >
          {t("project.context_drop_hint")}
        </button>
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

function WorkDirFiles({ browser }: { browser: ReturnType<typeof useProjectWorkDirBrowser> }) {
  const { locale, t } = useI18n();
  const { listing, preview } = browser;

  if (preview) {
    return (
      <div className="flex min-h-0 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <UiButton onClick={browser.closeFile} size="xs" variant="ghost">
            <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
            {t("project.files_back")}
          </UiButton>
          <span className={cn("min-w-0 truncate font-mono", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
            {preview.path}
          </span>
        </div>
        {preview.errorKey ? (
          <UiInlineNotice message={t(preview.errorKey)} tone="danger" />
        ) : preview.content ? (
          <pre className={cn(
            "soft-scrollbar max-h-[60vh] overflow-auto whitespace-pre-wrap break-words surface-radius-md bg-(--surface-control-background) p-3",
            getUiTypographyClassName({ role: "code" }),
          )}>
            {preview.content.content}
          </pre>
        ) : (
          <UiResourceState size="sm" state="loading" title={t("common.loading")} variant="plain" />
        )}
      </div>
    );
  }

  return (
    <section className="flex flex-col">
      <div className={cn(
        "flex items-center justify-between gap-3 border-b divider-subtle px-2 pb-2",
        getUiTypographyClassName({ role: "metadata", tone: "muted" }),
      )}>
        <span>{t("project.files_name")}</span>
        <span>{t("project.files_modified")}</span>
      </div>
      {listing.loading ? (
        <UiResourceState className="pt-4" size="sm" state="loading" title={t("common.loading")} variant="plain" />
      ) : listing.errorKey ? (
        <UiResourceState
          className="pt-4"
          impact={t(listing.errorKey)}
          primaryAction={{
            icon: <RefreshCw className="h-3.5 w-3.5" />,
            label: t("state.retry"),
            onClick: browser.reload,
          }}
          size="sm"
          state="error"
          title={t("project.files_failed")}
        />
      ) : listing.entries.length === 0 ? (
        <p className={cn("px-2 pt-4", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>{t("project.files_empty")}</p>
      ) : (
        <div className="flex flex-col gap-0.5 pt-1">
          {listing.entries.map((entry) => (
            <UiListRow
              density="compact"
              description={entry.is_dir
                ? t("project.files_folder")
                : formatProjectFileSize(entry.size ?? 0, getIntlLocale(locale))}
              key={entry.path}
              leading={entry.is_dir
                ? <Folder aria-hidden className="h-5 w-5 shrink-0 text-(--icon-default)" />
                : <FileText aria-hidden className="h-5 w-5 shrink-0 text-(--icon-default)" />}
              onClick={() => (entry.is_dir ? browser.openDir(entry.path) : void browser.openFile(entry.path))}
              right={(
                <span className={cn("shrink-0 tabular-nums", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
                  {formatRelativeTime(Date.parse(entry.modified_at), locale, { compact: true })}
                </span>
              )}
              title={entry.name}
            />
          ))}
        </div>
      )}
    </section>
  );
}
