import type { TaskProgressContent } from "@/types/conversation/message/content";
import type { TodoItem } from "@/types/conversation/conversation";

const SUCCESS_STATUSES = new Set([
  "completed",
  "complete",
  "success",
  "done",
]);
// 停止 / 失败不是完成：清单只能落到 pending，避免打成完成勾或继续转圈。
const ABORTED_STATUSES = new Set([
  "stopped",
  "cancelled",
  "canceled",
  "killed",
  "interrupted",
  "failed",
  "error",
]);
const PENDING_STATUSES = new Set(["pending", "queued", "created"]);
const ACTIVE_STATUSES = new Set(["running", "in_progress", "in progress", "started"]);
const TERMINAL_PROGRESS_MARKERS = [
  "completed",
  "complete",
  "finished",
  "done",
  "已完成",
  "完成",
];
const ACTIVE_PROGRESS_MARKERS = [
  "in_progress",
  "in progress",
  "running",
  "正在",
  "处理中",
];

export function inferSystemTaskStatus(
  subtype: string,
  status: string | null,
  fallback?: TodoItem["status"],
): TodoItem["status"] {
  const normalizedStatus = status?.toLowerCase().trim() ?? "";
  if (SUCCESS_STATUSES.has(normalizedStatus)) {
    return "completed";
  }
  if (ABORTED_STATUSES.has(normalizedStatus) || PENDING_STATUSES.has(normalizedStatus)) {
    return "pending";
  }
  if (ACTIVE_STATUSES.has(normalizedStatus)) {
    return "in_progress";
  }
  // task_notification 是子任务最终回报，必须覆盖旧的运行中状态。
  if (subtype === "task_notification") {
    return "completed";
  }
  return fallback ?? "in_progress";
}

/**
 * 轮次或父任务已不再运行时，把还在转圈的步骤收成 pending。
 * TodoItem 没有 cancelled 态，虚线圈比假完成勾更贴近“被停下”。
 */
export function settleActivePlanSteps(todos: TodoItem[]): TodoItem[] {
  return todos.map((todo) => todo.status === "in_progress"
    ? { ...todo, status: "pending" }
    : todo);
}

export function inferTaskProgressStatus(
  block: TaskProgressContent,
  fallback?: TodoItem["status"],
): TodoItem["status"] {
  const progressText = `${block.last_tool_name ?? ""} ${block.description ?? ""}`.toLowerCase();
  if (TERMINAL_PROGRESS_MARKERS.some((marker) => progressText.includes(marker))) {
    return "completed";
  }
  if (ACTIVE_PROGRESS_MARKERS.some((marker) => progressText.includes(marker))) {
    return "in_progress";
  }
  return fallback ?? (block.last_tool_name === "TaskCreate" ? "pending" : "in_progress");
}
