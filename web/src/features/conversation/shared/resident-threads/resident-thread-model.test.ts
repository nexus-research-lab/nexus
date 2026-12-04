// INPUT: 后端线程视图、应用事件与 start_thread 工具调用记录。
// OUTPUT: 任务面板按日期分组、入口圆点、推送作用域隔离与流内任务卡投影的行为断言。
// POS: 常驻线程纯投影的目标测试。
import { describe, expect, it } from "vitest";

import type { ThreadStatus, ThreadView } from "@/types/conversation/conversation";
import type { EventMessage } from "@/types/generated/protocol";

import { getThreadsActivity, groupThreadsByDay, isThreadsChangedEvent } from "./resident-thread-model";
import { collectThreadReferences } from "./thread-reference-model";

function thread(id: string, status: ThreadStatus, createdAt: string): ThreadView {
  return { created_at: createdAt, created_by: "coordinator", status, thread_id: id, title: id, updated_at: createdAt };
}

function changed(data: Record<string, unknown>): EventMessage {
  return { data, event_type: "resource_changed", protocol_version: 1 } as EventMessage;
}

describe("resident thread model", () => {
  it("groups tasks by the local day they last moved, latest first, and drops empty groups", () => {
    const now = new Date(2026, 0, 10, 15).getTime();
    const at = (day: number, hour: number) => new Date(2026, 0, day, hour).toISOString();
    const groups = groupThreadsByDay([
      thread("a", "working", at(10, 9)),
      thread("b", "waiting_on_you", at(10, 14)),
      thread("c", "done", at(9, 23)),
      thread("d", "ready", at(3, 8)),
    ], now);
    expect(groups.map((group) => [group.key, group.threads.map((item) => item.thread_id)])).toEqual([
      ["today", ["b", "a"]],
      ["yesterday", ["c"]],
      ["earlier", ["d"]],
    ]);
  });

  it("lights the entry dot for waiting first, then working, otherwise not at all", () => {
    expect(getThreadsActivity([thread("a", "working", "x"), thread("b", "waiting_on_you", "x")])).toBe("waiting");
    expect(getThreadsActivity([thread("a", "working", "x"), thread("b", "done", "x")])).toBe("working");
    expect(getThreadsActivity([thread("a", "ready", "x"), thread("b", "queued", "x")])).toBeNull();
  });

  it("only invalidates the list of the same scope", () => {
    const main = { kind: "main" } as const;
    const project = { kind: "project", projectId: "p1" } as const;
    expect(isThreadsChangedEvent(changed({ resource: "threads", scope: "main" }), main)).toBe(true);
    expect(isThreadsChangedEvent(changed({ resource: "threads", scope: "main" }), project)).toBe(false);
    expect(isThreadsChangedEvent(changed({ project_id: "p1", resource: "threads", scope: "project" }), project)).toBe(true);
    expect(isThreadsChangedEvent(changed({ project_id: "p2", resource: "threads", scope: "project" }), project)).toBe(false);
    expect(isThreadsChangedEvent(changed({ resource: "channel_control", scope: "main" }), main)).toBe(false);
  });
});

describe("thread references", () => {
  const startThread = (id: string) => ({
    id,
    input: { action: "invoke", domain: "thread", input: { task: "t", title: "Research" }, operation: "start_thread" },
    name: "mcp__nexus__command",
    type: "tool_use" as const,
  });

  it("turns applied start_thread results into one task card each and skips rejected calls", () => {
    const applied = JSON.stringify({ outcome: "applied", thread: { status: "working", thread_id: "thr_1", title: "Research" } });
    const rejected = JSON.stringify({ message: "limit", outcome: "rejected" });
    const references = collectThreadReferences([
      startThread("call-1"),
      { content: [{ text: applied, type: "text" }], tool_use_id: "call-1", type: "tool_result" },
      startThread("call-2"),
      { content: rejected, is_error: true, tool_use_id: "call-2", type: "tool_result" },
      startThread("call-3"),
    ]);
    expect(references).toEqual([{ status: "working", threadId: "thr_1", title: "Research" }]);
  });

  it("gives a continued thread the same task card as a new one", () => {
    const applied = JSON.stringify({ outcome: "applied", thread: { status: "working", thread_id: "thr_1", title: "Draw pelican" } });
    const references = collectThreadReferences([
      { id: "call-1", input: { message: "again", thread_id: "thr_1" }, name: "mcp__nexus__message_thread", type: "tool_use" as const },
      { content: [{ text: applied, type: "text" }], tool_use_id: "call-1", type: "tool_result" },
    ]);
    expect(references).toEqual([{ status: "working", threadId: "thr_1", title: "Draw pelican" }]);
  });
});
