// INPUT: 文件快照、当前路径、可选滚动容器/按需加载目录回调与调用方文件管理命令。
// OUTPUT: 扁平可见行虚拟滚动列表（@tanstack/react-virtual）与单一上提更多菜单。
// POS: 文件树展开状态、虚拟化与稳定动作 owner；不直接请求文件或执行持久写入。

"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiActionMenu } from "@/shared/ui/menu/action-menu";
import type { WorkspaceTreeEntry } from "./workspace-file-tree-model";

import {
  buildWorkspaceFileTree,
  flattenVisibleWorkspaceTree,
} from "./workspace-file-tree-model";
import {
  WorkspaceFileTreeRow,
  type WorkspaceFileTreeActions,
  type WorkspaceFileTreeRowCallbacks,
} from "./workspace-file-tree-row";

const ROW_HEIGHT_PX = 28;
const VIRTUALIZATION_ROW_THRESHOLD = 60;
const EMPTY_LOADING_DIRS: ReadonlySet<string> = new Set();

interface ActiveRowMenuState {
  anchorElement: HTMLButtonElement;
  entry: WorkspaceTreeEntry;
}

interface WorkspaceFileTreeProps extends WorkspaceFileTreeActions {
  activePath: string | null;
  entries: WorkspaceTreeEntry[];
  focusedDirectoryPath: string | null;
  loadingDirectories?: ReadonlySet<string>;
  onExpandDirectory?: (path: string) => void;
  scrollElement?: HTMLElement | null;
}

export function WorkspaceFileTree({
  activePath,
  entries,
  focusedDirectoryPath,
  loadingDirectories = EMPTY_LOADING_DIRS,
  onClickDirectory,
  onClickFile,
  onContextMenu,
  onDeleteEntry,
  onExpandDirectory,
  onRenameEntry,
  scrollElement = null,
}: WorkspaceFileTreeProps) {
  const { t } = useI18n();
  const tree = useMemo(() => buildWorkspaceFileTree(entries), [entries]);
  const [expandedDirectories, setExpandedDirectories] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const [activeRowMenu, setActiveRowMenu] = useState<ActiveRowMenuState | null>(null);
  const menuAnchorRef = useRef<HTMLButtonElement | null>(null);

  const defaultExpandedRoots = useMemo(
    () => new Set(
      tree
        .filter(({ entry, children }) => entry.is_dir && children.length > 0)
        .map(({ entry }) => entry.path),
    ),
    [tree],
  );

  // 移除已消失目录的展开偏好；同步关闭失效条目的悬浮菜单。
  useEffect(() => {
    const directories = new Set(entries.filter((entry) => entry.is_dir).map((entry) => entry.path));
    setExpandedDirectories((current) => [...current.keys()].some((path) => !directories.has(path))
      ? new Map([...current].filter(([path]) => directories.has(path)))
      : current);
    setActiveRowMenu((current) => {
      if (!current) return null;
      return entries.some((entry) => entry.path === current.entry.path) ? current : null;
    });
  }, [entries]);

  const visibleRows = useMemo(
    () => flattenVisibleWorkspaceTree(tree, expandedDirectories),
    [expandedDirectories, tree],
  );

  const handleClickDirectory = useCallback((path: string) => {
    let nextOpen = false;
    setExpandedDirectories((current) => {
      const wasOpen = current.get(path) ?? defaultExpandedRoots.has(path);
      nextOpen = !wasOpen;
      return new Map(current).set(path, nextOpen);
    });
    if (nextOpen) {
      onExpandDirectory?.(path);
    }
    onClickDirectory(path);
  }, [defaultExpandedRoots, onClickDirectory, onExpandDirectory]);

  const handleOpenRowMenu = useCallback((
    entry: WorkspaceTreeEntry,
    anchorElement: HTMLButtonElement,
  ) => {
    menuAnchorRef.current = anchorElement;
    setActiveRowMenu((current) => (
      current?.entry.path === entry.path ? null : { anchorElement, entry }
    ));
  }, []);

  const closeRowMenu = useCallback(() => {
    setActiveRowMenu(null);
  }, []);

  const canMutate = Boolean(onDeleteEntry && onRenameEntry);

  const callbacks = useMemo<WorkspaceFileTreeRowCallbacks>(() => ({
    onClickDirectory: handleClickDirectory,
    onClickFile,
    onContextMenu,
    onOpenRowMenu: canMutate ? handleOpenRowMenu : undefined,
  }), [
    canMutate,
    handleClickDirectory,
    handleOpenRowMenu,
    onClickFile,
    onContextMenu,
  ]);

  const shouldVirtualize = Boolean(
    scrollElement
    && scrollElement.clientHeight > 0
    && visibleRows.length > VIRTUALIZATION_ROW_THRESHOLD,
  );

  const virtualizer = useVirtualizer({
    count: shouldVirtualize ? visibleRows.length : 0,
    estimateSize: () => ROW_HEIGHT_PX,
    getScrollElement: () => (shouldVirtualize ? scrollElement : null),
    overscan: 12,
  });

  const menuItems = useMemo(() => [
    { value: "rename", label: t("home.rename"), icon: <Pencil className="h-3.5 w-3.5" /> },
    { value: "delete", label: t("common.delete"), icon: <Trash2 className="h-3.5 w-3.5" />, tone: "danger" as const },
  ], [t]);

  const menuLabel = activeRowMenu
    ? `${t("common.more_actions")} ${activeRowMenu.entry.path}`
    : t("common.more_actions");

  return (
    <>
      {shouldVirtualize ? (
        // eslint-disable-next-line jsx-a11y/no-redundant-roles -- WebKit needs an explicit role for unmarked lists: https://bugs.webkit.org/show_bug.cgi?id=170179#c1
        <ul
          aria-label={t("common.file_tree")}
          className="relative m-0 min-w-0 list-none p-0"
          role="list"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const row = visibleRows[virtualRow.index];
            if (!row) return null;
            const { depth, entry, isOpen } = row;
            const isSelected = !entry.is_dir && entry.path === activePath;
            const isDirectoryTarget = entry.is_dir && entry.path === focusedDirectoryPath;
            return (
              <WorkspaceFileTreeRow
                callbacks={callbacks}
                canMutate={canMutate}
                depth={depth}
                entry={entry}
                isDirectoryTarget={isDirectoryTarget}
                isLoading={entry.is_dir && loadingDirectories.has(entry.path)}
                isMenuOpen={activeRowMenu?.entry.path === entry.path}
                isOpen={isOpen}
                isSelected={isSelected}
                key={entry.path}
                style={{
                  left: 0,
                  position: "absolute",
                  top: 0,
                  transform: `translateY(${virtualRow.start}px)`,
                  width: "100%",
                }}
              />
            );
          })}
        </ul>
      ) : (
        // eslint-disable-next-line jsx-a11y/no-redundant-roles -- WebKit needs an explicit role for unmarked lists: https://bugs.webkit.org/show_bug.cgi?id=170179#c1
        <ul aria-label={t("common.file_tree")} className="m-0 min-w-0 list-none p-0" role="list">
          {visibleRows.map(({ depth, entry, isOpen }) => {
            const isSelected = !entry.is_dir && entry.path === activePath;
            const isDirectoryTarget = entry.is_dir && entry.path === focusedDirectoryPath;
            return (
              <WorkspaceFileTreeRow
                callbacks={callbacks}
                canMutate={canMutate}
                depth={depth}
                entry={entry}
                isDirectoryTarget={isDirectoryTarget}
                isLoading={entry.is_dir && loadingDirectories.has(entry.path)}
                isMenuOpen={activeRowMenu?.entry.path === entry.path}
                isOpen={isOpen}
                isSelected={isSelected}
                key={entry.path}
              />
            );
          })}
        </ul>
      )}

      {canMutate ? (
        <UiActionMenu
          align="end"
          anchorRef={menuAnchorRef}
          ariaLabel={menuLabel}
          density="compact"
          isOpen={Boolean(activeRowMenu)}
          items={menuItems}
          minWidth={160}
          onClose={closeRowMenu}
          onSelect={(value) => {
            if (!activeRowMenu) return;
            if (value === "rename") onRenameEntry?.(activeRowMenu.entry);
            else if (value === "delete") onDeleteEntry?.(activeRowMenu.entry);
          }}
        />
      ) : null}
    </>
  );
}
