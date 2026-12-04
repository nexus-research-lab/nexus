// INPUT: 真实桌面布局、Thread 控制/发布/阅读面、工作台 Store 与类型化聊天/顶栏/工作台边界。
// OUTPUT: 聊天挂载连续、工作台收起保活、Thread 互斥、联系人导航及只读失败恢复回归。
// POS: Room Surface 装配集成；边界不启动聊天连接或文件/配置 API。

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { memo, useEffect, useMemo, useState, type ComponentProps } from "react";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

import { resetSharedWebSocketsOwnerScope } from "@/lib/websocket";
import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";
import { MESSAGES } from "@/shared/i18n/messages.test-support";
import { resetWorkbenchOwnerScope } from "@/store/workbench";
import { useGroupThread } from "../../group/thread/group-thread-state";
import { useRoomThreadSource } from "../../group/thread/live/use-room-thread-source";
import { useRoomThreadLiveStore } from "../../group/thread/live/room-thread-live-store";
import type { RoomChatSurface } from "../room-chat-surface";
import type { RoomWorkbenchPanel } from "../workbench/room-workbench-panel";
import type { RoomSurfaceHeader } from "./room-surface-header";
import type { RoomSurfaceLayoutProps } from "./room-surface-layout-types";
import { RoomSurfaceLayout } from "./room-surface-layout";

const boundaries = vi.hoisted(() => ({
  chatMount: vi.fn(), chatUnmount: vi.fn(), workbench: vi.fn(), workbenchUnmount: vi.fn(), controls: vi.fn(),
  collapse: vi.fn(), restore: vi.fn(),
}));
vi.mock("@/shared/lib/react/dom-hooks", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/shared/lib/react/dom-hooks")>(),
  useMediaQuery: () => false,
}));
vi.mock("@/store/sidebar", () => ({ useSidebarStore: (selector: (state: unknown) => unknown) => selector({
  collapse_wide_panel_for_right_panel: boundaries.collapse, expand_wide_panel_after_right_panel: boundaries.restore,
}) }));
vi.mock("./room-surface-header", () => ({ RoomSurfaceHeader: (props: ComponentProps<typeof RoomSurfaceHeader>) => <div>
  <output aria-label="Room title">{props.currentRoomTitle}</output>
  {(["workspace", "subagents"] as const).map((tab) => <button key={tab} onClick={() => props.onChangeSurfaceTab(tab)}>Header {tab}</button>)}
  <button onClick={props.onToggleWorkbench}>Toggle workbench</button>
  <button onClick={props.onCloseAuxiliaryPanel}>Close workbench</button>
</div> }));
vi.mock("../workbench/room-workbench-panel", () => ({ RoomWorkbenchPanel: (props: ComponentProps<typeof RoomWorkbenchPanel>) => {
  boundaries.workbench(props);
  if (!props.workbench.isOpen && props.workbench.tabs.length === 0) return null;
  return <WorkbenchFixture hidden={!props.workbench.isOpen} />;
} }));
function WorkbenchFixture({ hidden }: { hidden: boolean }) {
  const [draft, setDraft] = useState("");
  useEffect(() => () => { boundaries.workbenchUnmount(); }, []);
  return <div hidden={hidden}><input aria-label="Workbench draft" value={draft} onChange={(event) => setDraft(event.target.value)} /></div>;
}
vi.mock("../room-chat-surface", () => ({ RoomChatSurface: (props: ComponentProps<typeof RoomChatSurface>) => <ChatFixture {...props} /> }));
function ChatFixture(props: ComponentProps<typeof RoomChatSurface>) {
  const [draft, setDraft] = useState("");
  useEffect(() => { boundaries.chatMount(); return () => { boundaries.chatUnmount(); }; }, []);
  return <div>
    <input aria-label="Chat draft" value={draft} onChange={(event) => setDraft(event.target.value)} />
    <button onClick={props.onOpenWorkGraph}>Chat graph</button>
    <button onClick={() => props.onOpenAgentContact?.("agent")}>Chat contact</button>
    <button disabled={!props.onOpenSubagentTask} onClick={() => props.onOpenSubagentTask?.(" tool-7 ", " worker ")}>Chat task</button>
    {props.currentRoomType !== "dm" ? <GroupSource conversationId={props.conversationId} name={props.currentAgent.name} /> : null}
  </div>;
}
const emptySource = { agentAvatarMap: {}, messageGroups: new Map(), pendingPermissionGroups: new Map(),
  pendingSlotGroups: new Map(), roomAgentExecutionStateGroups: new Map() };
function GroupSource({ conversationId, name }: { conversationId: string | null; name: string }) {
  const source = useMemo(() => ({ ...emptySource, agentNameMap: { agent: name }, conversationId }), [conversationId, name]);
  useRoomThreadSource(source);
  return <ThreadControls />;
}
const ThreadControls = memo(function ThreadControls() {
  const controls = useGroupThread();
  boundaries.controls(controls);
  return <>
    <button onClick={() => controls.openThread("root", "agent", "agent-round")}>Open exact Thread</button>
    <output aria-label="Thread selection">{controls.activeThread ? JSON.stringify(controls.activeThread) : "closed"}</output>
  </>;
});

function baseProps(): RoomSurfaceLayoutProps {
  const agent = { agent_id: "agent", name: "Nova", workspace_path: "/workspace", created_at: 1, options: {}, status: "idle" as const };
  return {
    currentAgent: agent, currentRoomType: "group", roomId: "room-a", roomMembers: [agent], availableRoomAgents: [agent],
    currentRoomTitle: "Research", runtimeKind: "nxs", roomSkillNames: [], roomHostAgentId: "agent",
    roomHostAutoReplyEnabled: true, roomPrivateMessagesEnabled: true, currentAgentSessionIdentity: null,
    conversationId: "conversation-a", currentRoomConversations: [], activeWorkspacePath: null,
    executionResource: { dismiss: vi.fn(), error: null, execution: null, isLoading: false, isStale: false,
      lastSuccessfulAt: null, refresh: vi.fn(), sessionKey: null }, executionTaskRuns: [],
    externalSessionsReliability: { failure: null, isLoading: false, isStale: false, refresh: vi.fn() },
    sidePanelWidthPercent: 42,
    onExecutionTaskRunsChange: vi.fn(), onCreateConversation: vi.fn(async () => null),
    onReplaceFinalConversation: vi.fn(async () => undefined), onSelectConversation: vi.fn(), onCloseConversation: vi.fn(async () => undefined),
    onDeleteConversation: vi.fn(async () => null),
    onManageRoom: vi.fn(async () => undefined), onOpenAgentContact: vi.fn(), onOpenMemberManager: vi.fn(async () => undefined),
    onUpdateConversationTitle: vi.fn(async () => undefined), onOpenWorkspaceFile: vi.fn(),
    onSidePanelWidthChange: vi.fn(), onConversationSnapshotChange: vi.fn(),
  };
}
function view(props: RoomSurfaceLayoutProps) {
  return <I18N_CONTEXT.Provider value={{ locale: "en", setLocale: vi.fn(), t: (key, params) => Object.entries(params ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), MESSAGES.en[key],
  ) }}><RoomSurfaceLayout {...props} /></I18N_CONTEXT.Provider>;
}
beforeEach(() => { vi.clearAllMocks(); resetWorkbenchOwnerScope(); useRoomThreadLiveStore.getState().clearSource(); });
// 卸载后共享 WebSocket 会留下 300ms 延迟释放 timer；环境拆除先于它触发时会抛 window is not defined。
afterAll(() => { resetSharedWebSocketsOwnerScope(); });
afterEach(() => { act(() => { resetWorkbenchOwnerScope(); useRoomThreadLiveStore.getState().clearSource(); }); vi.restoreAllMocks(); });

it("keeps chat and workbench tabs mounted across collapse/reopen and delegates contact navigation", async () => {
  const user = userEvent.setup();
  const props = baseProps();
  const rendered = render(view(props));
  const chat = screen.getByRole("textbox", { name: "Chat draft" });
  const source = useRoomThreadLiveStore.getState().source;
  await user.type(chat, "Unsent message");
  await user.click(screen.getByRole("button", { name: "Header workspace" }));
  const draft = screen.getByRole("textbox", { name: "Workbench draft" });
  await user.type(draft, "Unsaved edit");
  await user.click(screen.getByRole("button", { name: "Chat contact" }));
  expect(props.onOpenAgentContact).toHaveBeenCalledExactlyOnceWith("agent");
  await user.click(screen.getByRole("button", { name: "Close workbench" }));
  // 收起保活：面板视觉隐藏但内部实例不卸载。
  expect(boundaries.workbenchUnmount).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Toggle workbench" }));
  expect(screen.getByRole("textbox", { name: "Workbench draft" })).toBe(draft);
  expect((draft as HTMLInputElement).value).toBe("Unsaved edit");
  expect(screen.getByLabelText("Chat draft")).toBe(chat);
  expect((chat as HTMLInputElement).value).toBe("Unsent message");
  expect(useRoomThreadLiveStore.getState().source).toBe(source);
  expect(boundaries.chatMount).toHaveBeenCalledOnce();
  expect(boundaries.chatUnmount).not.toHaveBeenCalled();
  rendered.unmount();
  expect(boundaries.chatUnmount).toHaveBeenCalledOnce();
  expect(useRoomThreadLiveStore.getState().source).toBeNull();
});

it("keeps exact Thread selection, closes it when workbench opens and clears it on Session changes", async () => {
  const user = userEvent.setup();
  const props = baseProps();
  const rendered = render(view(props));
  const chat = screen.getByRole("textbox", { name: "Chat draft" });
  await user.click(screen.getByRole("button", { name: "Open exact Thread" }));
  expect(screen.getByLabelText("Thread selection").textContent).toBe(JSON.stringify({ roundId: "root", agentId: "agent", agentRoundId: "agent-round" }));
  expect(screen.getByRole("separator", { name: MESSAGES.en["room.resize_thread_panel"] })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Chat graph" }));
  expect(screen.getByLabelText("Thread selection").textContent).toBe("closed");
  expect(screen.queryByRole("separator")).toBeNull();
  expect(boundaries.workbench).toHaveBeenLastCalledWith(expect.objectContaining({
    workbench: expect.objectContaining({ isOpen: true }),
  }));
  await user.click(screen.getByRole("button", { name: "Open exact Thread" }));
  expect(screen.getByRole("separator")).toBeTruthy();
  rendered.rerender(view({ ...props, currentAgent: { ...props.currentAgent, name: "Nova updated" } }));
  expect(screen.getByText("Nova updated")).toBeTruthy();
  expect(screen.getByLabelText("Thread selection").textContent).toContain('"agentRoundId":"agent-round"');
  rendered.rerender(view({ ...props, conversationId: "conversation-b" }));
  expect(screen.getByLabelText("Thread selection").textContent).toBe("closed");
  rendered.rerender(view(props));
  expect(screen.queryByRole("separator")).toBeNull();
  expect(screen.getByLabelText("Chat draft")).toBe(chat);
});

it.each([
  { access: null, isStale: false, impact: "conversation.external_sessions_unavailable_impact" },
  { access: null, isStale: true, impact: "conversation.external_sessions_stale_impact" },
  { access: "forbidden" as const, isStale: true, impact: "conversation.external_sessions_access_impact" },
] as const)("retains DM content for $impact and reloads only on request", async ({ access, isStale, impact }) => {
  const user = userEvent.setup();
  const props = { ...baseProps(), currentRoomType: "dm" };
  const rendered = render(view(props));
  const chat = screen.getByRole("textbox", { name: "Chat draft" });
  await user.type(chat, "Keep this message");
  const reliability = { ...props.externalSessionsReliability, failure: { access, message: "private-diagnostic-id" }, isStale };
  rendered.rerender(view({ ...props, externalSessionsReliability: reliability }));
  expect(screen.getByText(MESSAGES.en[impact])).toBeTruthy();
  expect(document.body.textContent).not.toContain("private-diagnostic-id");
  expect(reliability.refresh).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: MESSAGES.en["state.reload_check"] }));
  expect(reliability.refresh).toHaveBeenCalledOnce();
  rendered.rerender(view({ ...props, externalSessionsReliability: { ...reliability, isLoading: true } }));
  expect(screen.getByRole("button", { name: MESSAGES.en["state.reload_check"] }).hasAttribute("disabled")).toBe(true);
  rendered.rerender(view(props));
  expect(screen.queryByText(MESSAGES.en[impact])).toBeNull();
  expect(screen.getByLabelText("Chat draft")).toBe(chat);
  expect((chat as HTMLInputElement).value).toBe("Keep this message");
  expect(boundaries.chatMount).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Open exact Thread" })).toBeNull();
});

it.each(["dm", "group"])("opens %s tasks with the exact current source and closes on missing source", async (kind) => {
  const user = userEvent.setup();
  const props = { ...baseProps(), currentRoomType: kind };
  const ready: RoomSurfaceLayoutProps = { ...props,
    currentAgentSessionIdentity: kind === "dm" ? { session_key: " session-a ", chat_type: "dm" } : null };
  const rendered = render(view(ready));
  await user.click(screen.getByRole("button", { name: "Chat task" }));
  expect(boundaries.workbench).toHaveBeenLastCalledWith(expect.objectContaining({
    subagentRequest: { hostAgentId: "worker", key: 1, toolUseId: "tool-7" },
    subagentTaskSource: kind === "dm" ? { kind: "session", session_key: "session-a" }
      : { kind: "room", room_id: "room-a", conversation_id: "conversation-a" },
    workbench: expect.objectContaining({
      isOpen: true,
      tabs: expect.arrayContaining([expect.objectContaining({ kind: "subagents" })]),
    }),
  }));
  rendered.rerender(view({ ...props, conversationId: null, currentAgentSessionIdentity: null }));
  expect(screen.queryByLabelText("Workbench draft")).toBeNull();
  expect(screen.getByRole("button", { name: "Chat task" }).hasAttribute("disabled")).toBe(true);
});
