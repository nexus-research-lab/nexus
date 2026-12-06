// INPUT: 已确定的文件目录、按需加载与搜索能力、页面命令与外部分栏尺寸。
// OUTPUT: 单一虚拟滚动目录、快速文件筛选、互斥读取/空/失败状态与关联分隔条；隐藏保留目录实例。
// POS: Workspace 目录面组合；不把读取失败推断为空，导航/变更与宽度归调用方。

import { useEffect, useId, useMemo, useState, type MouseEvent } from "react";
import { FilePlus, FolderPlus, FolderTree, LoaderCircle, Upload } from "lucide-react";

import { WorkspaceFileToolbarButton } from "@/features/conversation/shared/editor/workspace-file-preview-chrome";
import { parseProjectIdFromScopeKey } from "@/hooks/agent/workspace-file-scope-model";
import { searchWorkspaceFilesApi } from "@/lib/api/agent/agent-api";
import { searchProjectWorkDirApi } from "@/lib/api/project/project-api";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { UiSearchInput } from "@/shared/ui/form/form-control";
import { PanelResizeHandle, type PanelResizeControl } from "@/shared/ui/layout/panel-resize-handle";
import { SidebarEmptyGuide } from "@/shared/ui/sidebar/sidebar-empty-guide";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { WorkspaceLoadingState } from "@/shared/ui/workspace/frame/workspace-loading-state";
import { WORKSPACE_PANEL_HEADER_ICON_CLASS } from "@/shared/ui/workspace/surface/workspace-header-layout";
import { WorkspaceFileTree } from "@/shared/ui/workspace/tree/workspace-file-tree";
import { getWorkspaceFileVisual } from "@/shared/ui/workspace/tree/workspace-file-tree-model";
import type { WorkspaceFileEntry } from "@/types/agent/agent";

const SEARCH_DEBOUNCE_MS = 150;
const SEARCH_RESULT_LIMIT = 50;

interface WorkspaceFileBrowserController {
  agentId?: string;
  files: WorkspaceFileEntry[];
  hasTruncatedDirectories?: boolean;
  loadingDirectories?: ReadonlySet<string>;
  isLoadingFiles: boolean;
  hasLoadError: boolean;
  handleReloadFiles: () => void;
  isMutating: boolean;
  isUploading: boolean;
  focusedDirectoryPath: string | null;
  handleClickFile: (path: string) => void;
  handleClickDirectory: (path: string) => void;
  handleExpandDirectory?: (path: string) => void;
  handleUploadClick: (directoryPath?: string | null) => void;
  openCreatePrompt: (entryType: "file" | "directory", parentPath?: string | null) => void;
  openDeletePrompt: (entry: WorkspaceFileEntry) => void;
  openRenamePrompt: (entry: WorkspaceFileEntry) => void;
  handleContextMenu: (event: MouseEvent, entry: WorkspaceFileEntry) => void;
  handleRootContextMenu: (event: MouseEvent) => void;
}

interface WorkspaceFileBrowserProps {
  activePath: string | null;
  controller: WorkspaceFileBrowserController;
  onResizeStart: () => void;
  resizeControl: PanelResizeControl | null;
  hidden?: boolean;
  stacked?: boolean;
  width: number;
}

type WorkspaceDirectoryToolbarController = Pick<
  WorkspaceFileBrowserController,
  "handleUploadClick" | "isMutating" | "isUploading" | "openCreatePrompt"
>;

export function WorkspaceDirectoryToolbar({
  controller,
}: {
  controller: WorkspaceDirectoryToolbarController;
}) {
  const { t } = useI18n();
  const uploadKey = controller.isUploading
    ? "room.workspace_uploading"
    : "room.workspace_action_upload";

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <WorkspaceFileToolbarButton
        disabled={controller.isMutating}
        onClick={() => controller.handleUploadClick()}
        title={t(uploadKey)}
      >
        {controller.isUploading ? (
          <LoaderCircle className={getUiSpinnerClassName({ size: "sm" })} />
        ) : (
          <Upload className={WORKSPACE_PANEL_HEADER_ICON_CLASS} />
        )}
      </WorkspaceFileToolbarButton>

      <WorkspaceFileToolbarButton
        disabled={controller.isMutating}
        onClick={() => controller.openCreatePrompt("directory")}
        title={t("room.workspace_action_new_folder")}
      >
        <FolderPlus className={WORKSPACE_PANEL_HEADER_ICON_CLASS} />
      </WorkspaceFileToolbarButton>

      <WorkspaceFileToolbarButton
        disabled={controller.isMutating}
        onClick={() => controller.openCreatePrompt("file")}
        title={t("room.workspace_action_new_file")}
      >
        <FilePlus className={WORKSPACE_PANEL_HEADER_ICON_CLASS} />
      </WorkspaceFileToolbarButton>
    </div>
  );
}

function WorkspaceSearchResultsList({
  activePath,
  entries,
  isSearching,
  onClickFile,
}: {
  activePath: string | null;
  entries: WorkspaceFileEntry[];
  isSearching: boolean;
  onClickFile: (path: string) => void;
}) {
  const { t } = useI18n();
  if (entries.length === 0) {
    if (isSearching) {
      return (
        <div className="flex h-full min-h-0">
          <WorkspaceLoadingState label={t("common.loading")} />
        </div>
      );
    }
    return (
      <div className={cn("px-2 py-4 text-center", getUiTypographyClassName({ role: "supporting", tone: "muted" }))}>
        {t("room.workspace_filter_empty")}
      </div>
    );
  }
  return (
    // eslint-disable-next-line jsx-a11y/no-redundant-roles -- WebKit needs an explicit role for unmarked lists
    <ul aria-label={t("common.file_tree")} className="m-0 min-w-0 list-none py-1 p-0" role="list">
      {entries.map((entry) => {
        const isSelected = entry.path === activePath;
        const iconSrc = getWorkspaceFileVisual(entry.name).iconSrc;
        return (
          <li key={entry.path} className="min-w-0">
            <button
              aria-current={isSelected ? "true" : undefined}
              className={cn(
                "flex h-7 w-full min-w-0 items-center gap-1.5 radius-control-md border-0 px-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--ring)",
                isSelected
                  ? "bg-(--surface-sidebar-active-background) text-(--text-strong)"
                  : "bg-transparent text-(--text-default) hover:bg-(--surface-interactive-hover-background) hover:text-(--text-strong)",
              )}
              onClick={() => onClickFile(entry.path)}
              title={entry.path}
              type="button"
            >
              <img alt="" aria-hidden="true" className="h-4 w-4 shrink-0 object-contain" draggable={false} src={iconSrc} />
              <span className={cn("min-w-0 truncate", getUiTypographyClassName({ role: "supporting", tone: isSelected ? "strong" : "default" }))}>
                {entry.name}
              </span>
              {entry.path !== entry.name ? (
                <span className={cn("ml-auto min-w-0 max-w-[45%] truncate", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
                  {entry.path.slice(0, Math.max(0, entry.path.length - entry.name.length - 1))}
                </span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function WorkspaceFileList({
  activePath,
  controller,
  scrollElement,
}: Pick<WorkspaceFileBrowserProps, "activePath" | "controller"> & {
  scrollElement: HTMLElement | null;
}) {
  const { t } = useI18n();
  if (controller.files.length > 0) {
    return (
      <div className="py-1">
        <WorkspaceFileTree
          activePath={activePath}
          entries={controller.files}
          focusedDirectoryPath={controller.focusedDirectoryPath}
          loadingDirectories={controller.loadingDirectories}
          onClickDirectory={controller.handleClickDirectory}
          onClickFile={controller.handleClickFile}
          onContextMenu={controller.handleContextMenu}
          onDeleteEntry={controller.openDeletePrompt}
          onExpandDirectory={controller.handleExpandDirectory}
          onRenameEntry={controller.openRenamePrompt}
          scrollElement={scrollElement}
        />
        {controller.hasTruncatedDirectories ? (
          <p
            className={cn("px-2 pt-2 pb-1", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}
            role="status"
          >
            {t("room.workspace_directory_truncated_hint")}
          </p>
        ) : null}
      </div>
    );
  }
  if (controller.isLoadingFiles) {
    return (
      <div className="flex h-full min-h-0">
        <WorkspaceLoadingState label={t("common.loading")} />
      </div>
    );
  }
  if (controller.hasLoadError) {
    return (
      <UiResourceState
        className="h-full min-h-0"
        impact={t("room.workspace_list_unavailable_impact")}
        primaryAction={{ label: t("common.refresh"), onClick: controller.handleReloadFiles }}
        size="sm"
        state="error"
        title={t("room.workspace_list_failed_title")}
        variant="plain"
      />
    );
  }
  return (
    <SidebarEmptyGuide
      icon={FolderTree}
      title={t("room.no_files")}
    />
  );
}

export function WorkspaceFileBrowser({
  activePath,
  controller,
  onResizeStart,
  resizeControl,
  hidden = false,
  stacked = false,
  width,
}: WorkspaceFileBrowserProps) {
  const { t } = useI18n();
  const panelId = useId();
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [remoteSearchState, setRemoteSearchState] = useState<{
    entries: WorkspaceFileEntry[];
    isSearching: boolean;
    query: string;
  }>({ entries: [], isSearching: false, query: "" });

  const trimmedFilter = filterQuery.trim();
  const agentId = controller.agentId;

  // 切换 Agent 时重置目录筛选词，避免跨工作区残留旧搜索结果。
  useEffect(() => {
    setFilterQuery("");
    setRemoteSearchState({ entries: [], isSearching: false, query: "" });
  }, [agentId]);

  useEffect(() => {
    if (!trimmedFilter || !agentId) {
      setRemoteSearchState({ entries: [], isSearching: false, query: "" });
      return;
    }
    const abortController = new AbortController();
    setRemoteSearchState((current) => ({
      entries: current.query === trimmedFilter ? current.entries : [],
      isSearching: true,
      query: trimmedFilter,
    }));
    const timer = window.setTimeout(() => {
      const projectId = parseProjectIdFromScopeKey(agentId);
      const search = projectId
        ? searchProjectWorkDirApi(projectId, trimmedFilter, SEARCH_RESULT_LIMIT, abortController.signal)
        : searchWorkspaceFilesApi(agentId, trimmedFilter, SEARCH_RESULT_LIMIT, abortController.signal);
      void search
        .then((result) => {
          if (abortController.signal.aborted) return;
          setRemoteSearchState({
            entries: result.entries,
            isSearching: false,
            query: trimmedFilter,
          });
        })
        .catch(() => {
          if (abortController.signal.aborted) return;
          setRemoteSearchState((current) => ({
            ...current,
            isSearching: false,
          }));
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      abortController.abort();
    };
  }, [agentId, trimmedFilter]);

  const localFallbackMatches = useMemo(() => {
    if (!trimmedFilter) return [];
    const lower = trimmedFilter.toLowerCase();
    return controller.files
      .filter((entry) => !entry.is_dir && (
        entry.name.toLowerCase().includes(lower) || entry.path.toLowerCase().includes(lower)
      ))
      .slice(0, SEARCH_RESULT_LIMIT);
  }, [controller.files, trimmedFilter]);

  const searchEntries = remoteSearchState.query === trimmedFilter && remoteSearchState.entries.length > 0
    ? remoteSearchState.entries
    : localFallbackMatches;

  return (
    <div
      hidden={hidden}
      className={cn(
        "relative flex min-h-0 shrink-0 flex-col border-l divider-subtle pl-4",
        stacked &&
          "h-[42%] max-h-[320px] w-full border-l-0 border-b pb-3 pl-0",
        hidden && "hidden",
      )}
      style={{ width: stacked ? "100%" : `${width}px` }}
    >
      {!stacked ? (
        <PanelResizeHandle
          ariaLabel={t("room.resize_workspace_file_list")}
          control={resizeControl}
          controls={panelId}
          onResizeStart={onResizeStart}
        />
      ) : null}

      {controller.files.length > 0 || trimmedFilter ? (
        <div className="shrink-0 pr-2 pt-2 pb-1">
          <UiSearchInput
            aria-label={t("room.workspace_filter_placeholder")}
            onChange={setFilterQuery}
            placeholder={t("room.workspace_filter_placeholder")}
            value={filterQuery}
          />
        </div>
      ) : null}

      <div
        ref={setScrollElement}
        id={panelId}
        className="soft-scrollbar min-h-0 flex-1 overflow-auto"
        onContextMenu={controller.handleRootContextMenu}
      >
        {trimmedFilter ? (
          <WorkspaceSearchResultsList
            activePath={activePath}
            entries={searchEntries}
            isSearching={remoteSearchState.isSearching && searchEntries.length === 0}
            onClickFile={controller.handleClickFile}
          />
        ) : (
          <WorkspaceFileList
            activePath={activePath}
            controller={controller}
            scrollElement={scrollElement}
          />
        )}
      </div>
    </div>
  );
}
