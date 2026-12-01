// INPUT: 工作台打开标签集合、激活项、展开态与标签/折叠命令。
// OUTPUT: 44px 多标签工作台顶栏（图标+标题+关闭、+ 新标签、展开/还原与收起控制）。
// POS: 右侧工作台顶部导航条；只做受控投影，不持有标签集合或持久化偏好。

"use client";

import {
  Bot,
  FolderTree,
  Globe,
  Maximize2,
  Minimize2,
  PanelRightClose,
  Plus,
  Terminal,
  Workflow,
  X,
} from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import {
  WORKSPACE_PANEL_HEADER_HEIGHT_CLASS,
  WORKSPACE_PANEL_HEADER_ICON_CLASS,
} from "@/shared/ui/workspace/surface/workspace-header-layout";
import type { WorkbenchTab } from "@/store/workbench";

interface WorkbenchTabBarProps {
  activeTabId: string | null;
  isExpanded: boolean;
  onAddTab: () => void;
  onClosePanel: () => void;
  onCloseTab: (tabId: string) => void;
  onSelectTab: (tabId: string) => void;
  onToggleExpand: () => void;
  tabs: WorkbenchTab[];
}

function getTabIcon(kind: WorkbenchTab["kind"]) {
  switch (kind) {
    case "files":
      return FolderTree;
    case "terminal":
      return Terminal;
    case "browser":
      return Globe;
    case "workgraph":
      return Workflow;
    case "subagents":
      return Bot;
    case "launcher":
    default:
      return Plus;
  }
}

function resolveTabTitle(
  tab: WorkbenchTab,
  t: ReturnType<typeof useI18n>["t"],
): string {
  switch (tab.kind) {
    case "launcher":
      return t("workbench.new_tab");
    case "files": {
      if (tab.activePath) {
        const parts = tab.activePath.split("/");
        return parts[parts.length - 1] || t("workbench.tab_files");
      }
      return t("workbench.tab_files");
    }
    case "terminal":
      return tab.title || t("workbench.tab_terminal");
    case "browser":
      return tab.title || tab.url || t("workbench.tab_browser");
    case "workgraph":
      return t("workbench.tab_workgraph");
    case "subagents":
      return t("workbench.tab_subagents");
  }
}

export function WorkbenchTabBar({
  activeTabId,
  isExpanded,
  onAddTab,
  onClosePanel,
  onCloseTab,
  onSelectTab,
  onToggleExpand,
  tabs,
}: WorkbenchTabBarProps) {
  const { t } = useI18n();

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-between gap-1.5 border-b divider-subtle px-2",
        WORKSPACE_PANEL_HEADER_HEIGHT_CLASS,
      )}
    >
      <div
        aria-label={t("workbench.panel_label")}
        className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        role="tablist"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const Icon = getTabIcon(tab.kind);
          const title = resolveTabTitle(tab, t);
          return (
            <div
              key={tab.id}
              className={cn(
                "group flex h-8 max-w-44 shrink-0 items-center gap-1 rounded-md pl-2 pr-1 transition-colors",
                isActive
                  ? "bg-(--surface-interactive-active-background) text-(--text-strong)"
                  : "text-(--text-muted) hover:bg-(--surface-interactive-hover-background) hover:text-(--text-strong)",
              )}
            >
              <button
                aria-selected={isActive}
                className={cn(
                  "flex h-full min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--ring)",
                  getUiTypographyClassName({
                    role: "supporting",
                    tone: isActive ? "strong" : "default",
                  }),
                )}
                onClick={() => onSelectTab(tab.id)}
                role="tab"
                type="button"
              >
                <Icon
                  aria-hidden="true"
                  className={cn(
                    WORKSPACE_PANEL_HEADER_ICON_CLASS,
                    "shrink-0",
                    isActive ? "text-(--icon-strong)" : "text-(--icon-muted)",
                  )}
                />
                <span className="min-w-0 truncate">{title}</span>
              </button>
              <UiIconButton
                aria-label={t("workbench.close_tab", { title })}
                className={cn(
                  "h-5 w-5 shrink-0",
                  !isActive && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                )}
                focusInset
                onClick={(event) => {
                  event.stopPropagation();
                  onCloseTab(tab.id);
                }}
                size="xs"
                tone="danger"
                variant="ghost"
              >
                <X aria-hidden="true" className="h-3 w-3" />
              </UiIconButton>
            </div>
          );
        })}

        <UiIconButton
          aria-label={t("workbench.new_tab")}
          className="shrink-0"
          focusInset
          onClick={onAddTab}
          size="sm"
          tooltip={t("workbench.new_tab")}
          variant="ghost"
        >
          <Plus aria-hidden="true" className={WORKSPACE_PANEL_HEADER_ICON_CLASS} />
        </UiIconButton>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <UiIconButton
          aria-label={t(isExpanded ? "workbench.restore_width" : "workbench.expand")}
          aria-pressed={isExpanded}
          focusInset
          onClick={onToggleExpand}
          size="sm"
          tooltip={t(isExpanded ? "workbench.restore_width" : "workbench.expand")}
          variant="ghost"
        >
          {isExpanded ? (
            <Minimize2 aria-hidden="true" className={WORKSPACE_PANEL_HEADER_ICON_CLASS} />
          ) : (
            <Maximize2 aria-hidden="true" className={WORKSPACE_PANEL_HEADER_ICON_CLASS} />
          )}
        </UiIconButton>

        <UiIconButton
          aria-label={t("workbench.toggle_close")}
          focusInset
          onClick={onClosePanel}
          size="sm"
          tooltip={t("workbench.toggle_close")}
          variant="ghost"
        >
          <PanelRightClose aria-hidden="true" className={WORKSPACE_PANEL_HEADER_ICON_CLASS} />
        </UiIconButton>
      </div>
    </div>
  );
}
