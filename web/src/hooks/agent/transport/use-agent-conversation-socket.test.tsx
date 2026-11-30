// INPUT: 同一 Room 会话内物理 Session key 变化前已推进的 session_seq 游标。
// OUTPUT: 验证新 Session 的 binding 不携带上一 Session 的 last_seen_session_seq。
// POS: 锁定游标重置与 Session binding 的 Effect 顺序。

import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import type { ConversationReliabilityController } from "../reliability/use-conversation-reliability";
import { useAgentConversationSocket } from "./use-agent-conversation-socket";

const acquireSessionBinding = vi.fn(() => () => undefined);

vi.mock("@/lib/websocket", () => ({
  useWebSocket: () => ({
    acquireRequestTransportLease: vi.fn(),
    acquireSessionBinding,
    channelKey: "channel",
    reconnect: vi.fn(),
    send: vi.fn(),
    state: "connected",
  }),
}));

it("binds a new session key without the previous session cursor", () => {
  const sessionSeqCursorRef = { current: 0 };
  const reliability = { observeTransport: vi.fn() } as unknown as ConversationReliabilityController;
  const { rerender } = renderHook(
    ({ sessionKey }: { sessionKey: string }) => useAgentConversationSocket({
      agentId: null,
      conversationId: "conversation-1",
      onMessage: vi.fn(),
      onReconnected: () => Promise.resolve(),
      reliability,
      roomId: "room-1",
      roomSeqCursorRef: { current: 0 },
      sessionKey,
      sessionSeqCursorRef,
      wsReconnectRef: { current: vi.fn() },
      wsSendRef: { current: vi.fn() },
      wsStateRef: { current: "disconnected" },
      wsUrl: "ws://localhost/ws",
    }),
    { initialProps: { sessionKey: "session-a" } },
  );

  sessionSeqCursorRef.current = 42;
  rerender({ sessionKey: "session-b" });

  expect(acquireSessionBinding).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.not.objectContaining({ last_seen_session_seq: 42 }),
  );
  expect(acquireSessionBinding).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ session_key: "session-b" }),
  );
});
