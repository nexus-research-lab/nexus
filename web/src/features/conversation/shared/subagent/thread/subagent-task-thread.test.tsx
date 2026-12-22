// INPUT: Task/source changes and user intents entering real confirmation and prompt dialogs.
// OUTPUT: Only explicit confirmation invokes the exact controller; scope changes clear pending local dialogs.
// POS: Task interaction regression; the resource/mutation hook is the only replaced boundary.

import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationThreadRound } from "@/features/conversation/shared/thread/conversation-thread-model";
import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";
import { MESSAGES } from "@/shared/i18n/messages.test-support";
import type { SubagentTask, SubagentTaskSource } from "@/types/conversation/conversation";
import type { ContentBlock } from "@/types/conversation/message/content";
import { createSubagentTaskThreadScope } from "./subagent-task-thread-model";
import { useSubagentTaskThread } from "./use-subagent-task-thread";
import { SubagentTaskThread } from "./subagent-task-thread";

vi.mock("./use-subagent-task-thread", () => ({ useSubagentTaskThread: vi.fn() }));

const TASK: SubagentTask = { task_id: "task-one", name: "Research", runtime_kind: "nxs", status: "running", capabilities: { observe: true, transcript: true, resume: true, send_message: true, stop: true } };
const SOURCE: SubagentTaskSource = { kind: "session", session_key: "session-one" };
const stop = vi.fn().mockResolvedValue(true);
const send = vi.fn().mockResolvedValue(true);
let rounds: ConversationThreadRound[];

function view(task = TASK, source = SOURCE) {
  return <I18N_CONTEXT.Provider value={{ locale: "en", setLocale: vi.fn(), t: (key) => MESSAGES.en[key] }}><SubagentTaskThread source={source} task={task} onBack={vi.fn()} /></I18N_CONTEXT.Provider>;
}

beforeEach(() => {
  rounds = [];
  vi.mocked(useSubagentTaskThread).mockImplementation(({ source, task }) => ({
    actions: { stop, send, pendingAction: null, error: null, feedback: null },
    detail: null,
    error: null,
    isLoading: false,
    messages: rounds.flatMap((round) => round.messages),
    rounds,
    refresh: vi.fn().mockResolvedValue(undefined),
    task,
    sessionKey: createSubagentTaskThreadScope(source, task).key,
  }));
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{} as DOMRect] as unknown as DOMRectList);
});

function assistantRound(roundId: string, content: ContentBlock[]): ConversationThreadRound {
  return {
    roundId,
    messages: [{
      role: "assistant", message_id: `${roundId}-assistant`, round_id: roundId,
      session_key: "session-one", agent_id: "child", timestamp: 1, content,
    }],
  };
}
afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("Subagent task confirmations", () => {
  it("requires confirmation before stopping and never sends on cancel", async () => {
    const user = userEvent.setup();
    render(view());
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(stop).not.toHaveBeenCalled();
    let dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(stop).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Stop" }));
    dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Stop task" }));
    expect(stop).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends the entered instruction once through the shared prompt", async () => {
    const user = userEvent.setup();
    render(view());
    await user.click(screen.getByRole("button", { name: "Send instruction" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Review the final evidence." } });
    await user.click(within(dialog).getByRole("button", { name: MESSAGES.en["composer.enter_send"] }));
    expect(send).toHaveBeenCalledExactlyOnceWith("Review the final evidence.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

it.each([
  { status: "cancelled", label: "Stopped" },
  { status: "error", label: "Round failed" },
])("uses task $status only for missing tool results in the latest round", async ({ status, label }) => {
  rounds = [
    assistantRound("earlier", [
      { type: "tool_use", id: "earlier-command", name: "Bash", input: { command: "pwd" } },
    ]),
    assistantRound("latest", [
      { type: "tool_use", id: "read", name: "Read", input: { file_path: "receipt.md" } },
      { type: "tool_result", tool_use_id: "read", content: "Recorded output" },
      { type: "tool_use", id: "latest-command", name: "Bash", input: { command: "ls" } },
    ]),
  ];

  const user = userEvent.setup();
  render(view({ ...TASK, status }));
  await user.click(screen.getByRole("button", { name: /^Execution trace/ }));

  expect(screen.getAllByText("Run command")).toHaveLength(2);
  expect(screen.getAllByText(label)).toHaveLength(1);
  expect(screen.queryByRole("button", { name: /Read content Completed/ })).not.toBeNull();
});
