/**
 * INPUT: Room/DM 工作台作用域键、多标签操作命令与持久化宽度偏好。
 * OUTPUT: useWorkbenchStore（按 Room 维护多标签集合、激活项、展开/折叠保活状态；任务与产出标签唯一，任务标签记住打开的任务；终端标签只在桌面 App 创建与恢复；
 *         Agent 浏览器标签按 Room+Agent 确定性 ID 唯一）、agentBrowserTabId 与 owner reset。
 * POS: 右侧工作台唯一状态源；视图只投影标签与收起态，不在组件内复制标签集合状态。
 */

import { isTerminalDesktopRuntime } from "@/config/desktop-runtime";
import { destroyAllDesktopBrowserPanes } from "@/lib/desktop-bridge";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import {
  clampHomeSidePanelWidthPercent,
  HOME_SIDE_PANEL_DEFAULT_WIDTH_PERCENT,
} from "@/shared/ui/layout/layout-constants";

export type WorkbenchTabKind =
  | "launcher"
  | "files"
  | "terminal"
  | "browser"
  | "workgraph"
  | "subagents"
  | "tasks"
  | "deliverables"
  | "scheduled";

export type WorkbenchTab =
  | {
    id: string;
    kind: "launcher";
  }
  | {
    activePath: string | null;
    agentId: string | null;
    id: string;
    kind: "files";
  }
  | {
    agentId: string | null;
    id: string;
    kind: "terminal";
    terminalId: string | null;
    title: string;
  }
  | {
    // 非空表示该标签由 Agent 驱动：ID 确定、原生窗格在视图卸载后保活，只在关闭标签时回收。
    agentId?: string | null;
    id: string;
    kind: "browser";
    title: string;
    url: string;
  }
  | {
    id: string;
    kind: "workgraph";
  }
  | {
    id: string;
    kind: "subagents";
  }
  | {
    // 主窗口「产出」：交付过的文件列表。
    id: string;
    kind: "deliverables";
  }
  | {
    // 主窗口或项目「定时」：绑定到当前常驻对话的定时任务列表。
    id: string;
    kind: "scheduled";
  }
  | {
    // 主窗口或项目后台任务；threadId 非空时面板停在该任务的详情。
    id: string;
    kind: "tasks";
    threadId: string | null;
  };

export interface RoomWorkbenchState {
  activeTabId: string | null;
  isExpanded: boolean;
  isOpen: boolean;
  tabs: WorkbenchTab[];
}

export const EMPTY_ROOM_WORKBENCH_STATE: RoomWorkbenchState = Object.freeze({
  activeTabId: null,
  isExpanded: false,
  isOpen: false,
  tabs: [],
});

interface WorkbenchStoreState {
  byRoom: Record<string, RoomWorkbenchState>;
  widthPercent: number;
  closePanel: (roomKey: string) => void;
  closeTab: (roomKey: string, tabId: string) => void;
  ensureAgentBrowserTab: (
    roomKey: string,
    agentId: string,
    options?: { activate?: boolean; url?: string },
  ) => string;
  openBrowserTab: (
    roomKey: string,
    options?: {
      replaceLauncher?: boolean;
      title?: string;
      url?: string;
    },
  ) => string;
  openFilesTab: (
    roomKey: string,
    options?: {
      agentId?: string | null;
      path?: string | null;
    },
  ) => string;
  openPanel: (roomKey: string) => void;
  openSingletonTab: (
    roomKey: string,
    kind: "workgraph" | "subagents" | "deliverables" | "scheduled",
  ) => string;
  /** 打开（或切到）唯一的任务标签；threadId 给出时同时打开该任务详情，null 回到列表。 */
  openTasksTab: (roomKey: string, threadId?: string | null) => string;
  openTerminalTab: (
    roomKey: string,
    options?: {
      agentId?: string | null;
      replaceLauncher?: boolean;
      title?: string;
    },
  ) => string;
  setActiveTab: (roomKey: string, tabId: string) => void;
  setWidthPercent: (widthPercent: number) => void;
  toggleExpand: (roomKey: string) => void;
  toggleOpen: (roomKey: string) => void;
  updateBrowserTab: (
    roomKey: string,
    tabId: string,
    patch: { title?: string; url?: string },
  ) => void;
  updateFilesTab: (
    roomKey: string,
    patch: { activePath?: string | null; agentId?: string | null },
  ) => void;
  updateTerminalTab: (
    roomKey: string,
    tabId: string,
    patch: { agentId?: string | null; terminalId?: string | null; title?: string },
  ) => void;
}

let tabSequence = 0;

/** 同一 Room 内每个 Agent 只有一个浏览器标签；ID 同时作为原生窗格 ID，供中继与视图对齐。 */
export function agentBrowserTabId(roomKey: string, agentId: string): string {
  return `wb-browser-agent:${roomKey}:${agentId}`;
}

function createTabId(kind: WorkbenchTabKind): string {
  tabSequence += 1;
  return `wb-${kind}-${Date.now().toString(36)}-${tabSequence}`;
}

function getRoomState(
  byRoom: Record<string, RoomWorkbenchState>,
  roomKey: string,
): RoomWorkbenchState {
  return byRoom[roomKey] ?? EMPTY_ROOM_WORKBENCH_STATE;
}

function insertOrReplaceLauncher(
  room: RoomWorkbenchState,
  nextTab: WorkbenchTab,
  replaceLauncher: boolean,
): RoomWorkbenchState {
  const activeIndex = room.tabs.findIndex((tab) => tab.id === room.activeTabId);
  if (
    replaceLauncher
    && activeIndex >= 0
    && room.tabs[activeIndex]?.kind === "launcher"
  ) {
    const nextTabs = [...room.tabs];
    nextTabs[activeIndex] = nextTab;
    return {
      ...room,
      activeTabId: nextTab.id,
      isOpen: true,
      tabs: nextTabs,
    };
  }
  return {
    ...room,
    activeTabId: nextTab.id,
    isOpen: true,
    tabs: [...room.tabs, nextTab],
  };
}

function nextTerminalLabel(tabs: WorkbenchTab[]): string {
  const count = tabs.filter((tab) => tab.kind === "terminal").length;
  return count === 0 ? "Terminal" : `Terminal ${count + 1}`;
}

// 工作图与子智能体依赖当前会话的瞬时资源，不跨刷新恢复；终端保留 terminalId 以便重新挂载同一 PTY。
function stripTransientTabFields(tabs: WorkbenchTab[]): WorkbenchTab[] {
  return tabs.filter((tab) => tab.kind !== "subagents" && tab.kind !== "workgraph");
}

function dropTerminalTabs(
  byRoom: Record<string, RoomWorkbenchState>,
): Record<string, RoomWorkbenchState> {
  const next: Record<string, RoomWorkbenchState> = {};
  for (const [roomKey, room] of Object.entries(byRoom)) {
    const tabs = room.tabs.filter((tab) => tab.kind !== "terminal");
    if (tabs.length === 0) continue;
    next[roomKey] = {
      ...room,
      activeTabId: tabs.some((tab) => tab.id === room.activeTabId)
        ? room.activeTabId
        : (tabs[0]?.id ?? null),
      tabs,
    };
  }
  return next;
}

export const useWorkbenchStore = create<WorkbenchStoreState>()(
  persist(
    (set, get) => ({
      byRoom: {},
      widthPercent: HOME_SIDE_PANEL_DEFAULT_WIDTH_PERCENT,

      openPanel: (roomKey) => {
        if (!roomKey) return;
        set((state) => {
          const room = getRoomState(state.byRoom, roomKey);
          if (room.tabs.length > 0) {
            return {
              byRoom: {
                ...state.byRoom,
                [roomKey]: {
                  ...room,
                  activeTabId: room.activeTabId ?? room.tabs[0]?.id ?? null,
                  isOpen: true,
                },
              },
            };
          }
          const launcher: WorkbenchTab = { id: createTabId("launcher"), kind: "launcher" };
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: {
                ...room,
                activeTabId: launcher.id,
                isOpen: true,
                tabs: [launcher],
              },
            },
          };
        });
      },

      closePanel: (roomKey) => {
        if (!roomKey) return;
        set((state) => {
          const room = state.byRoom[roomKey];
          if (!room || !room.isOpen) return state;
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: {
                ...room,
                isOpen: false,
              },
            },
          };
        });
      },

      toggleOpen: (roomKey) => {
        if (!roomKey) return;
        const room = getRoomState(get().byRoom, roomKey);
        if (room.isOpen) {
          get().closePanel(roomKey);
          return;
        }
        get().openPanel(roomKey);
      },

      toggleExpand: (roomKey) => {
        if (!roomKey) return;
        set((state) => {
          const room = getRoomState(state.byRoom, roomKey);
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: {
                ...room,
                isExpanded: !room.isExpanded,
              },
            },
          };
        });
      },

      setWidthPercent: (widthPercent) => {
        if (!Number.isFinite(widthPercent)) return;
        set({ widthPercent: clampHomeSidePanelWidthPercent(widthPercent) });
      },

      setActiveTab: (roomKey, tabId) => {
        if (!roomKey) return;
        set((state) => {
          const room = getRoomState(state.byRoom, roomKey);
          if (!room.tabs.some((tab) => tab.id === tabId)) {
            return state;
          }
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: {
                ...room,
                activeTabId: tabId,
                isOpen: true,
              },
            },
          };
        });
      },

      openFilesTab: (roomKey, options) => {
        let targetId = "";
        set((state) => {
          const room = getRoomState(state.byRoom, roomKey);
          const existing = room.tabs.find((tab) => tab.kind === "files");
          if (existing && existing.kind === "files") {
            targetId = existing.id;
            const nextTab: WorkbenchTab = {
              ...existing,
              activePath: options?.path !== undefined ? options.path : existing.activePath,
              agentId: options?.agentId !== undefined ? options.agentId : existing.agentId,
            };
            return {
              byRoom: {
                ...state.byRoom,
                [roomKey]: {
                  ...room,
                  activeTabId: existing.id,
                  isOpen: true,
                  tabs: room.tabs.map((tab) => (tab.id === existing.id ? nextTab : tab)),
                },
              },
            };
          }
          const created: WorkbenchTab = {
            activePath: options?.path ?? null,
            agentId: options?.agentId ?? null,
            id: createTabId("files"),
            kind: "files",
          };
          targetId = created.id;
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: insertOrReplaceLauncher(room, created, true),
            },
          };
        });
        return targetId;
      },

      openTerminalTab: (roomKey, options) => {
        let targetId = "";
        if (!isTerminalDesktopRuntime()) {
          return targetId;
        }
        set((state) => {
          const room = getRoomState(state.byRoom, roomKey);
          const created: WorkbenchTab = {
            agentId: options?.agentId ?? null,
            id: createTabId("terminal"),
            kind: "terminal",
            terminalId: null,
            title: options?.title?.trim() || nextTerminalLabel(room.tabs),
          };
          targetId = created.id;
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: insertOrReplaceLauncher(
                room,
                created,
                options?.replaceLauncher !== false,
              ),
            },
          };
        });
        return targetId;
      },

      openBrowserTab: (roomKey, options) => {
        let targetId = "";
        set((state) => {
          const room = getRoomState(state.byRoom, roomKey);
          const url = options?.url?.trim() ?? "";
          const created: WorkbenchTab = {
            id: createTabId("browser"),
            kind: "browser",
            title: options?.title?.trim() || url || "",
            url,
          };
          targetId = created.id;
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: insertOrReplaceLauncher(
                room,
                created,
                options?.replaceLauncher !== false,
              ),
            },
          };
        });
        return targetId;
      },

      ensureAgentBrowserTab: (roomKey, agentId, options) => {
        const tabId = agentBrowserTabId(roomKey, agentId);
        set((state) => {
          const room = getRoomState(state.byRoom, roomKey);
          const url = options?.url?.trim();
          const existing = room.tabs.find((tab) => tab.id === tabId);
          if (existing?.kind === "browser") {
            const nextTab = url && url !== existing.url ? { ...existing, title: url, url } : existing;
            if (nextTab === existing && !options?.activate) return state;
            return {
              byRoom: {
                ...state.byRoom,
                [roomKey]: {
                  ...room,
                  ...(options?.activate ? { activeTabId: tabId, isOpen: true } : {}),
                  tabs: room.tabs.map((tab) => (tab.id === tabId ? nextTab : tab)),
                },
              },
            };
          }
          const created: WorkbenchTab = { agentId, id: tabId, kind: "browser", title: url ?? "", url: url ?? "" };
          if (!options?.activate) {
            return {
              byRoom: { ...state.byRoom, [roomKey]: { ...room, tabs: [...room.tabs, created] } },
            };
          }
          return {
            byRoom: { ...state.byRoom, [roomKey]: insertOrReplaceLauncher(room, created, true) },
          };
        });
        return tabId;
      },

      openSingletonTab: (roomKey, kind) => {
        let targetId = "";
        set((state) => {
          const room = getRoomState(state.byRoom, roomKey);
          const existing = room.tabs.find((tab) => tab.kind === kind);
          if (existing) {
            targetId = existing.id;
            return {
              byRoom: {
                ...state.byRoom,
                [roomKey]: {
                  ...room,
                  activeTabId: existing.id,
                  isOpen: true,
                },
              },
            };
          }
          const created: WorkbenchTab = { id: createTabId(kind), kind };
          targetId = created.id;
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: insertOrReplaceLauncher(room, created, true),
            },
          };
        });
        return targetId;
      },

      openTasksTab: (roomKey, threadId) => {
        let targetId = "";
        set((state) => {
          const room = getRoomState(state.byRoom, roomKey);
          const existing = room.tabs.find((tab) => tab.kind === "tasks");
          if (existing?.kind === "tasks") {
            targetId = existing.id;
            const nextThreadId = threadId !== undefined ? threadId : existing.threadId;
            return {
              byRoom: {
                ...state.byRoom,
                [roomKey]: {
                  ...room,
                  activeTabId: existing.id,
                  isOpen: true,
                  tabs: nextThreadId === existing.threadId
                    ? room.tabs
                    : room.tabs.map((tab) => (tab.id === existing.id ? { ...existing, threadId: nextThreadId } : tab)),
                },
              },
            };
          }
          const created: WorkbenchTab = { id: createTabId("tasks"), kind: "tasks", threadId: threadId ?? null };
          targetId = created.id;
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: insertOrReplaceLauncher(room, created, true),
            },
          };
        });
        return targetId;
      },

      closeTab: (roomKey, tabId) => {
        if (!roomKey) return;
        set((state) => {
          const room = getRoomState(state.byRoom, roomKey);
          const index = room.tabs.findIndex((tab) => tab.id === tabId);
          if (index < 0) return state;
          const nextTabs = room.tabs.filter((tab) => tab.id !== tabId);
          if (nextTabs.length === 0) {
            return {
              byRoom: {
                ...state.byRoom,
                [roomKey]: {
                  ...room,
                  activeTabId: null,
                  isExpanded: false,
                  isOpen: false,
                  tabs: [],
                },
              },
            };
          }
          const nextActiveId = room.activeTabId === tabId
            ? (nextTabs[Math.min(index, nextTabs.length - 1)]?.id ?? null)
            : room.activeTabId;
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: {
                ...room,
                activeTabId: nextActiveId,
                tabs: nextTabs,
              },
            },
          };
        });
      },

      updateFilesTab: (roomKey, patch) => {
        if (!roomKey) return;
        set((state) => {
          const room = state.byRoom[roomKey];
          if (!room) return state;
          let changed = false;
          const nextTabs = room.tabs.map((tab) => {
            if (tab.kind !== "files") return tab;
            const nextPath = patch.activePath !== undefined ? patch.activePath : tab.activePath;
            const nextAgentId = patch.agentId !== undefined ? patch.agentId : tab.agentId;
            if (nextPath === tab.activePath && nextAgentId === tab.agentId) return tab;
            changed = true;
            return { ...tab, activePath: nextPath, agentId: nextAgentId };
          });
          if (!changed) return state;
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: { ...room, tabs: nextTabs },
            },
          };
        });
      },

      updateTerminalTab: (roomKey, tabId, patch) => {
        if (!roomKey) return;
        set((state) => {
          const room = state.byRoom[roomKey];
          if (!room) return state;
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: {
                ...room,
                tabs: room.tabs.map((tab) => (
                  tab.id === tabId && tab.kind === "terminal"
                    ? {
                      ...tab,
                      agentId: patch.agentId !== undefined ? patch.agentId : tab.agentId,
                      terminalId: patch.terminalId !== undefined ? patch.terminalId : tab.terminalId,
                      title: patch.title !== undefined ? patch.title : tab.title,
                    }
                    : tab
                )),
              },
            },
          };
        });
      },

      updateBrowserTab: (roomKey, tabId, patch) => {
        if (!roomKey) return;
        set((state) => {
          const room = state.byRoom[roomKey];
          if (!room) return state;
          return {
            byRoom: {
              ...state.byRoom,
              [roomKey]: {
                ...room,
                tabs: room.tabs.map((tab) => (
                  tab.id === tabId && tab.kind === "browser"
                    ? {
                      ...tab,
                      title: patch.title !== undefined ? patch.title : tab.title,
                      url: patch.url !== undefined ? patch.url : tab.url,
                    }
                    : tab
                )),
              },
            },
          };
        });
      },
    }),
    {
      name: "nexus-workbench",
      version: 1,
      // 网页端不恢复以前保存的终端标签：终端只属于桌面 App。
      merge: (persisted, current) => {
        const restored = { ...current, ...(persisted as Partial<WorkbenchStoreState> | undefined) };
        return isTerminalDesktopRuntime()
          ? restored
          : { ...restored, byRoom: dropTerminalTabs(restored.byRoom) };
      },
      partialize: (state) => {
        const persistedRooms: Record<string, RoomWorkbenchState> = {};
        for (const [roomKey, room] of Object.entries(state.byRoom)) {
          const tabs = stripTransientTabFields(room.tabs);
          if (tabs.length === 0) continue;
          const activeTabId = tabs.some((tab) => tab.id === room.activeTabId)
            ? room.activeTabId
            : (tabs[0]?.id ?? null);
          persistedRooms[roomKey] = {
            activeTabId,
            isExpanded: room.isExpanded,
            isOpen: room.isOpen,
            tabs,
          };
        }
        return {
          byRoom: persistedRooms,
          widthPercent: state.widthPercent,
        };
      },
    },
  ),
);

/** Auth owner 变化或登出时清空工作台标签态并清除持久化，防止跨账号泄露路径与 URL。 */
export function resetWorkbenchOwnerScope(): void {
  destroyAllDesktopBrowserPanes();
  useWorkbenchStore.setState({ byRoom: {} });
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem("nexus-workbench");
    } catch {
      // 忽略受限存储环境
    }
  }
}
