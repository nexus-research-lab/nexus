import { expect, it } from "vitest";

import { inferSystemTaskStatus, settleActivePlanSteps } from "./todo-status-model";

it("maps aborted runtime statuses to pending instead of completed", () => {
  for (const status of ["stopped", "cancelled", "canceled", "killed", "interrupted", "failed", "error"]) {
    expect(inferSystemTaskStatus("task_updated", status)).toBe("pending");
  }
  expect(inferSystemTaskStatus("task_notification", "completed")).toBe("completed");
  expect(inferSystemTaskStatus("task_notification", null)).toBe("completed");
  expect(inferSystemTaskStatus("task_started", "running")).toBe("in_progress");
});

it("settles leftover in_progress plan steps to pending", () => {
  const settled = settleActivePlanSteps([
    { content: "done step", status: "completed" },
    { content: "active step", status: "in_progress", active_form: "Writing report" },
    { content: "queued step", status: "pending" },
  ]);

  expect(settled).toEqual([
    { content: "done step", status: "completed" },
    { content: "active step", status: "pending", active_form: "Writing report" },
    { content: "queued step", status: "pending" },
  ]);
});
