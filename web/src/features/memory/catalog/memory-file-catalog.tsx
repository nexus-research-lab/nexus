/**
 * INPUT: 已投影的记忆分区与打开文档的动作。
 * OUTPUT: 文件式记忆目录：「每次都会读取」下是索引 MEMORY.md，「记忆文件」下每行是文件名（下划线）、摘要与更新时间三列，行间细分隔线，点击打开正文。
 * POS: 项目设置里的记忆目录；随内容撑高、由外层滚动，不提供搜索与类型筛选，不读取正文或解释路径协议。
 */
import { formatRelativeTime } from "@/lib/format/relative-time";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { MemoryDocument, MemoryMaintenanceStatus } from "@/types/memory/memory";

import type { MemoryCatalogSection } from "./memory-catalog-model";

interface MemoryFileCatalogProps {
  maintenance?: MemoryMaintenanceStatus | null;
  onSelectDocument: (path: string) => void;
  sections: MemoryCatalogSection[];
  truncated: boolean;
}

export function MemoryFileCatalog({ maintenance, onSelectDocument, sections, truncated }: MemoryFileCatalogProps) {
  const { t } = useI18n();
  const index = sections.find((section) => section.key === "index")?.rows ?? [];
  const documents = sections.find((section) => section.key === "documents")?.rows ?? [];
  return (
    <div className="nexus-memory-catalog flex min-w-0 flex-col gap-8 pb-3">
      <MaintenanceStatusRow maintenance={maintenance ?? null} />
      {index.length > 0 ? (
        <FileGroup label={t("capability.memory_files_always_read")}>
          {index.map(({ document }) => (
            <FileRow document={document} key={document.path} onSelect={onSelectDocument} />
          ))}
        </FileGroup>
      ) : null}
      <FileGroup label={t("composer.context_category_memory_files")}>
        {documents.map(({ document }) => (
          <FileRow document={document} key={document.path} onSelect={onSelectDocument} />
        ))}
        {documents.length === 0 ? (
          <UiResourceState size="sm" state="empty" title={t("capability.memory_empty_title")} variant="plain" />
        ) : null}
      </FileGroup>
      {truncated ? (
        <p className={cn("px-3", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
          {t("capability.memory_truncated")}
        </p>
      ) : null}
    </div>
  );
}

function MaintenanceStatusRow({ maintenance }: { maintenance: MemoryMaintenanceStatus | null }) {
  const { locale, t } = useI18n();
  if (!maintenance) {
    return (
      <div className="flex items-center justify-between gap-4 border-b border-(--divider-subtle-color) px-3 pb-3">
        <span className={getUiTypographyClassName({ role: "supporting", tone: "muted" })}>
          {t("capability.memory_maintenance_label")}
        </span>
        <span className={getUiTypographyClassName({ role: "supporting", tone: "muted" })}>
          {t("capability.memory_maintenance_never")}
        </span>
      </div>
    );
  }
  const timestamp = Date.parse(maintenance.last_run_at);
  const relativeTime = Number.isFinite(timestamp) ? formatRelativeTime(timestamp, locale) : maintenance.last_run_at;
  const updatedCount = maintenance.written_paths?.length ?? 0;
  const failed = maintenance.status === "failed";
  const resultLabel = failed
    ? t("capability.memory_maintenance_failed")
    : updatedCount > 0
      ? t("capability.memory_maintenance_completed_files", { count: updatedCount })
      : t("capability.memory_maintenance_completed_unchanged");
  const detail = failed
    ? (maintenance.summary || t("capability.memory_maintenance_failed_detail"))
    : (maintenance.summary || "");
  return (
    <div className="flex flex-col gap-1 border-b border-(--divider-subtle-color) px-3 pb-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className={getUiTypographyClassName({ role: "supporting", tone: "muted" })}>
          {t("capability.memory_maintenance_label")}
        </span>
        <span
          className={cn(
            "tabular-nums",
            getUiTypographyClassName({ role: "supporting", tone: failed ? "danger" : "default" }),
          )}
          title={maintenance.last_run_at}
        >
          {relativeTime} · {resultLabel}
        </span>
      </div>
      {detail ? (
        <p className={cn("line-clamp-2", getUiTypographyClassName({ role: "supporting", tone: failed ? "danger" : "muted" }))}>
          {detail}
        </p>
      ) : null}
    </div>
  );
}

function FileGroup({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <section className="flex flex-col">
      <h4
        className={cn(
          "border-b border-(--divider-subtle-color) px-3 pb-3",
          getUiTypographyClassName({ role: "body", tone: "strong", weight: "semibold" }),
        )}
      >
        {label}
      </h4>
      {children}
    </section>
  );
}

function FileRow({ document, onSelect }: { document: MemoryDocument; onSelect: (path: string) => void }) {
  const { locale, t } = useI18n();
  // 记忆就是文件：文件名、摘要、更新时间三列，行间细分隔线，整行点开正文。
  const fileName = document.path.split("/").pop() || document.path;
  return (
    <button
      className="grid w-full min-w-0 grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] items-center gap-6 border-b border-(--divider-subtle-color) px-3 py-3 text-left transition-colors hover:bg-(--surface-interactive-hover-background) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--ring) max-sm:grid-cols-[minmax(0,1fr)_auto]"
      onClick={() => onSelect(document.path)}
      title={document.path}
      type="button"
    >
      <span
        className={cn(
          "truncate underline decoration-(--divider-strong-color) underline-offset-4",
          getUiTypographyClassName({ role: "body", tone: "strong" }),
        )}
      >
        {fileName}
      </span>
      <span className={cn("truncate max-sm:hidden", getUiTypographyClassName({ role: "supporting", tone: "muted" }))}>
        {document.description || "—"}
      </span>
      <span className={cn("shrink-0 tabular-nums", getUiTypographyClassName({ role: "supporting", tone: "muted" }))}>
        {t("capability.memory_files_updated", {
          time: formatRelativeTime(Date.parse(document.modified_at), locale),
        })}
      </span>
    </button>
  );
}
