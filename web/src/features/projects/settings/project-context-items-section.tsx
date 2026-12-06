/**
 * INPUT: 当前项目 ID 与附加上下文资源（useProjectContextItems）。
 * OUTPUT: 项目设置里的「附加上下文」管理区：支持拖放上传、点按上传、文件列表与删除。
 * POS: 项目设置的附加上下文栏目视图；上传与删除实时生效，不经底部保存按钮。
 */
import { FileText, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { getIntlLocale } from "@/shared/i18n/locale-settings";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiListActionButton } from "@/shared/ui/list/list-action";
import { UiListRow } from "@/shared/ui/list/list-row";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { formatProjectFileSize } from "../directory/project-display-model";
import { useProjectContextItems } from "./use-project-context-items";

export function ProjectContextItemsSection({ projectId }: { projectId: string }) {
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
    <div className="flex min-w-0 flex-col gap-3" {...dropHandlers}>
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
        <button
          className={cn(
            "w-full surface-radius-md border border-dashed border-(--divider-subtle-color) px-4 py-8 text-center transition-colors hover:bg-(--surface-interactive-hover-background) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--ring)",
            dragging && "border-(--divider-strong-color) bg-(--surface-interactive-hover-background)",
            getUiTypographyClassName({ role: "supporting", tone: "muted" }),
          )}
          onClick={pickFiles}
          type="button"
        >
          {t("project.context_drop_hint")}
        </button>
      ) : (
        <>
          <div
            className={cn(
              "flex flex-col gap-0.5 surface-radius-md transition-colors",
              dragging && "bg-(--surface-interactive-hover-background)",
            )}
          >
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
          <div>
            <UiButton
              aria-busy={context.busy || undefined}
              disabled={context.busy}
              onClick={pickFiles}
              size="sm"
              type="button"
              variant="surface"
            >
              <Plus aria-hidden className="h-4 w-4" />
              {t("project.context_upload")}
            </UiButton>
          </div>
        </>
      )}
    </div>
  );
}
