// INPUT: 当前 Agent 工作区文件缓存、可用动态面板标记与工作台打开命令。
// OUTPUT: 融合 Omnibox（搜文件/输网址）与「图标 + 名称 + 快捷键」启动列表的新标签页视图。
// POS: 工作台空标签入口；不直接写 Store 或请求网络，命令全部交由父工作台派发。

"use client";

import { FileText, Globe } from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";

import { useWorkspaceFileScope } from "@/hooks/agent/workspace-file-scope";
import { resolveWorkspaceFileScopeKey } from "@/hooks/agent/workspace-file-scope-model";
import { searchWorkspaceFilesApi } from "@/lib/api/agent/agent-api";
import { searchProjectWorkDirApi } from "@/lib/api/project/project-api";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { UiSearchInput } from "@/shared/ui/form/form-control";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { useWorkspaceFilesStore } from "@/store/workspace-files";
import type { WorkspaceFileEntry } from "@/types/agent/agent";
import {
  buildWorkbenchLaunchActions,
  type WorkbenchLaunchActionId,
} from "./workbench-launch-actions";
import { parseWorkbenchOmniboxUrl } from "./workbench-omnibox-url";

const EMPTY_FILES: WorkspaceFileEntry[] = [];
const MAX_OMNIBOX_RESULTS = 8;
const OMNIBOX_SEARCH_DEBOUNCE_MS = 150;

interface WorkbenchLauncherProps {
  agentId: string;
  hasScheduled?: boolean;
  hasSubagentTasks: boolean;
  hasTasks: boolean;
  hasWorkGraph: boolean;
  onLaunch: (action: WorkbenchLaunchActionId) => void;
  onOpenBrowser: (url?: string) => void;
  onOpenFiles: (path?: string | null) => void;
}

export function WorkbenchLauncher({
  agentId,
  hasScheduled = false,
  hasSubagentTasks,
  hasTasks,
  hasWorkGraph,
  onLaunch,
  onOpenBrowser,
  onOpenFiles,
}: WorkbenchLauncherProps) {
  const { t } = useI18n();
  const fileScope = useWorkspaceFileScope();
  const projectId = fileScope?.kind === "project" ? fileScope.projectId.trim() : "";
  const fileScopeKey = resolveWorkspaceFileScopeKey(agentId, fileScope);
  const [query, setQuery] = useState("");
  const [remoteHits, setRemoteHits] = useState<{
    entries: WorkspaceFileEntry[];
    query: string;
  }>({ entries: [], query: "" });
  const files = useWorkspaceFilesStore((state) => state.files_by_agent[fileScopeKey] ?? EMPTY_FILES);

  const normalizedQuery = query.trim();
  const parsedUrl = useMemo(
    () => parseWorkbenchOmniboxUrl(normalizedQuery),
    [normalizedQuery],
  );

  // 懒加载模式下缓存只包含已展开目录，Omnibox 辅以防抖服务端有界搜索覆盖深层文件。
  useEffect(() => {
    if (!normalizedQuery || parsedUrl || (!projectId && !agentId)) {
      setRemoteHits({ entries: [], query: "" });
      return;
    }
    const abortController = new AbortController();
    const timer = window.setTimeout(() => {
      const search = projectId
        ? searchProjectWorkDirApi(projectId, normalizedQuery, MAX_OMNIBOX_RESULTS, abortController.signal)
        : searchWorkspaceFilesApi(agentId, normalizedQuery, MAX_OMNIBOX_RESULTS, abortController.signal);
      void search
        .then((result) => {
          if (abortController.signal.aborted) return;
          setRemoteHits({ entries: result.entries, query: normalizedQuery });
        })
        .catch(() => undefined);
    }, OMNIBOX_SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      abortController.abort();
    };
  }, [agentId, normalizedQuery, parsedUrl, projectId]);

  const matchedFiles = useMemo(() => {
    if (!normalizedQuery) return [];
    if (remoteHits.query === normalizedQuery && remoteHits.entries.length > 0) {
      return remoteHits.entries.slice(0, MAX_OMNIBOX_RESULTS);
    }
    const lower = normalizedQuery.toLowerCase();
    const matches: WorkspaceFileEntry[] = [];
    for (const entry of files) {
      if (entry.is_dir) continue;
      if (
        entry.name.toLowerCase().includes(lower)
        || entry.path.toLowerCase().includes(lower)
      ) {
        matches.push(entry);
        if (matches.length >= MAX_OMNIBOX_RESULTS) break;
      }
    }
    return matches;
  }, [files, normalizedQuery, remoteHits]);

  const actions = buildWorkbenchLaunchActions(t, { hasScheduled, hasSubagentTasks, hasTasks, hasWorkGraph });

  const handleOmniboxKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (parsedUrl) {
      onOpenBrowser(parsedUrl);
      return;
    }
    if (matchedFiles.length > 0 && matchedFiles[0]) {
      onOpenFiles(matchedFiles[0].path);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto px-6 py-8">
      <div className="flex w-full max-w-md flex-col gap-5">
        <UiSearchInput
          aria-label={t("workbench.omnibox_label")}
          onChange={setQuery}
          onKeyDown={handleOmniboxKeyDown}
          placeholder={t("workbench.omnibox_placeholder")}
          value={query}
        />

        {normalizedQuery ? (
          <div className="flex flex-col gap-1">
            {parsedUrl ? (
              <button
                className="flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-(--surface-interactive-hover-background) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--ring)"
                onClick={() => onOpenBrowser(parsedUrl)}
                type="button"
              >
                <Globe aria-hidden="true" className="h-4 w-4 shrink-0 text-(--icon-default)" />
                <span className={cn("min-w-0 flex-1 truncate", getUiTypographyClassName({ role: "supporting", tone: "strong" }))}>
                  {t("workbench.omnibox_open_url", { url: parsedUrl })}
                </span>
              </button>
            ) : null}

            {matchedFiles.map((file) => (
              <button
                key={file.path}
                className="flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-(--surface-interactive-hover-background) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--ring)"
                onClick={() => onOpenFiles(file.path)}
                type="button"
              >
                <FileText aria-hidden="true" className="h-4 w-4 shrink-0 text-(--icon-muted)" />
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate", getUiTypographyClassName({ role: "supporting", tone: "strong" }))}>
                    {file.name}
                  </span>
                  <span className={cn("block truncate", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
                    {file.path}
                  </span>
                </span>
              </button>
            ))}

            {!parsedUrl && matchedFiles.length === 0 ? (
              <p className={cn("px-2.5 py-2", getUiTypographyClassName({ role: "supporting", tone: "muted" }))}>
                {t("workbench.omnibox_no_results")}
              </p>
            ) : null}
          </div>
        ) : (
          <nav aria-label={t("workbench.panel_label")} className="flex flex-col gap-0.5">
            {actions.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  className="flex min-h-9 w-full items-center gap-3 rounded-md px-4 py-1.5 text-left transition-colors hover:bg-(--surface-interactive-hover-background) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--ring)"
                  onClick={() => onLaunch(item.id)}
                  type="button"
                >
                  <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-(--icon-default)" />
                  <span className={cn("min-w-0 flex-1 truncate", getUiTypographyClassName({ role: "control", tone: "strong" }))}>
                    {item.label}
                  </span>
                  {item.shortcut ? (
                    <span className={cn("shrink-0", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
                      {item.shortcut}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}
