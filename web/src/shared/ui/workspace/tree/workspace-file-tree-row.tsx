// INPUT: 扁平化后的单行文件节点、原始布尔状态 props 与稳定动作回调。
// OUTPUT: 无递归、无行级 Portal、严格按原始值 memo 的 28px 虚拟友好文件树行。
// POS: 文件树单行视图；更多菜单与展开状态统一上提至 WorkspaceFileTree 持有。

"use client";

import { memo, useCallback, type CSSProperties, type MouseEvent } from "react";
import { ChevronRight, LoaderCircle, MoreHorizontal } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { UiListActionButton } from "@/shared/ui/list/list-action";
import type { WorkspaceTreeEntry } from "./workspace-file-tree-model";

import {
  getWorkspaceDirectoryIcon,
  getWorkspaceFileTreeRowPresentation,
  getWorkspaceFileVisual,
} from "./workspace-file-tree-model";

export interface WorkspaceFileTreeActions {
  onClickDirectory: (path: string) => void;
  onClickFile: (path: string) => void;
  onContextMenu?: (event: MouseEvent, entry: WorkspaceTreeEntry) => void;
  onDeleteEntry?: (entry: WorkspaceTreeEntry) => void;
  onRenameEntry?: (entry: WorkspaceTreeEntry) => void;
}

export interface WorkspaceFileTreeRowCallbacks {
  onClickDirectory: (path: string) => void;
  onClickFile: (path: string) => void;
  onContextMenu?: (event: MouseEvent, entry: WorkspaceTreeEntry) => void;
  onOpenRowMenu?: (entry: WorkspaceTreeEntry, anchorElement: HTMLButtonElement) => void;
}

interface WorkspaceFileTreeRowProps {
  callbacks: WorkspaceFileTreeRowCallbacks;
  canMutate: boolean;
  depth: number;
  entry: WorkspaceTreeEntry;
  hasChildren: boolean;
  isDirectoryTarget: boolean;
  isLoading: boolean;
  isMenuOpen: boolean;
  isOpen: boolean;
  isSelected: boolean;
  style?: CSSProperties;
}

export const WorkspaceFileTreeRow = memo(function WorkspaceFileTreeRow({
  callbacks,
  canMutate,
  depth,
  entry,
  hasChildren,
  isDirectoryTarget,
  isLoading,
  isMenuOpen,
  isOpen,
  isSelected,
  style,
}: WorkspaceFileTreeRowProps) {
  const { t } = useI18n();
  const presentation = getWorkspaceFileTreeRowPresentation({
    depth,
    isDir: entry.is_dir,
    isDirectoryTarget,
    isOpen,
    isSelected,
  });

  const handleClick = useCallback(() => {
    if (entry.is_dir) {
      callbacks.onClickDirectory(entry.path);
      return;
    }
    callbacks.onClickFile(entry.path);
  }, [callbacks, entry]);

  const handleContextMenu = useCallback((event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    callbacks.onContextMenu?.(event, entry);
  }, [callbacks, entry]);

  const handleMenuButtonClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    callbacks.onOpenRowMenu?.(entry, event.currentTarget);
  }, [callbacks, entry]);

  const menuLabel = `${t("common.more_actions")} ${entry.path}`;

  return (
    <li className="min-w-0" style={style}>
      <div
        className={presentation.rowClassName}
        onContextMenu={handleContextMenu}
      >
        <button
          aria-current={presentation.isSelected ? "true" : undefined}
          aria-expanded={entry.is_dir && hasChildren ? isOpen : undefined}
          aria-label={entry.name}
          className="inline-flex h-7 min-w-0 flex-1 items-center justify-start gap-1.25 rounded-[inherit] border-0 bg-transparent py-1 pr-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--ring)]"
          onClick={handleClick}
          style={{ paddingLeft: `min(${presentation.paddingLeft}px, 35%)` }}
          title={entry.path}
          type="button"
        >
          <WorkspaceTreeExpandIndicator
            className={presentation.chevronClassName}
            hasChildren={hasChildren}
            isDirectory={entry.is_dir}
            isLoading={isLoading}
          />
          <WorkspaceTreeEntryIcon
            entry={entry}
            isDirectoryTarget={presentation.isDirectoryTarget}
            isOpen={isOpen}
          />
          <span className={presentation.nameClassName}>
            {entry.name}
          </span>
        </button>
        {canMutate ? (
          <div className="ml-auto flex shrink-0 items-center pl-1">
            <UiListActionButton
              aria-expanded={isMenuOpen}
              aria-haspopup="menu"
              aria-label={menuLabel}
              onClick={handleMenuButtonClick}
              size="xs"
              stopPropagation
              title={t("common.more_actions")}
              visibility={presentation.actionsVisible || isMenuOpen ? "visible" : "hover"}
            >
              <MoreHorizontal aria-hidden className="h-3 w-3" />
            </UiListActionButton>
          </div>
        ) : null}
      </div>
    </li>
  );
});

function WorkspaceTreeExpandIndicator({
  className,
  hasChildren,
  isDirectory,
  isLoading,
}: {
  className: string;
  hasChildren: boolean;
  isDirectory: boolean;
  isLoading: boolean;
}) {
  if (!isDirectory) {
    return <span className="w-3 shrink-0" />;
  }
  if (isLoading) {
    return <LoaderCircle aria-hidden className={cn("h-3 w-3 shrink-0", getUiSpinnerClassName({ size: "sm" }))} />;
  }
  if (!hasChildren) {
    return <span className="w-3 shrink-0" />;
  }
  return <ChevronRight aria-hidden className={className} />;
}

function WorkspaceTreeEntryIcon({
  entry,
  isDirectoryTarget,
  isOpen,
}: {
  entry: WorkspaceTreeEntry;
  isDirectoryTarget: boolean;
  isOpen: boolean;
}) {
  const iconSrc = entry.is_dir
    ? getWorkspaceDirectoryIcon(isOpen)
    : getWorkspaceFileVisual(entry.name).iconSrc;
  return (
    <img
      alt=""
      aria-hidden="true"
      className={cn(
        "h-4 w-4 shrink-0 object-contain",
        entry.is_dir && !isDirectoryTarget && "opacity-90",
      )}
      draggable={false}
      src={iconSrc}
    />
  );
}
