// INPUT: 工作台标签栏、Omnibox 文件/网址解析与多标签保活容器。
// OUTPUT: Omnibox URL 识别、文件筛选、标签切换保活与关闭行为回归；终端入口只在桌面 App 出现。
// POS: 右侧工作台 UI 行为测试；重型业务子面板使用边界替身避免网络请求。

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState, type ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";
import { MESSAGES } from "@/shared/i18n/messages.test-support";
import { resetWorkbenchOwnerScope, useWorkbenchStore } from "@/store/workbench";
import { resetWorkspaceFilesOwnerScope, useWorkspaceFilesStore } from "@/store/workspace-files";
import { parseWorkbenchOmniboxUrl } from "./workbench-omnibox-url";
import { RoomWorkbenchPanel } from "./room-workbench-panel";

const workspaceUnmount = vi.fn();
vi.mock("../../workspace/room-workspace-view", () => ({
  RoomWorkspaceView: ({ activeWorkspacePath }: { activeWorkspacePath: string | null }) => {
    const [note, setNote] = useState("");
    useEffect(() => () => { workspaceUnmount(); }, []);
    return (
      <div>
        <output aria-label="Active workspace path">{activeWorkspacePath ?? "none"}</output>
        <input aria-label="Files note" value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
    );
  },
}));
vi.mock("@/features/conversation/shared/terminal/workbench-terminal-view", () => ({
  WorkbenchTerminalView: ({ agentId }: { agentId: string }) => (
    <div role="region" aria-label="Terminal view">Terminal ready: {agentId}</div>
  ),
}));
vi.mock("@/features/conversation/shared/browser/workbench-browser-view", () => ({
  WorkbenchBrowserView: ({ initialUrl, paneId }: { initialUrl: string; paneId: string }) => (
    <div role="region" aria-label="Browser view">Browser ready ({paneId}): {initialUrl || "empty"}</div>
  ),
}));

const agent = {
  agent_id: "agent-1",
  name: "Nexus",
  workspace_path: "/workspace",
  created_at: 1,
  options: {},
  status: "idle" as const,
};

function WorkbenchHarness() {
  const roomKey = "room-1";
  const workbench = useWorkbenchStore((state) => state.byRoom[roomKey]);
  const closeTab = useWorkbenchStore((state) => state.closeTab);
  const openBrowserTab = useWorkbenchStore((state) => state.openBrowserTab);
  const openFilesTab = useWorkbenchStore((state) => state.openFilesTab);
  const openSingletonTab = useWorkbenchStore((state) => state.openSingletonTab);
  const openTerminalTab = useWorkbenchStore((state) => state.openTerminalTab);
  const setActiveTab = useWorkbenchStore((state) => state.setActiveTab);
  const toggleExpand = useWorkbenchStore((state) => state.toggleExpand);
  const updateBrowserTab = useWorkbenchStore((state) => state.updateBrowserTab);

  if (!workbench) return null;

  const props: ComponentProps<typeof RoomWorkbenchPanel> = {
    activeWorkspacePath: null,
    composerDraftScopeKey: "scope",
    currentAgent: agent,
    executionResource: {
      dismiss: vi.fn(),
      error: null,
      execution: null,
      isLoading: false,
      isStale: false,
      lastSuccessfulAt: null,
      refresh: vi.fn(),
      sessionKey: null,
    },
    executionTaskRuns: [],
    hasSubagentTasks: false,
    hasTasks: false,
    hasWorkGraph: false,
    isDm: true,
    onClosePanel: vi.fn(),
    onCloseTab: (tabId) => closeTab(roomKey, tabId),
    onOpenBrowser: (url) => openBrowserTab(roomKey, { url }),
    onOpenDeliverables: vi.fn(),
    onOpenFiles: (path) => openFilesTab(roomKey, { path: path ?? null, agentId: agent.agent_id }),
    onOpenSubagents: () => openSingletonTab(roomKey, "subagents"),
    onOpenTasks: vi.fn(),
    onOpenTerminal: () => openTerminalTab(roomKey, { agentId: agent.agent_id }),
    onOpenWorkGraph: () => openSingletonTab(roomKey, "workgraph"),
    onOpenWorkspaceFile: (path) => openFilesTab(roomKey, { path, agentId: agent.agent_id }),
    onSelectTab: (tabId) => setActiveTab(roomKey, tabId),
    onSidePanelWidthChange: vi.fn(),
    onToggleExpand: () => toggleExpand(roomKey),
    onUpdateBrowserTab: (tabId, patch) => updateBrowserTab(roomKey, tabId, patch),
    roomMembers: [agent],
    sidePanelWidthPercent: 56,
    subagentRequest: { hostAgentId: null, key: 0, toolUseId: null },
    subagentTaskSource: null,
    workbench,
  };

  return (
    <I18N_CONTEXT.Provider value={{
      locale: "en",
      setLocale: vi.fn(),
      t: (key, params) => Object.entries(params ?? {}).reduce(
        (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
        MESSAGES.en[key],
      ),
    }}>
      <RoomWorkbenchPanel {...props} />
    </I18N_CONTEXT.Provider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.__NEXUS_DESKTOP_RUNTIME__ = { app_mode: "desktop" };
  resetWorkbenchOwnerScope();
  resetWorkspaceFilesOwnerScope();
});

afterEach(() => {
  delete window.__NEXUS_DESKTOP_RUNTIME__;
  resetWorkbenchOwnerScope();
  resetWorkspaceFilesOwnerScope();
});

it("parses localhost and web URLs while ignoring source file names", () => {
  expect(parseWorkbenchOmniboxUrl("localhost:3000")).toBe("http://localhost:3000");
  expect(parseWorkbenchOmniboxUrl("127.0.0.1:8010/app")).toBe("http://127.0.0.1:8010/app");
  expect(parseWorkbenchOmniboxUrl("https://github.com/nexus-research-lab")).toBe("https://github.com/nexus-research-lab");
  expect(parseWorkbenchOmniboxUrl("docs.github.com/en")).toBe("https://docs.github.com/en");
  expect(parseWorkbenchOmniboxUrl("App.tsx")).toBeNull();
  expect(parseWorkbenchOmniboxUrl("package.json")).toBeNull();
  expect(parseWorkbenchOmniboxUrl("README.md")).toBeNull();
});

it("searches workspace files via omnibox and preserves mounted tab state when switching tabs", async () => {
  const user = userEvent.setup();
  useWorkspaceFilesStore.getState().set_files("agent-1", [
    { path: "src/app.tsx", name: "app.tsx", is_dir: false, depth: 2, modified_at: "2026-11-30T00:00:00Z" },
    { path: "AGENTS.md", name: "AGENTS.md", is_dir: false, depth: 1, modified_at: "2026-11-30T00:00:00Z" },
  ]);
  useWorkbenchStore.getState().openPanel("room-1");

  render(<WorkbenchHarness />);

  const omnibox = screen.getByRole("searchbox", { name: MESSAGES.en["workbench.omnibox_label"] });
  await user.type(omnibox, "AGENTS");
  await user.click(screen.getByRole("button", { name: /AGENTS\.md/ }));

  const note = await screen.findByRole("textbox", { name: "Files note" });
  expect(screen.getByLabelText("Active workspace path").textContent).toBe("AGENTS.md");
  await user.type(note, "keep me");

  // 「+」菜单直接打开 Terminal，切回 Files 时内部状态保持不卸载。
  await user.click(screen.getByRole("button", { name: MESSAGES.en["workbench.new_tab"] }));
  await user.click(await screen.findByRole("menuitem", { name: /Terminal/ }));
  expect(await screen.findByText("Terminal ready: agent-1")).toBeTruthy();
  expect(workspaceUnmount).not.toHaveBeenCalled();

  await user.click(screen.getByRole("tab", { name: "AGENTS.md" }));
  expect((screen.getByRole("textbox", { name: "Files note" }) as HTMLInputElement).value).toBe("keep me");
});

it("offers no terminal on the web: the + menu, the launcher list and Mod+J all leave it out", async () => {
  delete window.__NEXUS_DESKTOP_RUNTIME__;
  const user = userEvent.setup();
  useWorkbenchStore.getState().openPanel("room-1");

  render(<WorkbenchHarness />);

  expect(screen.queryByRole("button", { name: /Terminal/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: MESSAGES.en["workbench.new_tab"] }));
  expect(await screen.findByRole("menuitem", { name: /Browser/ })).toBeTruthy();
  expect(screen.queryByRole("menuitem", { name: /Terminal/ })).toBeNull();
  await user.keyboard("{Escape}");

  fireEvent.keyDown(window, { key: "j", metaKey: true });
  expect(useWorkbenchStore.getState().byRoom["room-1"]?.tabs.some((tab) => tab.kind === "terminal")).toBe(false);
  expect(screen.queryByText(/Terminal ready/)).toBeNull();
});

it("never mounts a terminal view on the web, even if a terminal tab reaches the store", () => {
  delete window.__NEXUS_DESKTOP_RUNTIME__;
  // 模拟跨标签页 storage 同步或异常状态绕过 Store 守卫直接写入终端标签。
  useWorkbenchStore.setState({
    byRoom: {
      "room-1": {
        activeTabId: "terminal-1",
        isExpanded: false,
        isOpen: true,
        tabs: [{ agentId: "agent-1", id: "terminal-1", kind: "terminal", terminalId: "term_abc", title: "Terminal" }],
      },
    },
  });

  render(<WorkbenchHarness />);

  expect(screen.queryByText(/Terminal ready/)).toBeNull();
});
