/**
 * INPUT: 已投影的记忆分区与打开文档的动作。
 * OUTPUT: 文件式记忆目录：「每次都会读取」下是索引 MEMORY.md，「记忆文件」下每行是文件名、摘要与更新时间，点击打开正文。
 * POS: 项目设置等窄面板里的记忆目录；不提供搜索与类型筛选，不读取正文或解释路径协议。
 */
import { formatRelativeTime } from "@/lib/format/relative-time";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiListRow } from "@/shared/ui/list/list-row";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { MemoryDocument } from "@/types/memory/memory";

import type { MemoryCatalogSection } from "./memory-catalog-model";

interface MemoryFileCatalogProps {
  onSelectDocument: (path: string) => void;
  sections: MemoryCatalogSection[];
  truncated: boolean;
}

export function MemoryFileCatalog({ onSelectDocument, sections, truncated }: MemoryFileCatalogProps) {
  const { t } = useI18n();
  const index = sections.find((section) => section.key === "index")?.rows ?? [];
  const documents = sections.find((section) => section.key === "documents")?.rows ?? [];
  return (
    <div className="nexus-memory-catalog soft-scrollbar flex min-h-0 min-w-0 flex-col gap-5 overflow-y-auto pb-3">
      {index.length > 0 ? (
        <FileGroup label={t("capability.memory_files_always_read")}>
          {index.map(({ document }) => (
            <FileRow document={document} key={document.path} onSelect={onSelectDocument} />
          ))}
        </FileGroup>
      ) : null}
      <FileGroup label={t("capability.memory_files_title")}>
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

function FileGroup({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <section className="flex flex-col gap-0.5">
      <h4 className={cn("px-3 pb-1", getUiTypographyClassName({ role: "supporting", tone: "strong" }))}>{label}</h4>
      {children}
    </section>
  );
}

function FileRow({ document, onSelect }: { document: MemoryDocument; onSelect: (path: string) => void }) {
  const { locale, t } = useI18n();
  // 记忆就是文件：以文件名为主标题，摘要作次行，更新时间靠右。
  const fileName = document.path.split("/").pop() || document.path;
  return (
    <UiListRow
      density="compact"
      description={document.description || undefined}
      onClick={() => onSelect(document.path)}
      right={(
        <span className={cn("shrink-0 tabular-nums", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
          {t("capability.memory_files_updated", {
            time: formatRelativeTime(Date.parse(document.modified_at), locale),
          })}
        </span>
      )}
      title={fileName}
      tooltip={document.path}
    />
  );
}
