import { expect, it } from "vitest";

import type { AssistantMessage, SystemMessage } from "@/types/conversation/message/entity";

import { AgentConversationRuntimeMachine } from "./agent-conversation-runtime-machine";

const identity = {
  agent_id: "agent",
  round_id: "stopped-round",
  session_key: "agent:agent:ws:dm:session",
  timestamp: 1,
};

const command: AssistantMessage = {
  ...identity,
  message_id: "command",
  role: "assistant",
  content: [{ type: "tool_use", id: "bash", name: "Bash", input: { command: "pwd" } }],
};

const hostStop: SystemMessage = {
  ...identity,
  message_id: "stop-receipt",
  role: "system",
  content: "stopped",
  metadata: { subtype: "host_run_outcome", outcome: "stopped" },
};

it("ends a DM round when history supplies the stop receipt missed by the socket", () => {
  const runtime = new AgentConversationRuntimeMachine("dm");
  runtime.trackRoundStatus(command.round_id, "running");
  runtime.trackAssistantMessage(command);
  runtime.setRuntimeStatus("compacting");
  runtime.reconcileFromSnapshot([command, hostStop]);
  runtime.emit();

  expect(runtime.snapshot().isLoading).toBe(false);
  expect(runtime.snapshot().liveRoundIds).toEqual([]);
  expect(runtime.isRoundTerminal(command.round_id)).toBe(true);
});

it("keeps the current DM round running when history only confirms an older stop", () => {
  const runtime = new AgentConversationRuntimeMachine("dm");
  const liveRoundId = "new-round";
  runtime.trackRoundStatus(liveRoundId, "running");
  runtime.reconcileFromSnapshot([command, hostStop]);
  runtime.emit();

  expect(runtime.snapshot().liveRoundIds).toEqual([liveRoundId]);
  expect(runtime.isRoundTerminal(liveRoundId)).toBe(false);
});

const recoveredOutcome: AssistantMessage = {
  ...command,
  message_id: "assistant_interrupt_" + command.round_id,
  timestamp: command.timestamp + 1,
  content: [],
  result_summary: {
    subtype: "interrupted",
    terminal_reason: "interrupted_by_host",
    is_error: false,
    duration_api_ms: 0,
    duration_ms: 0,
    num_turns: 0,
  },
  is_complete: true,
};

it("keeps an inactive DM out of the live rounds when recovery cannot confirm its result", () => {
  const runtime = new AgentConversationRuntimeMachine("dm");
  runtime.reconcileFromSnapshot([
    { ...command, stream_status: "streaming" },
    recoveredOutcome,
  ]);
  runtime.emit();

  expect(runtime.snapshot()).toMatchObject({ isLoading: false, liveRoundIds: [] });
});

it("does not let stale recovery override a live DM round or a subsequent stop receipt", () => {
  const runtime = new AgentConversationRuntimeMachine("dm");
  runtime.trackRoundStatus(command.round_id, "running");
  runtime.reconcileFromSnapshot([command, recoveredOutcome]);
  runtime.emit();

  expect(runtime.snapshot().liveRoundIds).toEqual([command.round_id]);
  expect(runtime.isRoundTerminal(command.round_id)).toBe(false);

  runtime.reconcileFromSnapshot([command, hostStop, recoveredOutcome]);
  runtime.emit();

  expect(runtime.snapshot().isLoading).toBe(false);
  expect(runtime.isRoundTerminal(command.round_id)).toBe(true);
});
