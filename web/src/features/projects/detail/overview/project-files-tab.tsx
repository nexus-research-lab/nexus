/**
 * INPUT: projectId、工作目录是否失效与「重新指定目录」入口。
 * OUTPUT: 「文件」tab：工作目录只读树（懒加载、点开文件只读预览）与附加上下文的列表、上传和删除。
 * POS: 项目概览的文件面；资源归 use-project-work-dir-tree / use-project-context-items，本文件只编排视图。
 */
import { ArrowLeft, FileText, FolderSearch, RefreshCw, Trash2, Upload } from "lucide-react";
import { useRef } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { getIntlLocale } from "@/shared/i18n/locale-settings";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiListActionButton } from "@/shared/ui/list/list-action";
import { UiListRow } from "@/shared/ui/list/list-row";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { WorkspaceFileTree } from "@/shared/ui/workspace/tree/workspace-file-tree";

import { formatProjectFileSize } from "../../directory/project-display-model";
import { useProjectContextItems } from "./use-project-context-items";
import { useProjectWorkDirTree } from "./use-project-work-dir-tree";

interface ProjectFilesTabProps {
  onRepickWorkDir: () => void;
  projectId: string;
  workDirMissing: boolean;
}

export function ProjectFilesTab({ onRepickWorkDir, projectId, workDirMissing }: ProjectFilesTabProps) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-3 soft-scrollbar">
      <section className="flex min-h-0 flex-col gap-2">
        <h3 className={getUiTypographyClassName({ role: "sectionTitle", tone: "strong" })}>{t("project.files_work_dir")}</h3>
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
          <WorkDirBrowser projectId={projectId} />
        )}
      </section>
      <ContextItemsSection projectId={projectId} />
    </div>
  );
}

function WorkDirBrowser({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const tree = useProjectWorkDirTree(projectId);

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

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className={getUiTypographyClassName({ role: "sectionTitle", tone: "strong" })}>{t("project.context_title")}</h3>
          <p className={getUiTypographyClassName({ role: "metadata", tone: "muted" })}>{t("project.context_description")}</p>
        </div>
        <UiButton
          aria-busy={context.busy || undefined}
          className="shrink-0"
          disabled={context.busy}
          onClick={() => inputRef.current?.click()}
          size="sm"
          variant="outline"
        >
          <Upload aria-hidden className="h-4 w-4" />
          {t("project.context_upload")}
        </UiButton>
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
        <p className={getUiTypographyClassName({ role: "metadata", tone: "muted" })}>{t("project.context_empty")}</p>
      ) : (
        <div className="flex flex-col gap-0.5">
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
