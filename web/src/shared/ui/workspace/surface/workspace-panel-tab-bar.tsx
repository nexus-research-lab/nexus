// INPUT: 面板可访问名称、标签节点与尾部动作；单个固定标签的选中态、图标、名称与选择命令。
// OUTPUT: 与会话 Header 同高同行的右侧整高面板顶栏（左侧可横向滚动的 tablist，右侧动作贴窗口右缘），以及不可关闭的固定标签。
// POS: 右侧整高面板（聊天工作台、项目概览）唯一的顶栏几何与标签视觉；不持有标签集合、选择、关闭或宽度状态。

"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/shared/ui/class-name";
import { WORKSPACE_HEADER_HEIGHT_CLASS } from "@/shared/ui/workspace/surface/workspace-header-layout";
import {
  getWorkspacePanelTabButtonClassName,
  getWorkspacePanelTabClassName,
  getWorkspacePanelTabIconClassName,
} from "@/shared/ui/workspace/surface/workspace-panel-tab-styles";

interface WorkspacePanelTabBarProps {
  actions?: ReactNode;
  ariaLabel: string;
  children: ReactNode;
}

/** 顶栏也是桌面拖窗手势面；macOS 下右缘留白让最右按钮中心落在窗口圆角圆心。 */
export function WorkspacePanelTabBar({ actions, ariaLabel, children }: WorkspacePanelTabBarProps) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-between gap-1.5 border-b divider-subtle bg-(--surface-shell-header-background) pl-2 pr-[var(--desktop-window-trailing-control-inset,12px)]",
        WORKSPACE_HEADER_HEIGHT_CLASS,
      )}
      data-desktop-window-drag-region
    >
      <div
        aria-label={ariaLabel}
        className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        role="tablist"
      >
        {children}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </div>
  );
}

interface WorkspacePanelTabProps {
  active: boolean;
  controls: string;
  icon: LucideIcon;
  id: string;
  label: string;
  onSelect: () => void;
}

/** 固定标签：不可关闭，再次点击当前标签不改变选择。 */
export function WorkspacePanelTab({ active, controls, icon: Icon, id, label, onSelect }: WorkspacePanelTabProps) {
  return (
    <div className={cn(getWorkspacePanelTabClassName(active), "px-2")}>
      <button
        aria-controls={controls}
        aria-selected={active}
        className={getWorkspacePanelTabButtonClassName(active)}
        id={id}
        onClick={onSelect}
        role="tab"
        type="button"
      >
        <Icon aria-hidden="true" className={getWorkspacePanelTabIconClassName(active)} />
        <span className="min-w-0 truncate">{label}</span>
      </button>
    </div>
  );
}
