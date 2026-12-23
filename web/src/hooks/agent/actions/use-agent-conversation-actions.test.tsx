import { useState } from "react";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import type { AssistantMessage, Message } from "@/types/conversation/message/entity";
import type { SessionStatusData } from "@/types/generated/protocol";
import type { WebSocketMessage } from "@/types/system/websocket";

import { useConversationReliability } from "../reliability/use-conversation-reliability";
import { useAgentConversationRuntime } from "../runtime/use-agent-conversation-runtime";
import { useAgentConversationActions } from "./use-agent-conversation-actions";
import { usePendingRequestAcks } from "./use-pending-request-acks";

const SESSION = "room:group:conversation-1";
const PROCESS: AssistantMessage = {
  agent_id: "agent-1",
  agent_round_id: "agent-round-1",
  content: [{ type: "tool_use", id: "command", name: "Bash", input: { command: "sleep 20" } }],
  message_id: "process",
  role: "assistant",
  round_id: "root-round",
  session_key: SESSION,
  stream_status: "streaming",
  timestamp: 1,
};
const NEXT_PROCESS: AssistantMessage = {
  ...PROCESS,
  agent_id: "agent-2",
  agent_round_id: "agent-round-2",
  message_id: "next-process",
};

function renderRoomActions() {
  const refreshRoomSnapshot = vi.fn();
  const send = vi.fn((_command: WebSocketMessage) => ({ disposition: "sent" as const }));
  const hook = renderHook(() => {
    const [messages, setMessages] = useState<Message[]>([PROCESS, NEXT_PROCESS]);
    const ack = usePendingRequestAcks();
    const reliability = useConversationReliability();
    const runtime = useAgentConversationRuntime({
      agentId: PROCESS.agent_id,
      chatType: "group",
      resolvePendingRequestAck: ack.resolve_pending_request_ack,
      setMessages,
      settleAgentWorkspaceWrites: vi.fn(),
    });
    const options = {
      ...runtime,
      acquireRequestTransportLease: () => () => {},
      actionContext: {
        acknowledgePermissionRequest: runtime.acknowledgePermissionRequest,
        activeSessionKeyRef: { current: SESSION },
        identity: {
          agent_id: PROCESS.agent_id,
          chat_type: "group" as const,
          conversation_id: "conversation-1",
          room_id: "room-1",
          session_key: SESSION,
        },
        messages,
        pendingPermissions: runtime.pendingPermissions,
        reliability: reliability.controller,
        sessionKey: SESSION,
        setMessages,
        setPendingPermissions: runtime.setPendingPermissions,
        wsSend: send,
        wsState: "connected" as const,
      },
      discardPendingRequestAck: ack.discard_pending_request_ack,
      handleRequestAckTimeout: vi.fn(),
      refreshRoomSnapshot,
      rejectPendingRequestAck: ack.reject_pending_request_ack,
      resolvePendingRequestAck: ack.resolve_pending_request_ack,
      settleChatAckWaitFailure: vi.fn(),
      settleRequestAckWaitFailure: vi.fn(),
      trackPendingRequestAck: ack.track_pending_request_ack,
      waitForRequestAck: ack.wait_for_request_ack,
    };
    return { actions: useAgentConversationActions(options), messages, runtime, accept: ack.resolve_pending_request_ack };
  });
  act(() => {
    hook.result.current.runtime.trackAssistantMessage(PROCESS);
    hook.result.current.runtime.trackAssistantMessage(NEXT_PROCESS);
  });
  return { ...hook, refreshRoomSnapshot, send };
}

it("keeps an acknowledged stop pending until Room supplies the matching execution result", async () => {
  const { result, refreshRoomSnapshot, send } = renderRoomActions();
  const target = PROCESS.agent_round_id!;
  await act(async () => {
    result.current.actions.stopGeneration(target);
    result.current.actions.stopGeneration(target);
  });
  expect(send).toHaveBeenCalledTimes(1);

  await act(async () => {
    result.current.accept(send.mock.calls[0][0].client_request_id as string);
  });
  expect(refreshRoomSnapshot).toHaveBeenCalledOnce();
  expect(result.current.runtime.stoppingAgentRoundIds).toEqual([target]);
  expect(result.current.messages[0]).toMatchObject({ stream_status: "streaming" });

  act(() => result.current.runtime.applyAgentRoundStatus({
    agent_id: PROCESS.agent_id,
    agent_round_id: target,
    is_terminal: true,
    round_id: PROCESS.round_id,
    status: "error",
  }));
  expect(result.current.runtime.stoppingAgentRoundIds).toEqual([]);
  expect(result.current.messages[0]).toMatchObject({ stream_status: "error", round_terminal_status: "error" });
  expect(result.current.messages[1]).toMatchObject({ stream_status: "streaming" });
});

it("retires a previous Room execution without inferring a stop when the same Agent runs again", () => {
  const { result } = renderRoomActions();
  act(() => result.current.runtime.trackAssistantMessage({
    ...PROCESS,
    agent_round_id: "new-execution",
    message_id: "new-command",
    timestamp: PROCESS.timestamp + 1,
  }));

  expect(result.current.runtime.roomAgentExecutionStates).toEqual([
    expect.objectContaining({ agent_round_id: PROCESS.agent_round_id, phase: "terminal", status: "done" }),
    expect.objectContaining({ agent_round_id: NEXT_PROCESS.agent_round_id, phase: "active" }),
    expect.objectContaining({ agent_round_id: "new-execution", phase: "active" }),
  ]);
  act(() => result.current.runtime.applyAgentRoundStatus({
    agent_id: PROCESS.agent_id,
    agent_round_id: PROCESS.agent_round_id!,
    is_terminal: true,
    round_id: PROCESS.round_id,
    status: "interrupted",
  }));
  expect(result.current.runtime.roomAgentExecutionStates[0].status).toBe("cancelled");
  expect(result.current.runtime.roomAgentExecutionStates[2].phase).toBe("active");
});

it("treats an idle Room snapshot as inactivity without asserting an interruption", () => {
  const { result } = renderRoomActions();
  act(() => {
    const snapshot: SessionStatusData = { is_generating: false, running_round_ids: [] };
    result.current.runtime.syncSessionStatus(snapshot);
  });
  expect(result.current.runtime.roomAgentExecutionStates).toEqual([
    expect.objectContaining({ status: "done", phase: "terminal" }),
    expect.objectContaining({ status: "done", phase: "terminal" }),
  ]);
  expect(result.current.messages[0]).toMatchObject({ stream_status: "done" });
  expect(result.current.messages[0]).not.toHaveProperty("round_terminal_status");

  act(() => {
    result.current.runtime.applyAgentRoundStatus({
      agent_id: PROCESS.agent_id,
      agent_round_id: PROCESS.agent_round_id!,
      is_terminal: true,
      round_id: PROCESS.round_id,
      status: "interrupted",
    });
    result.current.runtime.syncSessionStatus({ is_generating: false, running_round_ids: [] });
  });
  expect(result.current.runtime.roomAgentExecutionStates[0].status).toBe("cancelled");
  expect(result.current.messages[0]).toMatchObject({ round_terminal_status: "interrupted" });
});

it("leaves an execution's natural completion intact when the stop ACK arrives late", async () => {
  const { result, refreshRoomSnapshot, send } = renderRoomActions();
  const target = PROCESS.agent_round_id!;
  await act(async () => result.current.actions.stopGeneration(target));
  act(() => result.current.runtime.applyAgentRoundStatus({
    agent_id: PROCESS.agent_id,
    agent_round_id: target,
    is_terminal: true,
    round_id: PROCESS.round_id,
    status: "finished",
  }));
  await act(async () => {
    result.current.accept(send.mock.calls[0][0].client_request_id as string);
  });
  expect(result.current.runtime.stoppingAgentRoundIds).toEqual([]);
  expect(result.current.messages[0]).toMatchObject({ stream_status: "done", round_terminal_status: "finished" });
  expect(refreshRoomSnapshot).not.toHaveBeenCalled();
});

it("releases the stopping marker for a slot absent from the authoritative snapshot", async () => {
  const { result, send } = renderRoomActions();
  await act(async () => result.current.actions.stopGeneration(PROCESS.agent_round_id!));
  await act(async () => {
    result.current.accept(send.mock.calls[0][0].client_request_id as string);
  });
  act(() => result.current.runtime.trackChatAck({
    ack_timeout_ms: 0,
    client_message_id: "",
    client_request_id: "",
    pending_snapshot: true,
    round_id: NEXT_PROCESS.round_id,
    user_message_committed: false,
    user_message_id: "",
    pending: [{
      agent_id: NEXT_PROCESS.agent_id,
      agent_round_id: NEXT_PROCESS.agent_round_id!,
      index: 1,
      msg_id: NEXT_PROCESS.message_id,
      status: "streaming",
      timestamp: NEXT_PROCESS.timestamp,
    }],
  }));

  expect(result.current.runtime.stoppingAgentRoundIds).toEqual([]);
  expect(result.current.runtime.roomAgentExecutionStates).toEqual([
    expect.objectContaining({ agent_round_id: PROCESS.agent_round_id, status: "done", phase: "terminal" }),
    expect.objectContaining({ agent_round_id: NEXT_PROCESS.agent_round_id, status: "streaming", phase: "active" }),
  ]);
  expect(result.current.messages[0]).not.toHaveProperty("round_terminal_status");
});

it("distinguishes an incomplete recovered history from a recorded interruption", () => {
  const { result } = renderRoomActions();
  const summary = {
    duration_api_ms: 0,
    duration_ms: 0,
    is_error: false,
    num_turns: 0,
    subtype: "interrupted" as const,
  };
  act(() => result.current.runtime.reconcileRuntimeStateFromSnapshot([
    { ...PROCESS, result_summary: { ...summary, terminal_reason: "interrupted_by_host" } },
    { ...NEXT_PROCESS, result_summary: summary },
  ]));
  expect(result.current.runtime.roomAgentExecutionStates).toEqual([
    expect.objectContaining({ status: "done", phase: "terminal" }),
    expect.objectContaining({ status: "cancelled", phase: "terminal" }),
  ]);
});
