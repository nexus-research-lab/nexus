// INPUT: 切换 Session 时同一批次内先提交的后台缓存消息与浏览器易失快照。
// OUTPUT: 验证对账与 runtime 恢复读取的是合并后的消息，而非被延迟的 updater 结果。
// POS: 锁定易失快照恢复不依赖 setState updater 的同步执行时机。

import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";

import type { Message } from "@/types/conversation/message/entity";
import type { RoomPendingAgentSlotState } from "@/types/agent/agent-conversation";

import type { ConversationReliabilityController } from "../../reliability/use-conversation-reliability";
import type { AgentConversationRuntimeSnapshot } from "../../runtime/model/conversation-runtime-state";
import { useAgentSessionSnapshots } from "./use-agent-session-snapshots";

function message(id: string, timestamp: number): Message {
  return {
    content: "text",
    delivery_mode: "durable",
    message_id: id,
    role: "assistant",
    round_id: `round-${id}`,
    session_key: "session-a",
    timestamp,
  } as unknown as Message;
}

const snapshotMessage = message("snapshot", 2);

vi.mock("../../runtime/snapshot/conversation-volatile-storage", () => ({
  readVolatileConversationSnapshot: () => ({
    messages: [snapshotMessage],
    pending_agent_slots: [],
    updated_at: 1,
  }),
  removeVolatileConversationSnapshot: vi.fn(),
  writeVolatileConversationSnapshot: vi.fn(),
}));

it("reconciles the merged base and snapshot messages in the same batch", () => {
  const reconcileSession = vi.fn();
  const reconcileRuntimeStateFromSnapshot = vi.fn();
  const reliability = { reconcileSession } as unknown as ConversationReliabilityController;
  const cachedMessage = message("cached", 1);

  const { result } = renderHook(() => {
    const [messages, setMessages] = useState<Message[]>([]);
    const [pendingAgentSlots, setPendingAgentSlots] = useState<RoomPendingAgentSlotState[]>([]);
    const snapshots = useAgentSessionSnapshots({
      chatType: "dm",
      messages,
      pendingAgentSlots,
      reconcileRuntimeStateFromSnapshot,
      reliability,
      runtimeSnapshot: {} as AgentConversationRuntimeSnapshot,
      sessionKey: null,
      setMessages,
      setPendingAgentSlots,
    });
    return { messages, setMessages, snapshots };
  });

  act(() => {
    // 与 prepareSessionLoad 相同：同一批次先提交缓存，再恢复易失快照。
    result.current.setMessages([cachedMessage]);
    result.current.snapshots.restoreVolatileSessionSnapshot("session-a", [cachedMessage]);
  });

  const expectedIds = ["cached", "snapshot"];
  expect(reconcileSession.mock.calls[0]?.[1].map((item: Message) => item.message_id)).toEqual(expectedIds);
  expect(reconcileRuntimeStateFromSnapshot.mock.calls[0]?.[0].map((item: Message) => item.message_id)).toEqual(expectedIds);
  expect(result.current.messages.map((item) => item.message_id)).toEqual(expectedIds);
});
