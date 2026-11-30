// INPUT: useAppEventRefresh 与受控的共享 WebSocket 连接状态和入站消息。
// OUTPUT: 默认订阅应用事件、`null` 只监听不订阅，相关事件合并为一次读取。
// POS: 事件驱动刷新协调器的订阅与合并回归；不连接真实服务。
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppEventRefresh } from "./use-app-event-refresh";

const socket = vi.hoisted(() => ({
  onMessage: null as ((message: unknown) => void) | null,
  send: vi.fn(),
}));

vi.mock("./use-socket", () => ({
  useWebSocket: (options: { onMessage: (message: unknown) => void }) => {
    socket.onMessage = options.onMessage;
    return { send: socket.send, state: "connected" };
  },
}));

const changeEvent = {
  agent_id: "agent-dev",
  data: {},
  delivery_mode: "ephemeral",
  event_type: "subagent_task_changed",
  protocol_version: 2,
  session_key: "session-1",
  timestamp: 1,
};

beforeEach(() => {
  vi.useFakeTimers();
  socket.send.mockClear();
  socket.onMessage = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useAppEventRefresh", () => {
  it("subscribes to app events by default and unsubscribes on unmount", () => {
    const view = renderHook(() => useAppEventRefresh({
      onEvent: () => true,
      refresh: async () => undefined,
    }));
    expect(socket.send).toHaveBeenCalledWith({ type: "subscribe_app_events" });
    view.unmount();
    expect(socket.send).toHaveBeenCalledWith({ type: "unsubscribe_app_events" });
  });

  it("only listens when subscription is null and coalesces matching events", async () => {
    const refresh = vi.fn(async () => undefined);
    renderHook(() => useAppEventRefresh({
      onEvent: (event) => event.event_type === "subagent_task_changed",
      refresh,
      subscription: null,
    }));
    expect(socket.send).not.toHaveBeenCalled();

    act(() => {
      socket.onMessage?.(changeEvent);
      socket.onMessage?.(changeEvent);
      socket.onMessage?.({ ...changeEvent, event_type: "other" });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
