import { expect, it } from "vitest";

import type { AssistantMessage, ResultSummary } from "@/types/conversation/message/entity";

import { buildRoomThreadPanelModel } from "./room-thread-panel-model";
import type { RoomThreadLiveSource } from "./room-thread-live-store";

const target = { roundId: "root", agentId: "agent", agentRoundId: "execution" };
const receipt: ResultSummary = {
  subtype: "interrupted",
  duration_ms: 0,
  duration_api_ms: 0,
  is_error: false,
  num_turns: 0,
};
const assistant: AssistantMessage = {
  agent_id: target.agentId,
  agent_round_id: target.agentRoundId,
  round_id: target.roundId,
  session_key: "room:group:workspace",
  role: "assistant",
  message_id: "command",
  content: [{ type: "tool_use", id: "tool", name: "Bash", input: { command: "pwd" } }],
  timestamp: 1,
};

it.each([
  { evidence: "archived tool call", summaries: [], status: undefined },
  { evidence: "synthetic recovery summary", summaries: [{ ...receipt, terminal_reason: "interrupted_by_host" }], status: undefined },
  { evidence: "confirmed interruption", summaries: [receipt], status: "stopped" },
  { evidence: "interruption carrying an error flag", summaries: [{ ...receipt, is_error: true }], status: "stopped" },
  { evidence: "failed execution", summaries: [{ ...receipt, subtype: "error", is_error: true }], status: "round_failed" },
  { evidence: "confirmed interruption and stale recovery history", summaries: [receipt, { ...receipt, terminal_reason: "interrupted_by_host" }], status: "stopped" },
] as const)("settles a Room tool with $evidence", ({ summaries, status }) => {
  const source: RoomThreadLiveSource = {
    agentAvatarMap: {},
    agentNameMap: { agent: "Nova" },
    messageGroups: new Map([[target.roundId, [
      assistant,
      ...summaries.map((summary, index) => ({
        ...assistant,
        message_id: `history-${index}`,
        content: [],
        result_summary: summary,
      })),
    ]]]),
    pendingPermissionGroups: new Map(),
    pendingSlotGroups: new Map(),
    roomAgentExecutionStateGroups: new Map(),
  };

  const panel = buildRoomThreadPanelModel(source, target, (key) => key);
  expect(panel?.isLoading).toBe(false);
  expect(panel?.unresolvedToolStatus).toBe(status);
});

it("does not infer a stop from a later execution by the same Room agent", () => {
  const source: RoomThreadLiveSource = {
    agentAvatarMap: {},
    agentNameMap: { agent: "Nova" },
    messageGroups: new Map([[target.roundId, [
      { ...assistant, stop_reason: "tool_use", stream_status: "done", is_complete: true },
      {
        ...assistant,
        agent_round_id: "execution2",
        message_id: "next",
        timestamp: 2,
        content: [{ type: "text", text: "Next result" }],
        stop_reason: "end_turn",
        is_complete: true,
      },
    ]]]),
    pendingPermissionGroups: new Map(),
    pendingSlotGroups: new Map(),
    roomAgentExecutionStateGroups: new Map(),
  };

  const panel = buildRoomThreadPanelModel(source, target, (key) => key);
  expect(panel?.isLoading).toBe(false);
  expect(panel?.unresolvedToolStatus).toBeUndefined();
});
