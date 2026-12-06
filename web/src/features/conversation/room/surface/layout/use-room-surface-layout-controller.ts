// INPUT: 当前 Room/Agent/Session 身份、Thread 开关与工作区文件打开回调。
// OUTPUT: 多标签工作台命令（含主窗口任务标签）、子任务来源、快捷键与按聊天栏剩余宽度联动收起宽侧栏的桌面布局控制器。
// POS: Room 桌面导航编排；工作台多标签状态归 useWorkbenchStore，收起时保留标签实例。
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  HOME_SIDE_PANEL_DEFAULT_WIDTH_PERCENT,
  HOME_SIDE_PANEL_EXPANDED_WIDTH_PERCENT,
} from "@/shared/ui/layout/layout-constants";
import { useSidebarStore } from "@/store/sidebar";
import {
  EMPTY_ROOM_WORKBENCH_STATE,
  useWorkbenchStore,
} from "@/store/workbench";
import type { AgentConversationIdentity } from "@/types/agent/agent-conversation";
import type { RoomSurfaceTabKey } from "@/features/conversation/room/surface/header/room-header-tabs";

import { resolveRoomSubagentTaskSource } from "../room-surface-model";
import { useWorkbenchShortcuts } from "../workbench/use-workbench-shortcuts";
import { getRoomSidePanelRenderedWidth, type RoomSidePanelKind } from "./room-side-panel-width";

/** 主侧栏一级导航 Dock 的固定宽度，与 features/navigation/sidebar 的布局合同一致。 */
const SIDEBAR_DOCK_WIDTH = 64;
/** 右栏打开后聊天栏至少保留的可读宽度；只有保不住时才收起主侧栏目录。 */
const MIN_CHAT_COLUMN_WIDTH = 440;
/** 自动收起后再自动恢复侧栏的额外余量，防止在临界像素附近来回切换。 */
const WIDE_PANEL_RESTORE_HYSTERESIS_PX = 24;

interface RoomSurfaceLayoutControllerOptions {
  conversationId: string | null;
  currentAgentId: string;
  currentAgentSessionIdentity: AgentConversationIdentity | null;
  isDm: boolean;
  isSidePanelResizing?: boolean;
  isThreadPanelOpen: boolean;
  onOpenWorkspaceFile: (path: string | null, workspaceAgentId?: string | null) => void;
  roomId: string | null;
}

export function resolveWorkbenchRoomKey(
  roomId: string | null,
  currentAgentId: string,
): string {
  const normalizedRoomId = roomId?.trim();
  if (normalizedRoomId) return normalizedRoomId;
  return `agent:${currentAgentId}`;
}

export function useRoomSurfaceLayoutController({
  conversationId,
  currentAgentId,
  currentAgentSessionIdentity,
  isDm,
  isSidePanelResizing = false,
  isThreadPanelOpen,
  onOpenWorkspaceFile,
  roomId,
}: RoomSurfaceLayoutControllerOptions) {
  const roomKey = resolveWorkbenchRoomKey(roomId, currentAgentId);
  const workbench = useWorkbenchStore(
    (state) => state.byRoom[roomKey] ?? EMPTY_ROOM_WORKBENCH_STATE,
  );
  const storedWidthPercent = useWorkbenchStore((state) => state.widthPercent);
  const closePanelInStore = useWorkbenchStore((state) => state.closePanel);
  const closeTabInStore = useWorkbenchStore((state) => state.closeTab);
  const openBrowserTabInStore = useWorkbenchStore((state) => state.openBrowserTab);
  const openFilesTabInStore = useWorkbenchStore((state) => state.openFilesTab);
  const openSingletonTabInStore = useWorkbenchStore((state) => state.openSingletonTab);
  const openTasksTabInStore = useWorkbenchStore((state) => state.openTasksTab);
  const openTerminalTabInStore = useWorkbenchStore((state) => state.openTerminalTab);
  const setActiveTabInStore = useWorkbenchStore((state) => state.setActiveTab);
  const setWidthPercentInStore = useWorkbenchStore((state) => state.setWidthPercent);
  const toggleExpandInStore = useWorkbenchStore((state) => state.toggleExpand);
  const toggleOpenInStore = useWorkbenchStore((state) => state.toggleOpen);
  const updateBrowserTabInStore = useWorkbenchStore((state) => state.updateBrowserTab);
  const updateTerminalTabInStore = useWorkbenchStore((state) => state.updateTerminalTab);

  const [subagentRequest, setSubagentRequest] = useState({
    hostAgentId: null as string | null,
    key: 0,
    toolUseId: null as string | null,
  });

  const subagentTaskSource = useMemo(
    () => resolveRoomSubagentTaskSource({
      conversationId,
      isDm,
      roomId,
      sessionIdentity: currentAgentSessionIdentity,
    }),
    [conversationId, currentAgentSessionIdentity, isDm, roomId],
  );

  useWidePanelAutoCollapse(
    workbench.isOpen ? (workbench.isExpanded ? "auxiliary-expanded" : "auxiliary")
      : isThreadPanelOpen ? "thread" : null,
    workbench.isOpen && workbench.isExpanded
      ? HOME_SIDE_PANEL_EXPANDED_WIDTH_PERCENT
      : storedWidthPercent || HOME_SIDE_PANEL_DEFAULT_WIDTH_PERCENT,
    isSidePanelResizing,
  );

  const activeTab = workbench.tabs.find((tab) => tab.id === workbench.activeTabId) ?? null;
  const activeHeaderTab: RoomSurfaceTabKey = !workbench.isOpen || !activeTab
    ? "chat"
    : activeTab.kind === "workgraph"
    ? "workgraph"
    : activeTab.kind === "subagents"
    ? "subagents"
    : activeTab.kind === "files"
    ? "workspace"
    : "chat";

  const handleToggleWorkbench = useCallback(() => {
    toggleOpenInStore(roomKey);
  }, [roomKey, toggleOpenInStore]);

  const handleCloseWorkbench = useCallback(() => {
    closePanelInStore(roomKey);
  }, [closePanelInStore, roomKey]);

  const handleOpenFiles = useCallback((path?: string | null, workspaceAgentId?: string | null) => {
    if (path !== undefined) {
      onOpenWorkspaceFile(path, workspaceAgentId);
    }
    openFilesTabInStore(roomKey, {
      agentId: workspaceAgentId ?? undefined,
      path: path ?? undefined,
    });
  }, [onOpenWorkspaceFile, openFilesTabInStore, roomKey]);

  const handleOpenTerminal = useCallback(() => {
    openTerminalTabInStore(roomKey, { agentId: currentAgentId });
  }, [currentAgentId, openTerminalTabInStore, roomKey]);

  const handleOpenBrowser = useCallback((url?: string) => {
    openBrowserTabInStore(roomKey, { url });
  }, [openBrowserTabInStore, roomKey]);

  const handleOpenWorkGraph = useCallback(() => {
    openSingletonTabInStore(roomKey, "workgraph");
  }, [openSingletonTabInStore, roomKey]);

  const handleOpenDeliverables = useCallback(() => {
    openSingletonTabInStore(roomKey, "deliverables");
  }, [openSingletonTabInStore, roomKey]);

  const handleOpenScheduled = useCallback(() => {
    openSingletonTabInStore(roomKey, "scheduled");
  }, [openSingletonTabInStore, roomKey]);

  const handleOpenTasks = useCallback((threadId?: string | null) => {
    openTasksTabInStore(roomKey, threadId);
  }, [openTasksTabInStore, roomKey]);

  const handleOpenSubagents = useCallback(() => {
    setSubagentRequest((current) => ({
      hostAgentId: null,
      key: current.key + 1,
      toolUseId: null,
    }));
    openSingletonTabInStore(roomKey, "subagents");
  }, [openSingletonTabInStore, roomKey]);

  const handleOpenSubagentTask = useCallback((
    toolUseId: string,
    hostAgentId?: string | null,
  ) => {
    const normalizedToolUseId = toolUseId.trim();
    if (!normalizedToolUseId || !subagentTaskSource) {
      return;
    }
    setSubagentRequest((current) => ({
      hostAgentId: hostAgentId?.trim() || null,
      key: current.key + 1,
      toolUseId: normalizedToolUseId,
    }));
    openSingletonTabInStore(roomKey, "subagents");
  }, [openSingletonTabInStore, roomKey, subagentTaskSource]);

  const handleChangeHeaderTab = useCallback((tab: RoomSurfaceTabKey) => {
    if (tab === "chat") {
      closePanelInStore(roomKey);
      return;
    }
    if (tab === "workspace") {
      handleOpenFiles(undefined);
      return;
    }
    if (tab === "workgraph") {
      handleOpenWorkGraph();
      return;
    }
    if (tab === "subagents") {
      handleOpenSubagents();
    }
  }, [closePanelInStore, handleOpenFiles, handleOpenSubagents, handleOpenWorkGraph, roomKey]);


  const handleCloseTab = useCallback((tabId: string) => {
    closeTabInStore(roomKey, tabId);
  }, [closeTabInStore, roomKey]);

  const handleSelectTab = useCallback((tabId: string) => {
    setActiveTabInStore(roomKey, tabId);
  }, [roomKey, setActiveTabInStore]);

  const handleToggleExpand = useCallback(() => {
    toggleExpandInStore(roomKey);
  }, [roomKey, toggleExpandInStore]);

  const handleUpdateBrowserTab = useCallback((
    tabId: string,
    patch: { title?: string; url?: string },
  ) => {
    updateBrowserTabInStore(roomKey, tabId, patch);
  }, [roomKey, updateBrowserTabInStore]);

  const handleBindTerminalTab = useCallback((
    tabId: string,
    binding: { agentId: string; terminalId: string | null },
  ) => {
    updateTerminalTabInStore(roomKey, tabId, binding);
  }, [roomKey, updateTerminalTabInStore]);

  useEffect(() => {
    const subagentsTab = workbench.tabs.find((tab) => tab.kind === "subagents");
    if (subagentsTab && !subagentTaskSource) {
      closeTabInStore(roomKey, subagentsTab.id);
    }
  }, [closeTabInStore, roomKey, subagentTaskSource, workbench.tabs]);

  useWorkbenchShortcuts({
    enabled: true,
    onOpenBrowser: () => handleOpenBrowser(),
    onOpenFiles: () => handleOpenFiles(undefined),
    onOpenTerminal: handleOpenTerminal,
    onToggleWorkbench: handleToggleWorkbench,
  });

  return {
    activeHeaderTab,
    handleChangeHeaderTab,
    handleCloseTab,
    handleCloseWorkbench,
    handleOpenBrowser,
    handleOpenDeliverables,
    handleOpenFiles,
    handleOpenScheduled,
    handleOpenSubagentTask,
    handleOpenSubagents,
    handleOpenTasks,
    handleOpenTerminal,
    handleOpenWorkGraph,
    handleSelectTab,
    handleToggleExpand,
    handleToggleWorkbench,
    handleUpdateBrowserTab,
    handleBindTerminalTab,
    isWorkbenchOpen: workbench.isOpen,
    setWidthPercent: setWidthPercentInStore,
    storedWidthPercent,
    subagentRequest,
    subagentTaskSource,
    workbench,
  };
}

/**
 * 右栏打开时判断主侧栏是否应自动收起：始终按「主侧栏展开」时的分栏容器宽度，
 * 用右栏实际渲染像素算出聊天栏剩余宽度。
 * - 侧栏展开时：剩余低于可读下限即收起；
 * - 侧栏已收起时：剩余需高于下限 + 滞回余量才恢复，在阈值附近形成死区，避免来回切换。
 * 宽度偏好是百分比、与侧栏是否收起无关，所以两侧判断用同一几何即可保持单调。
 */
export function shouldAutoCollapseWidePanel({
  isCurrentlyCollapsed,
  rightPanelKind,
  viewportWidth,
  widePanelWidth,
  widthPercent,
}: {
  isCurrentlyCollapsed: boolean;
  rightPanelKind: RoomSidePanelKind | null;
  viewportWidth: number;
  widePanelWidth: number;
  widthPercent: number;
}): boolean {
  if (rightPanelKind === null) {
    return false;
  }
  const containerWithWide = viewportWidth - SIDEBAR_DOCK_WIDTH - widePanelWidth;
  if (containerWithWide <= 0) {
    return true;
  }
  const chatWidthIfExpanded = containerWithWide
    - getRoomSidePanelRenderedWidth(rightPanelKind, widthPercent, containerWithWide);
  const threshold = isCurrentlyCollapsed
    ? MIN_CHAT_COLUMN_WIDTH + WIDE_PANEL_RESTORE_HYSTERESIS_PX
    : MIN_CHAT_COLUMN_WIDTH;
  return chatWidthIfExpanded < threshold;
}

/**
 * 右栏打开时按真实几何决定是否收起主侧栏目录；拖动右栏分隔条期间暂停切换，
 * 松手后再统一结算，避免拖动过程中侧栏突然收起/展开把分隔条从光标下推走。
 */
function useWidePanelAutoCollapse(
  rightPanelKind: RoomSidePanelKind | null,
  widthPercent: number,
  isResizing: boolean,
) {
  const viewportWidth = useViewportWidth();
  const widePanelWidth = useSidebarStore((state) => state.wide_panel_width);
  const widePanelCollapsed = useSidebarStore((state) => Boolean(state.wide_panel_collapsed));
  const shouldAutoCollapse = shouldAutoCollapseWidePanel({
    isCurrentlyCollapsed: widePanelCollapsed,
    rightPanelKind,
    viewportWidth,
    widePanelWidth,
    widthPercent,
  });
  const isRightPanelOpen = rightPanelKind !== null;
  const collapseWidePanel = useSidebarStore(
    (state) => state.collapse_wide_panel_for_right_panel,
  );
  const restoreWidePanel = useSidebarStore(
    (state) => state.expand_wide_panel_after_right_panel,
  );

  useEffect(() => {
    if (isResizing) {
      return;
    }
    if (isRightPanelOpen && shouldAutoCollapse) {
      collapseWidePanel();
      return;
    }
    restoreWidePanel();
  }, [collapseWidePanel, isResizing, isRightPanelOpen, restoreWidePanel, shouldAutoCollapse]);

  useEffect(() => () => {
    restoreWidePanel();
  }, [restoreWidePanel]);
}

function useViewportWidth(): number {
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 0 : window.innerWidth));
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return width;
}
