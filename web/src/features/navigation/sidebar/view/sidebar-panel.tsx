/**
 * INPUT: 上层已装配的一级导航、固定会话、目录内容与侧栏系统动作。
 * OUTPUT: 展开/收起共用的主侧栏壳层（含品牌栏夜空装饰层）及纯图标的唯一紧凑导航轨，轨道底部承载账号头像菜单；桌面有新版本时目录列底部出现与头像同行的更新提示条。
 * POS: 主侧栏纯视图边界，不读取路由、Store 或业务 API。
 */
import {
  type ComponentType,
  type PointerEventHandler,
  type ReactNode,
  type RefObject,
} from "react";

import { CapabilitySidebarPanel } from "@/features/capability/sidebar/capability-sidebar-panel";
import { ChatSidebarPanelContent } from "@/features/home/sidebar/chat-sidebar-panel";
import { ContactsSidebarPanelContent } from "@/features/home/sidebar/contacts-sidebar-panel";
import { ProjectsSidebarPanelContent } from "@/features/projects/sidebar/projects-sidebar-panel";
import { SIDEBAR_TOUR_ANCHORS } from "@/features/onboarding/tours/sidebar-navigation-tour";
import { HOME_SIDEBAR_PADDING_CLASS } from "@/shared/ui/layout/layout-constants";
import { cn } from "@/shared/ui/class-name";
import { WORKSPACE_HEADER_HEIGHT_CLASS } from "@/shared/ui/workspace/surface/workspace-header-layout";

import { SidebarBrandLink } from "./sidebar-brand-link";
import type { SidebarSkyVariant } from "@/shared/theme/sidebar-sky-preference";

import { SidebarNightSky } from "./sidebar-night-sky";
import { SidebarPinnedConversations } from "./sidebar-pinned-conversations";
import { SidebarPrimaryTabs } from "./sidebar-primary-tabs";
import { SidebarUpdateCard } from "./sidebar-update-card";
import { useSidebarDesktopUpdate } from "./use-sidebar-update-version";
import {
  SidebarAccountMenu,
  type SidebarUtilityActionsProps,
  SidebarPanelToggleAction,
} from "./sidebar-utility-actions";
import type {
  SidebarPrimaryTab,
  SidebarPrimaryTabItem,
  SidebarPinnedConversationItem,
  SidebarPinnedConversationPlacement,
} from "./sidebar-wide-panel-types";

interface SidebarPanelProps {
  activeTab: SidebarPrimaryTab;
  collapsed: boolean;
  expandedWidth: number | string;
  brandLabel: string;
  navigationLabel: string;
  onPointerDown: PointerEventHandler<HTMLDivElement>;
  onPointerLeave: PointerEventHandler<HTMLDivElement>;
  onPointerMove: PointerEventHandler<HTMLDivElement>;
  onPointerUp: PointerEventHandler<HTMLDivElement>;
  onSelectTab: (tab: SidebarPrimaryTab) => void;
  pinnedConversations: {
    items: SidebarPinnedConversationItem[];
    label: string;
    onReorder: (
      source: SidebarPinnedConversationItem,
      target: SidebarPinnedConversationItem,
      placement: SidebarPinnedConversationPlacement,
    ) => void;
    onSelect: (item: SidebarPinnedConversationItem) => void;
    onUnpin: (item: SidebarPinnedConversationItem) => void;
    reorderLabel: string;
    unpinLabel: string;
  };
  resizable: boolean;
  resizeHotzoneActive: boolean;
  resizing: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  settingsNavigation?: ReactNode;
  showSplitEdge: boolean;
  /** null 表示用户在外观设置中关闭了天空，品牌栏回到普通底面。 */
  skyVariant: SidebarSkyVariant | null;
  tabs: SidebarPrimaryTabItem[];
  utility: SidebarUtilityActionsProps;
}

const PANEL_CONTENT: Record<SidebarPrimaryTab, ComponentType> = {
  capabilities: CapabilityPanel,
  chat: ChatSidebarPanelContent,
  contacts: ContactsSidebarPanelContent,
  projects: ProjectsSidebarPanelContent,
};

export function SidebarPanel({
  activeTab,
  collapsed,
  expandedWidth,
  brandLabel,
  navigationLabel,
  onPointerDown,
  onPointerLeave,
  onPointerMove,
  onPointerUp,
  onSelectTab,
  pinnedConversations,
  resizable,
  resizeHotzoneActive,
  resizing,
  rootRef,
  settingsNavigation,
  showSplitEdge,
  skyVariant,
  tabs,
  utility,
}: SidebarPanelProps) {
  const ActivePanelContent = PANEL_CONTENT[activeTab];
  const width = collapsed ? 0 : expandedWidth;
  const resizeEnabled = resizable && !collapsed;
  const desktopUpdate = useSidebarDesktopUpdate();

  return (
    <>
      {collapsed && utility.showPanelToggle ? (
        <div className="sidebar-panel-collapsed-toggle">
          <SidebarPanelToggleAction
            labels={utility.labels}
            onCollapse={utility.onCollapse}
            onExpand={utility.onExpand}
            showPanelToggle
            variant="rail"
          />
        </div>
      ) : null}
      <div
        aria-hidden={collapsed || undefined}
        className={cn(
          "sidebar-panel-shell desktop-rail relative flex h-full shrink-0 flex-col overflow-hidden",
          !collapsed && HOME_SIDEBAR_PADDING_CLASS,
          resizeEnabled && resizeHotzoneActive && "cursor-col-resize",
        )}
        data-shell-split-edge={showSplitEdge && !collapsed ? "true" : undefined}
        data-sidebar-sky={skyVariant ? undefined : "off"}
        data-sidebar-collapsed={collapsed ? "true" : undefined}
        data-sidebar-resizing={
          resizeEnabled && resizing ? "true" : undefined
        }
        onLostPointerCapture={resizeEnabled ? onPointerUp : undefined}
        onPointerCancel={resizeEnabled ? onPointerUp : undefined}
        onPointerDown={resizeEnabled ? onPointerDown : undefined}
        onPointerLeave={resizeEnabled ? onPointerLeave : undefined}
        onPointerMove={resizeEnabled ? onPointerMove : undefined}
        onPointerUp={resizeEnabled ? onPointerUp : undefined}
        inert={collapsed ? true : undefined}
        ref={resizeEnabled ? rootRef : undefined}
        style={{ width }}
      >
        {/* 品牌栏背后的天空装饰层：纯视觉、不拦截指针，由 theme-recipes 配方按主题着色；用户关闭时整层不挂载。 */}
        {skyVariant ? (
          <div aria-hidden="true" className="sidebar-panel-sky" data-sky-variant={skyVariant}>
            <SidebarNightSky variant={skyVariant} />
          </div>
        ) : null}
        <div
          className={cn(
            "sidebar-panel-header shell-region-header -mr-1.5 flex shrink-0 items-center",
            WORKSPACE_HEADER_HEIGHT_CLASS,
            collapsed ? "px-2" : "pl-3 pr-2",
            "max-lg:px-4",
          )}
          data-desktop-window-controls-leading={
            collapsed ? undefined : "true"
          }
          data-desktop-window-drag-region
        >
          <SidebarBrandLink collapsed={collapsed} label={brandLabel} />
          <div aria-hidden="true" className="w-4 shrink-0 self-stretch" />
          {!collapsed ? (
            <div className="sidebar-panel-header-toggle shrink-0">
              <SidebarPanelToggleAction
                labels={utility.labels}
                onCollapse={utility.onCollapse}
                onExpand={utility.onExpand}
                showPanelToggle={utility.showPanelToggle}
                variant="panel"
              />
            </div>
          ) : null}
        </div>
        {settingsNavigation ? (
          <div
            className={cn(
              "flex min-h-0 flex-1 flex-col",
              collapsed && "-mr-1.5",
            )}
          >
            {settingsNavigation}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <nav
              aria-label={navigationLabel}
              className="shell-navigation-rail -mb-1.5 flex min-h-0 shrink-0 flex-col pb-1.5"
            >
              <div className="w-full shrink-0">
                <SidebarPrimaryTabs
                  activeTab={activeTab}
                  items={tabs}
                  onSelect={onSelectTab}
                />
              </div>
              <SidebarPinnedConversations {...pinnedConversations} />
              <div className="mt-auto" />
              {collapsed ? null : <SidebarAccountMenu {...utility} />}
            </nav>
            <div
              className={cn(
                "sidebar-panel-directory flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pt-2.5 pb-0",
                collapsed && "pointer-events-none opacity-0",
              )}
            >
              <ActivePanelContent />
              {desktopUpdate.state ? (
                <div className="sidebar-panel-update shrink-0 pl-2 pr-0.5 pb-[calc(var(--sidebar-shell-leading-padding,4px)/2)] pt-2">
                  <SidebarUpdateCard skyVariant={skyVariant} update={desktopUpdate} />
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function CapabilityPanel() {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-tour-anchor={SIDEBAR_TOUR_ANCHORS.capabilities_list}
    >
      <CapabilitySidebarPanel />
    </div>
  );
}
