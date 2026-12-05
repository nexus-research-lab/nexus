// INPUT: 全局 socket 的持久消息和轮次事件。
// OUTPUT: 已知会话本地更新，目录失效才查询服务端。
// POS: 通知传输与目录更新边界回归。
import { renderHook, act } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { extractAssistantReplyPreview } from "@/features/conversation/shared/message/message-content-model";
import { parseConversationMessage } from "@/lib/conversation/message-protocol";
import { buildChatNotificationDirectoryIndex } from "./chat-notification-directory";
import { useChatNotificationSocket } from "./use-chat-notification-socket";
const socket = vi.hoisted(() => ({ onMessage: (_value: unknown) => {}, refresh: vi.fn(), agents: vi.fn(), update: vi.fn(() => true), state: "disconnected" }));
vi.mock("@/lib/websocket", () => ({ useAppEventSubscription: vi.fn(), useWebSocket: (options: { onMessage: (value: unknown) => void }) => { socket.onMessage = options.onMessage; return { send: vi.fn(), state: socket.state }; } }));
vi.mock("@/store/agent", () => ({ useAgentStore: { getState: () => ({ load_agents_from_server: socket.agents }) } }));
vi.mock("@/lib/conversation/conversation-events", () => ({ notifyRoomDirectoryUpdated: socket.refresh }));
vi.mock("../home-directory-resource", () => ({ applyHomeDirectoryRoomUpdate: socket.update }));
beforeEach(() => { vi.clearAllMocks(); socket.state = "disconnected"; });
const event = { protocol_version: 1, room_id: "room-1", conversation_id: "conv-1", session_key: "session", timestamp: 1, event_type: "message", delivery_mode: "durable", data: { agent_id: "", message_id: "user-1", round_id: "round-1", role: "user", content: "Hello", timestamp: 1 } };
function setup(roomType: "dm" | "room" = "dm") {
  const completed = vi.fn();
  const directoryIndex = buildChatNotificationDirectoryIndex({ agents: [], rooms: [{ id: "room-1", room_type: roomType }], conversations: [{ conversation_id: "conv-1", room_id: "room-1", room_type: roomType, session_key: "session", title: "Chat", last_activity: "" }] });
  renderHook(() => useChatNotificationSocket({ directoryIndex, roomIdsKey: "", onCompletedMessage: completed }));
  return completed;
}
it("updates durable activity and replies locally without fetching each round", () => {
  const completed = setup();
  act(() => socket.onMessage(event));
  expect(socket.update).toHaveBeenCalledTimes(1);
  act(() => socket.onMessage({ ...event, event_type: "round_status", data: { status: "running" } }));
  act(() => socket.onMessage({ ...event, event_type: "text_delta", delivery_mode: "transient" }));
  expect(socket.update).toHaveBeenCalledTimes(1);
  act(() => socket.onMessage({ ...event, room_seq: 2, data: { ...event.data, agent_id: "agent-1", role: "assistant", is_complete: true, stop_reason: "end_turn", content: [{ type: "text", text: "Done" }] } }));
  expect(socket.update).toHaveBeenLastCalledWith(expect.objectContaining({ preview: "Done" }));
  expect(completed).toHaveBeenCalledTimes(1);
  expect(socket.refresh).not.toHaveBeenCalled();
});
it("excludes private group replies and projects public group messages", () => {
  setup("room");
  act(() => socket.onMessage(event));
  expect(socket.update).not.toHaveBeenCalled();
  act(() => socket.onMessage({ ...event, session_key: "room:room-1" }));
  expect(socket.update).toHaveBeenCalledTimes(1);
  expect(socket.refresh).not.toHaveBeenCalled();
});
it("clears rewritten previews and reconciles unknown conversations", () => {
  setup();
  act(() => socket.onMessage({ ...event, event_type: "session_resync_required", data: { reason: "history_rewrite" } }));
  expect(socket.update).toHaveBeenLastCalledWith({ roomId: "room-1", timestamp: 1, preview: "" });
  expect(socket.refresh).toHaveBeenCalledTimes(1);
  socket.update.mockReturnValueOnce(false);
  act(() => socket.onMessage(event));
  expect(socket.refresh).toHaveBeenCalledTimes(2);
});

it("extracts only the final text suffix and bounds Unicode previews", () => {
  const message = parseConversationMessage({ ...event.data, agent_id: "agent", role: "assistant", content: [{ type: "text", text: "Plan" }, { type: "tool_use", id: "tool", name: "read" }, { type: "text", text: "  Done\n\n now  " }] }, { sessionKey: "session" });
  if (!message || message.role !== "assistant") throw new Error("invalid fixture");
  expect(extractAssistantReplyPreview(message)).toBe("Done now");
  expect(Array.from(extractAssistantReplyPreview({ ...message, content: [{ type: "text", text: "😀".repeat(200) }] }))).toHaveLength(160);
});
it("resolves deleted sessions from directory event data", () => {
  setup();
  act(() => socket.onMessage({ protocol_version: 1, timestamp: 2, event_type: "directory_changed", data: { reason: "session_deleted", session_key: "session" } }));
  expect(socket.update).toHaveBeenLastCalledWith({ roomId: "room-1", timestamp: 2, preview: "" });
  expect(socket.refresh).toHaveBeenCalledTimes(1);
});

const directoryEvent = (data: Record<string, unknown>) => ({ protocol_version: 1, timestamp: 2, event_type: "directory_changed", data });
it("refreshes a cross-process group change by revision and reloads agents only for agent changes", () => {
  setup();
  act(() => socket.onMessage(directoryEvent({ reason: "directory_revision_changed", directory_revision: 7 })));
  expect(socket.refresh).toHaveBeenLastCalledWith(7);
  expect(socket.agents).not.toHaveBeenCalled();
  act(() => socket.onMessage(directoryEvent({ reason: "agent_directory_revision_changed", directory_revision: 8 })));
  expect(socket.refresh).toHaveBeenLastCalledWith(8);
  expect(socket.agents).toHaveBeenCalledOnce();
});
it("lets the first subscription reconcile skip by revision but forces a full reload after reconnect", () => {
  socket.state = "connected";
  const directoryIndex = buildChatNotificationDirectoryIndex({ agents: [], rooms: [], conversations: [] });
  const { rerender } = renderHook(() => useChatNotificationSocket({ directoryIndex, roomIdsKey: "", onCompletedMessage: vi.fn() }));
  act(() => socket.onMessage(directoryEvent({ reason: "app_events_subscribed", directory_revision: 3 })));
  expect(socket.refresh).toHaveBeenLastCalledWith(3);
  expect(socket.agents).not.toHaveBeenCalled();
  socket.state = "disconnected";
  rerender();
  socket.state = "connected";
  rerender();
  // 重连后目录交给服务端核对，本地只补读 Agent 列表。
  expect(socket.agents).toHaveBeenCalledOnce();
  expect(socket.refresh).toHaveBeenCalledOnce();
  act(() => socket.onMessage(directoryEvent({ reason: "app_events_subscribed", directory_revision: 3 })));
  expect(socket.refresh).toHaveBeenLastCalledWith(undefined);
});

it("ignores project coordinator, thread, and internal scoped sessions for chat notifications and directory refresh", () => {
  const completed = setup();
  for (const sessionKey of [
    "agent:nexus:ws:dm:pconv_9cf42ed32a6d722765a26e1d",
    "agent:nexus:ws:dm:tconv_1234567890",
    "agent:nexus:ws:dm:workgraph_editor_abcdef",
    "agent:nexus:internal:dm:distill_1",
  ]) {
    act(() => socket.onMessage({
      protocol_version: 1,
      session_key: sessionKey,
      timestamp: 10,
      event_type: "message",
      delivery_mode: "durable",
      data: {
        agent_id: "nexus",
        message_id: `msg-${sessionKey}`,
        round_id: "round-1",
        role: "assistant",
        is_complete: true,
        stop_reason: "end_turn",
        content: [{ type: "text", text: "Project reply" }],
        timestamp: 10,
      },
    }));
  }
  expect(completed).not.toHaveBeenCalled();
  expect(socket.update).not.toHaveBeenCalled();
  expect(socket.refresh).not.toHaveBeenCalled();
});
