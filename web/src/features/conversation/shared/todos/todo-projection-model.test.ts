import { expect, it } from "vitest";

import type { AssistantMessage, Message } from "@/types/conversation/message/entity";
import type { TodoItem } from "@/types/conversation/conversation";

import {
  createTodoGroupProjectionCache,
  projectConversationTaskRuns,
  projectRoundTodos,
} from "./todo-projection-model";

const SESSION = "room:group:conv-1";

function todoWrite(
  id: string,
  agentId: string,
  agentRoundId: string,
  todos: Array<string | TodoItem>,
): AssistantMessage {
  return {
    message_id: id,
    session_key: SESSION,
    agent_id: agentId,
    round_id: "root-1",
    agent_round_id: agentRoundId,
    timestamp: 0,
    role: "assistant",
    content: [{
      type: "tool_use",
      id: `tool-${id}`,
      name: "TodoWrite",
      input: {
        todos: todos.map((todo) => (
          typeof todo === "string" ? { content: todo, status: "pending" } : todo
        )),
      },
    }],
  };
}

it("reuses unchanged agent round groups and matches an uncached projection", () => {
  const history: Message[] = [
    todoWrite("a1", "alice", "ar-1", ["plan A"]),
    todoWrite("b1", "bob", "br-1", ["plan B"]),
  ];
  const runCache = createTodoGroupProjectionCache();
  const firstRuns = projectConversationTaskRuns(history, SESSION, runCache);

  // 只有 bob 继续输出：alice 的组内消息引用未变，投影应原样复用。
  const streamed = [...history, todoWrite("b2", "bob", "br-2", ["plan B2"])];
  const runs = projectConversationTaskRuns(streamed, SESSION, runCache);

  expect(runs).toEqual(projectConversationTaskRuns(streamed, SESSION));
  expect(runs.find((run) => run.agentRoundId === "ar-1")?.todos).toBe(firstRuns[0].todos);
  expect(runs.map((run) => [run.agentId, run.agentRoundId, run.latestTaskEventIndex]))
    .toEqual([["alice", "ar-1", 0], ["bob", "br-1", 1], ["bob", "br-2", 2]]);
});

it("drops cached groups when the session changes", () => {
  const messages: Message[] = [todoWrite("a1", "alice", "ar-1", ["plan A"])];
  const cache = createTodoGroupProjectionCache();
  expect(projectConversationTaskRuns(messages, SESSION, cache)).toHaveLength(1);
  // 同一批消息换到另一个会话：session 过滤后不再属于它，不能沿用旧投影。
  expect(projectConversationTaskRuns(messages, "room:group:conv-2", cache)).toEqual([]);
  expect(cache.groups.size).toBe(0);
});

it("keeps in_progress plan steps while the round is still active", () => {
  const messages: Message[] = [
    todoWrite("a1", "alice", "ar-1", [
      { content: "Research repos", status: "completed" },
      { content: "Write recommendations report and deliver", status: "in_progress" },
    ]),
  ];

  expect(projectRoundTodos(messages)).toEqual([
    { content: "Research repos", status: "completed" },
    { content: "Write recommendations report and deliver", status: "in_progress" },
  ]);
});

it("settles leftover in_progress steps when the caller says the round stopped", () => {
  const messages: Message[] = [
    todoWrite("a1", "alice", "ar-1", [
      { content: "Research repos", status: "completed" },
      { content: "Write recommendations report and deliver", status: "in_progress" },
    ]),
  ];

  expect(projectRoundTodos(messages, { settleActiveSteps: true })).toEqual([
    { content: "Research repos", status: "completed" },
    { content: "Write recommendations report and deliver", status: "pending" },
  ]);
});

it("settles leftover in_progress steps after an interrupted result summary", () => {
  const plan = todoWrite("a1", "alice", "ar-1", [
    { content: "Research repos", status: "completed" },
    { content: "Write recommendations report and deliver", status: "in_progress" },
  ]);
  const messages: Message[] = [{
    ...plan,
    is_complete: true,
    result_summary: {
      subtype: "interrupted",
      duration_ms: 10,
      duration_api_ms: 10,
      num_turns: 1,
      is_error: false,
    },
  }];

  expect(projectRoundTodos(messages)).toEqual([
    { content: "Research repos", status: "completed" },
    { content: "Write recommendations report and deliver", status: "pending" },
  ]);
});

it("keeps a step the plan marked completed after its background task failed", () => {
  const failedTask: Message = {
    message_id: "task-failed",
    session_key: SESSION,
    agent_id: "alice",
    round_id: "root-1",
    agent_round_id: "ar-1",
    timestamp: 0,
    role: "system",
    content: "",
    metadata: { subtype: "task_notification", task_id: "task-1", description: "Run checks", status: "failed" },
  };
  const running = todoWrite("a1", "alice", "ar-1", [{ content: "Run checks", status: "in_progress" }]);
  const completed = todoWrite("a2", "alice", "ar-1", [{ content: "Run checks", status: "completed" }]);

  expect(projectRoundTodos([running, failedTask])).toEqual([{ content: "Run checks", status: "pending" }]);
  expect(projectRoundTodos([running, failedTask, completed])).toEqual([{ content: "Run checks", status: "completed" }]);
});

it("settles native TaskList steps only in the affected Room agent's checklist", () => {
  function taskList(id: string, agentRoundId: string): AssistantMessage {
    return {
      ...todoWrite(id, id, agentRoundId, []),
      content: [
        { type: "tool_use", id, name: "TaskList", input: {} },
        { type: "tool_result", tool_use_id: id, content: "#1 [in_progress] Index files\n#2 [completed] List files" },
      ],
    };
  }
  const stopped = { ...taskList("alice", "ar-1"), round_terminal_status: "interrupted" as const };
  const running = taskList("bob", "br-1");

  expect(projectRoundTodos([stopped]).map((todo) => todo.status)).toEqual(["pending", "completed"]);
  expect(projectConversationTaskRuns([stopped, running], SESSION).map((run) => (
    [run.agentId, run.todos.map((todo) => todo.status)]
  ))).toEqual([
    ["alice", ["pending", "completed"]],
    ["bob", ["in_progress", "completed"]],
  ]);
});
