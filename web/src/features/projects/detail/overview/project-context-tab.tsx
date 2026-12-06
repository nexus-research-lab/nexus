/**
 * INPUT: projectId、工作目录是否失效、项目指令，以及「编辑指令」「重新指定目录」入口。
 * OUTPUT: 「上下文」tab，没有顶栏：根目录下先是项目指令（一行预览，点开编辑）与附加上下文（拖入或点 + 上传），再是工作目录文件表（名称 / 修改时间，逐层进入、子目录与预览顶部有返回、只读预览）。
 * POS: 项目概览的上下文面；资源归 use-project-work-dir-browser / use-project-context-items，本文件只编排视图。
 */
import { ArrowLeft, Code2, Download, Eye, FileText, Folder, FolderOpen, FolderSearch, Pencil, Plus, RefreshCw, ScrollText, Trash2 } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";

import { HtmlFilePreview } from "@/features/conversation/shared/editor/media/html-file-preview";
import { useWorkspaceFileExternalAction } from "@/hooks/agent/use-workspace-file-external-action";
import { getProjectWorkDirFilePreviewUrl } from "@/lib/api/project/project-api";
import { formatRelativeTime } from "@/lib/format/relative-time";
import { useI18n } from "@/shared/i18n/i18n-context";
import { getIntlLocale } from "@/shared/i18n/locale-settings";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { FeedbackBannerViewport } from "@/shared/ui/feedback/feedback-banner-viewport";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiListActionButton } from "@/shared/ui/list/list-action";
import { UiListRow } from "@/shared/ui/list/list-row";
import { UiMarkdownContent } from "@/shared/ui/markdown/markdown-content";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { formatProjectFileSize } from "../../directory/project-display-model";
import { useProjectContextItems } from "./use-project-context-items";
import { useProjectWorkDirBrowser, type WorkDirPreview } from "./use-project-work-dir-browser";

interface ProjectContextTabProps {
  instructions: string;
  onEditInstructions: () => void;
  onRepickWorkDir: () => void;
  projectId: string;
  requestedFile?: { path: string; token: number } | null;
  visible?: boolean;
  workDirMissing: boolean;
}

export function ProjectContextTab({
  instructions,
  onEditInstructions,
  onRepickWorkDir,
  projectId,
  requestedFile = null,
  visible = true,
  workDirMissing,
}: ProjectContextTabProps) {
  const { t } = useI18n();
  const browser = useProjectWorkDirBrowser(projectId, requestedFile);
  const context = useProjectContextItems(projectId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const pickFiles = () => inputRef.current?.click();
  const atRoot = !browser.dir && !browser.preview;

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
      <div className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4 pt-3">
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
          <WorkDirFiles browser={browser} projectId={projectId} visible={visible} />
        )}
      </div>
    </div>
  );
}

/** 项目指令：与「附加上下文」同样是小标题加内容，一行预览指令，点开进入设置的「记忆」栏目编辑。 */
function InstructionsCard({ instructions, onEdit }: { instructions: string; onEdit: () => void }) {
  const { t } = useI18n();
  const text = instructions.trim();
  return (
    <section className="flex flex-col gap-2">
      <h3 className={getUiTypographyClassName({ role: "metadata", tone: "muted" })}>{t("project.settings_instructions_title")}</h3>
      <UiListRow
        density="dense"
        leading={<ScrollText aria-hidden className="h-4 w-4 shrink-0 text-(--icon-default)" />}
        onClick={onEdit}
        right={<Pencil aria-hidden className="h-3.5 w-3.5 shrink-0 text-(--icon-muted)" />}
        title={(
          <span className={cn("block truncate", getUiTypographyClassName({ role: "supporting", tone: text ? "default" : "muted", weight: "regular" }))}>
            {text || t("project.instructions_card_empty")}
          </span>
        )}
      />
    </section>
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
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className={getUiTypographyClassName({ role: "metadata", tone: "muted" })}>{t("project.context_title")}</h3>
        {context.items.length > 0 ? (
          <UiIconButton
            aria-busy={context.busy || undefined}
            aria-label={t("project.context_upload")}
            disabled={context.busy}
            onClick={onPick}
            size="xs"
            tooltip={t("project.context_upload")}
            variant="ghost"
          >
            <Plus aria-hidden className="h-3.5 w-3.5" />
          </UiIconButton>
        ) : null}
      </div>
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

function WorkDirFilePreview({
  onClose,
  preview,
  projectId,
  visible,
}: {
  onClose: () => void;
  preview: WorkDirPreview;
  projectId: string;
  visible: boolean;
}) {
  const { t } = useI18n();
  const [showSource, setShowSource] = useState(false);
  const fileName = preview.path.split("/").at(-1) ?? preview.path;
  const external = useWorkspaceFileExternalAction({
    agentId: null,
    fileName,
    path: preview.path,
    sourceKey: `project-preview:${projectId}`,
  });
  const ExternalIcon = external.copy.mode === "reveal" ? FolderOpen : Download;
  const canToggleSource = preview.kind === "html" || preview.kind === "markdown";
  const previewUrl = getProjectWorkDirFilePreviewUrl(projectId, preview.path);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <UiButton onClick={onClose} size="xs" variant="ghost">
          <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
          {t("login.skip")}
        </UiButton>
        <span className={cn("min-w-0 flex-1 truncate font-mono", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
          {preview.path}
        </span>
        {canToggleSource ? (
          <UiIconButton
            aria-label={showSource ? t("workspace_file.preview") : t("markdown.mermaid.source")}
            aria-pressed={showSource}
            onClick={() => setShowSource((value) => !value)}
            size="xs"
            tooltip={showSource ? t("workspace_file.preview") : t("markdown.mermaid.source")}
            variant="ghost"
          >
            {showSource ? <Eye aria-hidden className="h-3.5 w-3.5" /> : <Code2 aria-hidden className="h-3.5 w-3.5" />}
          </UiIconButton>
        ) : null}
        <UiIconButton
          aria-label={external.copy.ariaLabel}
          disabled={external.disabled}
          onClick={external.onAction}
          size="xs"
          tooltip={external.copy.label}
          variant="ghost"
        >
          <ExternalIcon aria-hidden className="h-3.5 w-3.5" />
        </UiIconButton>
      </div>
      <FeedbackBannerViewport item={external.failure} />
      {preview.errorKey ? (
        <UiInlineNotice message={t(preview.errorKey)} tone="danger" />
      ) : preview.kind === "image" ? (
        <div className="flex min-h-[40vh] flex-1 items-center justify-center overflow-auto surface-radius-md bg-(--surface-control-background) p-4">
          <img alt={fileName} className="max-h-full max-w-full object-contain" src={previewUrl} />
        </div>
      ) : preview.kind === "pdf" ? (
        <div className="min-h-[60vh] flex-1 overflow-hidden surface-radius-md border border-(--divider-subtle-color)">
          <iframe className="block h-full min-h-[60vh] w-full border-0" sandbox="allow-downloads allow-same-origin" src={previewUrl} title={fileName} />
        </div>
      ) : preview.content ? (
        preview.kind === "html" && !showSource ? (
          <div className="flex min-h-[60vh] flex-1 flex-col overflow-hidden surface-radius-md border border-(--divider-subtle-color)">
            <HtmlFilePreview content={preview.content.content} isVisible={visible} title={fileName} />
          </div>
        ) : preview.kind === "markdown" && !showSource ? (
          <div className="soft-scrollbar min-h-0 flex-1 overflow-y-auto surface-radius-md bg-(--surface-control-background) p-3">
            <UiMarkdownContent
              content={preview.content.content}
              getFilePreviewUrl={(path) => getProjectWorkDirFilePreviewUrl(projectId, path)}
              mermaidShowHeader={false}
            />
          </div>
        ) : (
          <pre className={cn(
            "soft-scrollbar max-h-[60vh] overflow-auto whitespace-pre-wrap break-words surface-radius-md bg-(--surface-control-background) p-3",
            getUiTypographyClassName({ role: "code" }),
          )}>
            {preview.content.content}
          </pre>
        )
      ) : (
        <UiResourceState size="sm" state="loading" title={t("common.loading")} variant="plain" />
      )}
    </div>
  );
}

function WorkDirFiles({
  browser,
  projectId,
  visible,
}: {
  browser: ReturnType<typeof useProjectWorkDirBrowser>;
  projectId: string;
  visible: boolean;
}) {
  const { locale, t } = useI18n();
  const { listing, preview } = browser;

  if (preview) {
    return (
      <WorkDirFilePreview
        key={preview.path}
        onClose={browser.closeFile}
        preview={preview}
        projectId={projectId}
        visible={visible}
      />
    );
  }

  const parentDir = browser.dir.split("/").filter(Boolean).slice(0, -1).join("/");
  return (
    <section className="flex flex-col">
      {browser.dir ? (
        <div className="flex min-w-0 items-center gap-2 pb-2">
          <UiButton onClick={() => browser.openDir(parentDir)} size="xs" variant="ghost">
            <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
            {t("login.skip")}
          </UiButton>
          <span className={cn("min-w-0 truncate font-mono", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
            {browser.dir}
          </span>
        </div>
      ) : null}
      <div className={cn(
        "flex items-center justify-between gap-3 border-b divider-subtle px-2 pb-2",
        getUiTypographyClassName({ role: "metadata", tone: "muted" }),
      )}>
        <span>{t("capability.custom_mcp_name")}</span>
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
            // 单行：图标已区分文件夹与文件，不再重复「文件夹」或体积。
            <UiListRow
              density="dense"
              key={entry.path}
              leading={entry.is_dir
                ? <Folder aria-hidden className="h-4 w-4 shrink-0 text-(--icon-default)" />
                : <FileText aria-hidden className="h-4 w-4 shrink-0 text-(--icon-default)" />}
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
