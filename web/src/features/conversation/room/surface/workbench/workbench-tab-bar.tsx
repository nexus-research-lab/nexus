// INPUT: 工作台打开标签集合、激活项、展开态、可打开视图与标签/收起命令。
// OUTPUT: 与会话 Header 同高同行的工作台顶栏（标签、「+」视图菜单、展开/还原与右上角工作台开关）；macOS 下右缘留白让开关中心落在窗口圆角圆心。
//         主窗口接替 Header 让出的后台任务提醒：「任务」标签图标带活动圆点，没开「任务」标签时顶栏放同一个后台任务入口。
// POS: 右侧整高工作台的顶部导航条；顶栏几何与标签外形归共享 WorkspacePanelTabBar，这里只做受控投影，不持有标签集合或持久化偏好。

"use client";

import {
  Bot,
  CalendarClock,
  Folder,
  Globe,
  ListChecks,
  Maximize2,
  Minimize2,
  Package,
  PanelRight,
  Plus,
  Search,
  Terminal,
  Workflow,
  X,
} from "lucide-react";

import { useRef, useState } from "react";

import {
  ResidentThreadsActivityDot,
  ResidentThreadsEntry,
} from "@/features/conversation/room/resident-threads/resident-threads-entry";
import type { ThreadScope } from "@/types/conversation/conversation";
import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiActionMenu } from "@/shared/ui/menu/action-menu";
import { getWorkspaceFileVisual } from "@/shared/ui/workspace/tree/workspace-file-tree-model";
import { WORKSPACE_PANEL_HEADER_ICON_CLASS } from "@/shared/ui/workspace/surface/workspace-header-layout";
import {
  getWorkspacePanelTabButtonClassName,
  getWorkspacePanelTabClassName,
  getWorkspacePanelTabIconClassName,
} from "@/shared/ui/workspace/surface/workspace-panel-tab-styles";
import { WorkspacePanelTabBar } from "@/shared/ui/workspace/surface/workspace-panel-tab-bar";
import type { WorkbenchTab } from "@/store/workbench";

import {
  buildWorkbenchLaunchActions,
  type WorkbenchLaunchActionId,
} from "./workbench-launch-actions";

interface WorkbenchTabBarProps {
  activeTabId: string | null;
  hasScheduled?: boolean;
  hasSubagentTasks: boolean;
  hasTasks: boolean;
  hasWorkGraph: boolean;
  isExpanded: boolean;
  narrow?: boolean;
  onClosePanel: () => void;
  onCloseTab: (tabId: string) => void;
  onLaunch: (action: WorkbenchLaunchActionId) => void;
  onSelectTab: (tabId: string) => void;
  onToggleExpand: () => void;
  tabs: WorkbenchTab[];
  threadsScope?: ThreadScope;
}

function getTabIcon(kind: WorkbenchTab["kind"]) {
  switch (kind) {
    case "files":
      return Folder;
    case "terminal":
      return Terminal;
    case "browser":
      return Globe;
    case "workgraph":
      return Workflow;
    case "subagents":
      return Bot;
    case "tasks":
      return ListChecks;
    case "deliverables":
      return Package;
    case "scheduled":
      return CalendarClock;
    case "launcher":
    default:
      return Search;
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
      return t("room.workgraph");
    case "subagents":
      return t("workbench.tab_subagents");
    case "tasks":
      return t("thread.tab");
    case "deliverables":
      return t("deliverables.tab");
    case "scheduled":
      return t("project.tab_scheduled");
  }
}

export function WorkbenchTabBar({
  activeTabId,
  hasScheduled = false,
  hasSubagentTasks,
  hasTasks,
  hasWorkGraph,
  isExpanded,
  narrow = false,
  onClosePanel,
  onCloseTab,
  onLaunch,
  onSelectTab,
  onToggleExpand,
  tabs,
  threadsScope,
}: WorkbenchTabBarProps) {
  const { t } = useI18n();
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [isLaunchMenuOpen, setIsLaunchMenuOpen] = useState(false);
  const launchActions = buildWorkbenchLaunchActions(t, { hasScheduled, hasSubagentTasks, hasTasks, hasWorkGraph });
  const showTasksEntry = hasTasks && !tabs.some((tab) => tab.kind === "tasks");

  return (
    <WorkspacePanelTabBar
      actions={(
        <>
          {showTasksEntry ? <ResidentThreadsEntry onOpen={() => onLaunch("tasks")} scope={threadsScope} /> : null}
          {narrow ? null : (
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
          )}
          <UiIconButton
            aria-label={t("workbench.toggle_close")}
            aria-pressed
            className="bg-(--surface-interactive-active-background) text-(--text-strong)"
            data-tour-anchor={CONVERSATION_TOUR_ANCHORS.tab_workspace}
            focusInset
            onClick={onClosePanel}
            size="sm"
            tooltip={t("workbench.toggle_close")}
            variant="ghost"
          >
            <PanelRight aria-hidden="true" className="h-4 w-4" />
          </UiIconButton>
        </>
      )}
      ariaLabel={t("workbench.panel_label")}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        const Icon = getTabIcon(tab.kind);
        const title = resolveTabTitle(tab, t);
        return (
          <div key={tab.id} className={cn(getWorkspacePanelTabClassName(isActive), "pl-2 pr-1")}>
            <button
              aria-selected={isActive}
              className={getWorkspacePanelTabButtonClassName(isActive)}
              onClick={() => onSelectTab(tab.id)}
              role="tab"
              type="button"
            >
              {/* 文件标签显示当前文件的类型图标，与文件树一致；其余标签用与「+」菜单相同的视图图标。 */}
              {tab.kind === "files" && tab.activePath ? (
                <img
                  alt=""
                  aria-hidden="true"
                  className={cn(WORKSPACE_PANEL_HEADER_ICON_CLASS, "shrink-0")}
                  src={getWorkspaceFileVisual(title).iconSrc}
                />
              ) : tab.kind === "tasks" ? (
                <span className="relative shrink-0">
                  <Icon aria-hidden="true" className={getWorkspacePanelTabIconClassName(isActive)} />
                  <ResidentThreadsActivityDot className="-right-0.5 -top-0.5" scope={threadsScope} />
                </span>
              ) : (
                <Icon aria-hidden="true" className={getWorkspacePanelTabIconClassName(isActive)} />
              )}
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
              variant="ghost"
            >
              <X aria-hidden="true" className="h-3 w-3" />
            </UiIconButton>
          </div>
        );
      })}

      <UiIconButton
        aria-expanded={isLaunchMenuOpen}
        aria-haspopup="menu"
        aria-label={t("workbench.new_tab")}
        className="shrink-0"
        focusInset
        onClick={() => setIsLaunchMenuOpen((open) => !open)}
        ref={addButtonRef}
        size="sm"
        tooltip={isLaunchMenuOpen ? null : t("workbench.new_tab")}
        variant="ghost"
      >
        <Plus aria-hidden="true" className={WORKSPACE_PANEL_HEADER_ICON_CLASS} />
      </UiIconButton>
      <UiActionMenu
        align="start"
        anchorRef={addButtonRef}
        ariaLabel={t("workbench.new_tab")}
        isOpen={isLaunchMenuOpen}
        items={launchActions.map((action) => {
          const Icon = action.icon;
          return {
            icon: <Icon aria-hidden="true" className="h-4 w-4" />,
            label: action.label,
            trailing: action.shortcut,
            value: action.id,
          };
        })}
        minWidth={220}
        onClose={() => setIsLaunchMenuOpen(false)}
        onSelect={(value) => {
          setIsLaunchMenuOpen(false);
          onLaunch(value as WorkbenchLaunchActionId);
        }}
      />
    </WorkspacePanelTabBar>
  );
}
