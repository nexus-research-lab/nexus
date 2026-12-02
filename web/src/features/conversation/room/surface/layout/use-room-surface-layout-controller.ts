// INPUT: 当前 Room/Agent/Session 身份、Thread 开关与工作区文件打开回调。
// OUTPUT: 多标签工作台命令、子任务来源、快捷键与按聊天栏剩余宽度联动收起宽侧栏的桌面布局控制器。
// POS: Room 桌面导航编排；工作台多标签状态归 useWorkbenchStore，收起时保留标签实例。
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { HOME_SIDE_PANEL_DEFAULT_WIDTH_PERCENT } from "@/shared/ui/layout/home-layout";
import { useSidebarStore } from "@/store/sidebar";
import {
  EMPTY_ROOM_WORKBENCH_STATE,
  useWorkbenchStore,
} from "@/store/workbench";
import type { AgentConversationIdentity } from "@/types/agent/agent-conversation";
import type { RoomSurfaceTabKey } from "@/features/conversation/room/surface/header/room-header-tabs";

import { resolveRoomSubagentTaskSource } from "../room-surface-model";
import { useWorkbenchShortcuts } from "../workbench/use-workbench-shortcuts";
import { getRoomSidePanelWidthRange, type RoomSidePanelKind } from "./room-side-panel-width";

/** 主侧栏一级导航 Dock 的固定宽度，与 features/navigation/sidebar 的布局合同一致。 */
const SIDEBAR_DOCK_WIDTH = 64;
/** 右栏打开后聊天栏至少保留的可读宽度；只有保不住时才收起主侧栏目录。 */
const MIN_CHAT_COLUMN_WIDTH = 440;

interface RoomSurfaceLayoutControllerOptions {
  conversationId: string | null;
  currentAgentId: string;
  currentAgentSessionIdentity: AgentConversationIdentity | null;
  isDm: boolean;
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
    storedWidthPercent || HOME_SIDE_PANEL_DEFAULT_WIDTH_PERCENT,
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
    handleOpenFiles,
    handleOpenSubagentTask,
    handleOpenSubagents,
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
 * 右栏打开时按真实几何决定是否收起主侧栏目录：先假设目录保持展开，
 * 用与右栏相同的宽度投影算出聊天栏剩余宽度，低于可读下限才收起，空间够就不动。
 */
function useWidePanelAutoCollapse(
  rightPanelKind: RoomSidePanelKind | null,
  widthPercent: number,
) {
  const viewportWidth = useViewportWidth();
  const widePanelWidth = useSidebarStore((state) => state.wide_panel_width);
  const shouldAutoCollapse = rightPanelKind !== null
    && resolveChatColumnWidth(rightPanelKind, widthPercent, viewportWidth - SIDEBAR_DOCK_WIDTH - widePanelWidth)
      < MIN_CHAT_COLUMN_WIDTH;
  const isRightPanelOpen = rightPanelKind !== null;
  const collapseWidePanel = useSidebarStore(
    (state) => state.collapse_wide_panel_for_right_panel,
  );
  const restoreWidePanel = useSidebarStore(
    (state) => state.expand_wide_panel_after_right_panel,
  );

  useEffect(() => {
    if (isRightPanelOpen && shouldAutoCollapse) {
      collapseWidePanel();
      return;
    }
    restoreWidePanel();
  }, [collapseWidePanel, isRightPanelOpen, restoreWidePanel, shouldAutoCollapse]);

  useEffect(() => () => {
    restoreWidePanel();
  }, [restoreWidePanel]);
}

function resolveChatColumnWidth(
  kind: RoomSidePanelKind,
  widthPercent: number,
  containerWidth: number,
): number {
  const range = getRoomSidePanelWidthRange(kind, widthPercent, containerWidth);
  return range ? containerWidth - range.value : 0;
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
