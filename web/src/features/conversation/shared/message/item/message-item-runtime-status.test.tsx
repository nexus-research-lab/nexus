import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import {
  ConversationPresentationContext,
  type ConversationPresentation,
} from "@/features/conversation/shared/conversation-presentation";
import {
  applyTerminalAgentRoundMessageStatus,
  applyTerminalRoundMessageStatus,
  reconcileStoppedSessionMessages,
} from "@/hooks/agent/runtime/model/conversation-runtime-reconciliation";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import type { PendingPermission } from "@/types/conversation/interaction/permission";
import type { ContentBlock } from "@/types/conversation/message/content";
import type { AssistantMessage, Message, ResultSummary } from "@/types/conversation/message/entity";

import { MessageItem } from "./message-item";

const ROUND_ID = "resident-round";
const identity = {
  agent_id: "main",
  round_id: ROUND_ID,
  session_key: "agent:main:ws:dm:resident-thread",
};
const backgroundTask: ConversationPresentation = { personal: true, hideSystemEvents: true };
const user: Message = {
  ...identity,
  message_id: "request",
  role: "user",
  timestamp: 1,
  content: "Run the checks",
};
const command: ContentBlock = {
  type: "tool_use",
  id: "unfinished",
  name: "Bash",
  input: { description: "Run the long check" },
};
const assistant: AssistantMessage = {
  ...identity,
  message_id: "assistant",
  role: "assistant",
  timestamp: 2,
  stream_status: "streaming",
  content: [command],
};
const pendingPermission: PendingPermission = {
  request_id: "approve-command",
  tool_name: "Bash",
  tool_input: {},
  tool_use_id: command.id,
  round_id: ROUND_ID,
};

function result(subtype: ResultSummary["subtype"]): AssistantMessage & { result_summary: ResultSummary } {
  return {
    ...assistant,
    is_complete: true,
    result_summary: {
      subtype,
      is_error: subtype === "error",
      duration_ms: 10,
      duration_api_ms: 5,
      num_turns: 1,
    },
  };
}

function hostOutcome(outcome: "quiet" | "failed" | "stopped"): Message {
  return {
    ...identity,
    message_id: "outcome",
    role: "system",
    timestamp: 3,
    content: "",
    metadata: { subtype: "host_run_outcome", outcome },
  };
}

function round({
  messages = [assistant],
  live = true,
  pendingPermissions,
}: {
  messages?: Message[];
  live?: boolean;
  pendingPermissions?: PendingPermission[];
} = {}) {
  return (
    <I18nProvider>
      <ConversationPresentationContext.Provider value={backgroundTask}>
        <MessageItem
          assistantContentMode={live ? "dm_live" : "dm_archived"}
          isLastRound
          isLoading={live}
          messages={[user, ...messages]}
          pendingPermissions={pendingPermissions}
          roundId={ROUND_ID}
        />
      </ConversationPresentationContext.Provider>
    </I18nProvider>
  );
}

it.each([
  { messages: [result("interrupted")], label: "Stopped" },
  { messages: [result("error")], label: "Round failed" },
  { messages: [result("success")], label: "No tool result received" },
  { messages: [assistant, hostOutcome("stopped")], label: "Stopped" },
  { messages: [assistant, hostOutcome("failed")], label: "Round failed" },
  { messages: [assistant, hostOutcome("quiet")], label: "No tool result received" },
])("settles a live command without a receipt as $label", ({ messages, label }) => {
  const { rerender } = render(round());
  expect(screen.getByText("Running")).toBeTruthy();

  rerender(round({ messages }));
  expect(screen.queryByText("Running")).toBeNull();
  expect(screen.queryByText("Running tools")).toBeNull();
  expect(screen.getByText(label)).toBeTruthy();
});

it("shows the outcome as unknown when reopening legacy history with no tool receipt", () => {
  render(round({ live: false }));
  fireEvent.click(screen.getByRole("button", { name: /Run command/ }));

  expect(screen.getByText("No tool result received")).toBeTruthy();
  expect(screen.queryByText("Running")).toBeNull();
});

it("settles a command on a terminal event even after its assistant message finished streaming", () => {
  const awaitingTool = { ...assistant, stream_status: "done" as const, stop_reason: "tool_use" as const };
  const messages = applyTerminalRoundMessageStatus([awaitingTool], ROUND_ID, "interrupted", "dm");
  render(round({ messages }));

  expect(screen.getByText("Stopped")).toBeTruthy();
  expect(screen.queryByText("Running")).toBeNull();
});

it("does not infer an interrupted round from a session snapshot with no active rounds", () => {
  render(round({ live: false, messages: reconcileStoppedSessionMessages([assistant], []) }));
  fireEvent.click(screen.getByRole("button", { name: /Run command/ }));

  expect(screen.getByText("No tool result received")).toBeTruthy();
  expect(screen.queryByText("Stopped")).toBeNull();
});

const incompleteHistory: AssistantMessage = {
  ...result("interrupted"),
  message_id: `assistant_interrupt_${ROUND_ID}`,
  content: [],
  result_summary: {
    ...result("interrupted").result_summary,
    terminal_reason: "interrupted_by_host",
  },
};

it("does not show a stopped command for a synthetic interruption in recovered history", () => {
  render(round({ live: false, messages: [assistant, incompleteHistory] }));
  fireEvent.click(screen.getByRole("button", { name: /Run command/ }));

  expect(screen.getByText("No tool result received")).toBeTruthy();
  expect(screen.queryByText("Stopped")).toBeNull();
});

it("trusts the live signal over a synthetic interruption merged from history", () => {
  const messages = [assistant, incompleteHistory];
  const { rerender } = render(round({ messages }));
  expect(screen.getByText("Running")).toBeTruthy();
  expect(screen.queryByText("No tool result received")).toBeNull();

  rerender(round({ messages, pendingPermissions: [pendingPermission] }));
  expect(screen.getAllByText("Waiting for approval").length).toBeGreaterThan(0);
});

it("keeps a confirmed stop when stale recovery history is merged ahead of its receipt", () => {
  const messages = applyTerminalRoundMessageStatus([assistant], ROUND_ID, "interrupted", "dm");
  render(round({ messages: [...messages, incompleteHistory] }));

  expect(screen.getByText("Stopped")).toBeTruthy();
  expect(screen.queryByText("No tool result received")).toBeNull();
});

it("settles only the Room agent that received a terminal event", () => {
  const messages = applyTerminalAgentRoundMessageStatus([
    { ...assistant, agent_round_id: "slot-a" },
    { ...assistant, message_id: "assistant-b", agent_round_id: "slot-b" },
  ], "slot-a", "interrupted");
  render(<I18nProvider>{messages.map((message) => (
    <MessageItem
      assistantContentMode="room_thread"
      isLastRound
      isLoading
      key={message.message_id}
      messages={[message]}
      roundId={ROUND_ID}
    />
  ))}</I18nProvider>);

  expect(screen.getByText("Stopped")).toBeTruthy();
  expect(screen.getByText("Running")).toBeTruthy();
});

it("keeps real tool outcomes visible when expanding a stopped execution trace", () => {
  const receivedResults = [
    { id: "succeeded", content: "Check passed", label: "Completed" },
    { id: "failed", content: "Check failed", isError: true, label: "Failed" },
    { id: "rejected", content: { outcome: "rejected" }, label: "Rejected" },
    { id: "superseded", content: { outcome: "superseded" }, label: "Superseded" },
  ];
  const toolHistory: ContentBlock[] = receivedResults.flatMap(({ id, content, isError }) => [
    { type: "tool_use", id, name: "Bash", input: { description: id } },
    { type: "tool_result", tool_use_id: id, content, is_error: isError },
  ]);
  render(round({
    messages: [{ ...result("interrupted"), content: [...toolHistory, command] }],
  }));

  fireEvent.click(screen.getByRole("button", { name: /Execution trace.*Stopped/ }));
  for (const { label } of receivedResults) {
    expect(screen.getByRole("button", { name: new RegExp(`^Run command ${label}`) })).toBeTruthy();
  }
  expect(screen.getByText("Stopped")).toBeTruthy();
  expect(screen.queryByText("Running")).toBeNull();
});

it("keeps a completed assistant turn waiting for approval while its tool is still live", () => {
  const toolTurn: AssistantMessage = {
    ...assistant,
    is_complete: true,
    stop_reason: "tool_use",
    stream_status: "done",
  };
  const { rerender } = render(round({ messages: [toolTurn], pendingPermissions: [pendingPermission] }));
  expect(screen.getAllByText("Waiting for approval").length).toBeGreaterThan(0);
  expect(screen.queryByText("No tool result received")).toBeNull();

  rerender(round({ messages: [toolTurn, hostOutcome("stopped")], pendingPermissions: [pendingPermission] }));
  expect(screen.queryByText("Waiting for approval")).toBeNull();
  expect(screen.getByText("Stopped")).toBeTruthy();
});
