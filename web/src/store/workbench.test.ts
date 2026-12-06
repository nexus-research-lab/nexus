// INPUT: 工作台多标签、折叠保活、展开宽度与 owner 重置命令。
// OUTPUT: 多标签不变量、launcher 原位替换、最后标签关闭面板、跨 owner 隔离与「终端只在桌面 App」回归。
// POS: store/workbench.ts 行为单元测试。

import { afterEach, beforeEach, expect, it } from "vitest";

import {
  EMPTY_ROOM_WORKBENCH_STATE,
  resetWorkbenchOwnerScope,
  useWorkbenchStore,
} from "./workbench";

beforeEach(() => {
  window.__NEXUS_DESKTOP_RUNTIME__ = { app_mode: "desktop" };
  resetWorkbenchOwnerScope();
});

afterEach(() => {
  delete window.__NEXUS_DESKTOP_RUNTIME__;
});

it("seeds a launcher tab on first open, replaces launcher in-place, and keeps tabs alive across collapse", () => {
  const store = useWorkbenchStore.getState();
  store.toggleOpen("room-1");
  let room = useWorkbenchStore.getState().byRoom["room-1"]!;
  expect(room.isOpen).toBe(true);
  expect(room.tabs).toHaveLength(1);
  expect(room.tabs[0]?.kind).toBe("launcher");

  // 从 launcher 启动 Files 会原位替换 launcher，不留多余空标签。
  const filesId = store.openFilesTab("room-1", { path: "README.md", agentId: "agent-1" });
  room = useWorkbenchStore.getState().byRoom["room-1"]!;
  expect(room.tabs).toHaveLength(1);
  expect(room.activeTabId).toBe(filesId);
  expect(room.tabs[0]).toMatchObject({ kind: "files", activePath: "README.md", agentId: "agent-1" });

  // 支持同时打开多个 Terminal 和 Browser 标签。
  const term1 = store.openTerminalTab("room-1", { agentId: "agent-1" });
  const term2 = store.openTerminalTab("room-1", { agentId: "agent-1" });
  const browser1 = store.openBrowserTab("room-1", { url: "http://localhost:3000" });
  room = useWorkbenchStore.getState().byRoom["room-1"]!;
  expect(room.tabs).toHaveLength(4);
  expect(room.activeTabId).toBe(browser1);
  expect(room.tabs.find((tab) => tab.id === term1)).toMatchObject({ title: "Terminal" });
  expect(room.tabs.find((tab) => tab.id === term2)).toMatchObject({ title: "Terminal 2" });

  // 收起面板仅关闭可见态，不销毁已有标签。
  store.closePanel("room-1");
  room = useWorkbenchStore.getState().byRoom["room-1"]!;
  expect(room.isOpen).toBe(false);
  expect(room.tabs).toHaveLength(4);
  expect(room.activeTabId).toBe(browser1);

  // 再次打开恢复原激活标签。
  store.toggleOpen("room-1");
  room = useWorkbenchStore.getState().byRoom["room-1"]!;
  expect(room.isOpen).toBe(true);
  expect(room.activeTabId).toBe(browser1);
});

it("closes panel when closing the final tab and clears state on owner reset", () => {
  const store = useWorkbenchStore.getState();
  const filesId = store.openFilesTab("room-2", { path: "index.ts" });
  store.toggleExpand("room-2");
  expect(useWorkbenchStore.getState().byRoom["room-2"]?.isExpanded).toBe(true);

  store.closeTab("room-2", filesId);
  const closed = useWorkbenchStore.getState().byRoom["room-2"]!;
  expect(closed.isOpen).toBe(false);
  expect(closed.isExpanded).toBe(false);
  expect(closed.tabs).toHaveLength(0);

  store.openBrowserTab("room-2", { url: "https://example.com" });
  resetWorkbenchOwnerScope();
  expect(useWorkbenchStore.getState().byRoom["room-2"] ?? EMPTY_ROOM_WORKBENCH_STATE).toBe(EMPTY_ROOM_WORKBENCH_STATE);
});

it("persists the bound terminal id so a reload reattaches the same PTY", () => {
  const store = useWorkbenchStore.getState();
  const terminalTabId = store.openTerminalTab("room-3", { agentId: "agent-1" });
  store.openSingletonTab("room-3", "workgraph");
  store.updateTerminalTab("room-3", terminalTabId, { agentId: "agent-1", terminalId: "term_abc" });

  const persisted = JSON.parse(window.localStorage.getItem("nexus-workbench") ?? "{}") as {
    state?: { byRoom?: Record<string, { tabs: Array<{ kind: string; terminalId?: string | null }> }> };
  };
  const tabs = persisted.state?.byRoom?.["room-3"]?.tabs ?? [];
  expect(tabs.map((tab) => tab.kind)).toEqual(["terminal"]);
  expect(tabs[0]?.terminalId).toBe("term_abc");
});

it("never creates or restores terminal tabs on the web", async () => {
  const store = useWorkbenchStore.getState();
  const filesId = store.openFilesTab("room-4", { path: "README.md", agentId: "agent-1" });
  const terminalTabId = store.openTerminalTab("room-4", { agentId: "agent-1" });
  store.setActiveTab("room-4", terminalTabId);

  delete window.__NEXUS_DESKTOP_RUNTIME__;
  expect(useWorkbenchStore.getState().openTerminalTab("room-4", { agentId: "agent-1" })).toBe("");

  // 网页端刷新后，之前保存的终端标签被丢弃，激活项回到仍存在的标签。
  await useWorkbenchStore.persist.rehydrate();
  const room = useWorkbenchStore.getState().byRoom["room-4"]!;
  expect(room.tabs.map((tab) => tab.kind)).toEqual(["files"]);
  expect(room.activeTabId).toBe(filesId);
});

it("opens scheduled as a singleton tab and activates the existing tab on repeat open", () => {
  const store = useWorkbenchStore.getState();
  const firstId = store.openSingletonTab("project:p1", "scheduled");
  const filesId = store.openFilesTab("project:p1", { path: "README.md" });
  expect(useWorkbenchStore.getState().byRoom["project:p1"]?.activeTabId).toBe(filesId);

  const secondId = store.openSingletonTab("project:p1", "scheduled");
  const room = useWorkbenchStore.getState().byRoom["project:p1"]!;
  expect(secondId).toBe(firstId);
  expect(room.activeTabId).toBe(firstId);
  expect(room.tabs.filter((tab) => tab.kind === "scheduled")).toHaveLength(1);
});
