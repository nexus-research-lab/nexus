import type { SystemMessage } from "@/types/conversation/message/entity";
import type { TaskProgressContent } from "@/types/conversation/message/content";
import type { TodoItem } from "@/types/conversation/conversation";

import { inferSystemTaskStatus, inferTaskProgressStatus } from "./todo-status-model";

const SYSTEM_TASK_SUBTYPES = new Set([
  "task_started",
  "task_notification",
  "task_updated",
]);

interface RuntimeTaskCandidate {
  contentCandidates: Array<string | null | undefined>;
  fallbackContentCandidates?: Array<string | null | undefined>;
  preserveExistingContent?: boolean;
  resolveStatus: (fallback?: TodoItem["status"]) => TodoItem["status"];
  taskId: string | null;
}

function normalizeTaskContent(description?: string): string {
  const value = description?.trim() ?? "";
  const separatorIndex = value.indexOf(":");
  if (separatorIndex >= 0 && separatorIndex < value.length - 1) {
    return value.slice(separatorIndex + 1).trim();
  }
  return value;
}

function metadataRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function metadataString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function firstMetadataString(values: unknown[]): string | null {
  return values
    .map(metadataString)
    .find((value): value is string => value !== null) ?? null;
}

function firstTaskContent(
  candidates: Array<string | null | undefined>,
): string | null {
  for (const candidate of candidates) {
    const content = normalizeTaskContent(candidate ?? undefined);
    if (content) {
      return content;
    }
  }
  return null;
}

export function upsertSystemRuntimeTask(
  tasksById: Map<string, TodoItem>,
  message: SystemMessage,
): boolean {
  return upsertRuntimeTask(tasksById, systemRuntimeTaskCandidate(message));
}

export function upsertAssistantRuntimeTask(
  tasksById: Map<string, TodoItem>,
  block: TaskProgressContent,
): boolean {
  return upsertRuntimeTask(tasksById, assistantRuntimeTaskCandidate(block));
}

function systemRuntimeTaskCandidate(
  message: SystemMessage,
): RuntimeTaskCandidate | null {
  const metadata = message.metadata;
  const subtype = metadata?.subtype;
  if (!metadata || !subtype || !SYSTEM_TASK_SUBTYPES.has(subtype)) {
    return null;
  }

  const patch = metadataRecord(metadata.patch);
  const status = firstMetadataString([metadata.status, patch.status]);
  const isNotification = subtype === "task_notification";
  return {
    contentCandidates: [
      metadataString(patch.description),
      metadataString(metadata.description),
    ],
    fallbackContentCandidates: [
      metadataString(metadata.summary),
      isNotification ? null : message.content,
    ],
    preserveExistingContent: isNotification,
    resolveStatus: (fallback) =>
      inferSystemTaskStatus(subtype, status, fallback),
    taskId:
      firstMetadataString([metadata.task_id, metadata.tool_use_id]) ??
      message.message_id,
  };
}

function assistantRuntimeTaskCandidate(
  block: TaskProgressContent,
): RuntimeTaskCandidate {
  return {
    contentCandidates: [block.description],
    resolveStatus: (fallback) => inferTaskProgressStatus(block, fallback),
    taskId: metadataString(block.task_id),
  };
}

function upsertRuntimeTask(
  tasksById: Map<string, TodoItem>,
  candidate: RuntimeTaskCandidate | null,
): boolean {
  if (!candidate?.taskId) {
    return false;
  }
  const existing = tasksById.get(candidate.taskId);
  const explicitContent = firstTaskContent(candidate.contentCandidates);
  const fallbackContent = firstTaskContent(
    candidate.fallbackContentCandidates ?? [],
  );
  // 终态通知只收口状态，不得把结果正文改写成任务身份。
  const content = candidate.preserveExistingContent
    ? existing?.content ?? explicitContent ?? fallbackContent
    : explicitContent ?? existing?.content ?? fallbackContent;
  if (!content) {
    return false;
  }
  tasksById.set(candidate.taskId, {
    content,
    status: candidate.resolveStatus(existing?.status),
    active_form: existing?.active_form,
  });
  return true;
}

/**
 * Runtime 任务只给同一轮计划里同名的条目收口状态，不追加成新的计划步骤：一次性的后台命令或子智能体
 * （`task_started` / `task_notification`）不是用户计划，混进去会变成「第 1 / 1 步」这类无意义的胶囊。
 * 任务失败或停止只说明这次尝试没成，不能撤销计划里已标记的完成。
 */
export function mergeTodoPlanWithRuntimeTasks(
  plan: TodoItem[],
  runtimeTasks: TodoItem[],
): TodoItem[] {
  if (runtimeTasks.length === 0) {
    return plan;
  }
  const runtimeByContent = new Map(
    runtimeTasks.map((task) => [normalizeTodoContent(task.content), task]),
  );
  return plan.map((todo) => {
    const runtimeTask = runtimeByContent.get(normalizeTodoContent(todo.content));
    const undoesCompletion = todo.status === "completed" && runtimeTask?.status === "pending";
    return runtimeTask && !undoesCompletion
      ? {
          ...todo,
          active_form: runtimeTask.active_form ?? todo.active_form,
          status: runtimeTask.status,
        }
      : todo;
  });
}

function normalizeTodoContent(content: string): string {
  return content.replace(/\s+/g, " ").trim().toLowerCase();
}
