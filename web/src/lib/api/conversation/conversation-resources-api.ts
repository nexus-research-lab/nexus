// INPUT: 会话/Room/主窗口作用域、消息分页参数、常驻线程指令与子代理任务动作参数。
// OUTPUT: Room 目录/上下文/消息分页、常驻线程、主窗口交付物与子代理任务的类型化 HTTP 客户端。
// POS: 会话资源 HTTP 传输边界；不读取 Store、不持有浏览器事件订阅，也不解释错误文案。

import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import { requestApi } from "@/lib/api/core/http";
import type {
  ApiConversationMessagePage,
  ConversationMessagePage,
  ConversationMessagesQuery,
  DeliveryView,
  SubagentTaskActionResult,
  SubagentTaskListResponse,
  SubagentTaskMessagesResponse,
  SubagentTaskSource,
  ThreadOutcome,
  ThreadScope,
  ThreadView,
} from "@/types/conversation/conversation";
import type {
  ApiRoomContextAggregate,
  RoomAggregate,
  RoomContextAggregate,
} from "@/types/conversation/room";

import {
  buildConversationMessagesQuerySuffix,
  CONVERSATION_HISTORY_REQUEST_TIMEOUT_MS,
  normalizeConversationMessagePage,
} from "./message-page-model";
import { transformRoomContext } from "./room-api-model";

const AGENT_API_BASE_URL = getAgentApiBaseUrl();

// ── Room Catalog, Contexts & Messages ──────────────────────────────────────

export async function listRooms(limit = 50): Promise<RoomAggregate[]> {
  return requestApi<RoomAggregate[]>(
    `${AGENT_API_BASE_URL}/rooms?limit=${encodeURIComponent(String(limit))}`,
    { method: "GET" },
  );
}

export async function getRoomContexts(
  roomId: string,
): Promise<RoomContextAggregate[]> {
  const result = await requestApi<ApiRoomContextAggregate[]>(
    `${AGENT_API_BASE_URL}/rooms/${encodeURIComponent(roomId)}/contexts`,
    { method: "GET" },
  );
  return result.map(transformRoomContext);
}

export async function getRoomConversationMessages(
  roomId: string,
  conversationId: string,
  options: ConversationMessagesQuery = {},
  signal?: AbortSignal,
): Promise<ConversationMessagePage> {
  const result = await requestApi<ApiConversationMessagePage>(
    `${AGENT_API_BASE_URL}/rooms/${encodeURIComponent(roomId)}/conversations/${encodeURIComponent(conversationId)}/messages${buildConversationMessagesQuerySuffix(options)}`,
    { method: "GET", signal, timeout_ms: CONVERSATION_HISTORY_REQUEST_TIMEOUT_MS },
  );
  return normalizeConversationMessagePage(result);
}

// ── Main Deliverables ──────────────────────────────────────────────────────

export async function listMainDeliverablesApi(): Promise<DeliveryView[]> {
  return requestApi<DeliveryView[]>(`${getAgentApiBaseUrl()}/main/deliverables`, { method: "GET" });
}

// ── Resident Threads ───────────────────────────────────────────────────────

function threadsUrl(scope: ThreadScope, suffix = ""): string {
  const base = scope.kind === "main"
    ? `${getAgentApiBaseUrl()}/main/threads`
    : `${getAgentApiBaseUrl()}/projects/${encodeURIComponent(scope.projectId)}/threads`;
  return `${base}${suffix}`;
}

export async function listThreadsApi(scope: ThreadScope): Promise<ThreadView[]> {
  return requestApi<ThreadView[]>(threadsUrl(scope), { method: "GET" });
}

export async function closeThreadApi(scope: ThreadScope, threadId: string, outcome: ThreadOutcome): Promise<ThreadView> {
  return requestApi<ThreadView>(threadsUrl(scope, `/${encodeURIComponent(threadId)}/close`), {
    method: "POST",
    body: JSON.stringify({ outcome }),
  });
}

// ── Subagent Tasks ─────────────────────────────────────────────────────────

function subagentTaskSourceUrl(source: SubagentTaskSource): string {
  if (source.kind === "session") {
    return `${AGENT_API_BASE_URL}/sessions/${encodeURIComponent(source.session_key)}/tasks`;
  }
  return `${AGENT_API_BASE_URL}/rooms/${encodeURIComponent(source.room_id)}/conversations/${encodeURIComponent(source.conversation_id)}/tasks`;
}

function subagentTaskUrl(source: SubagentTaskSource, taskId: string): string {
  return `${subagentTaskSourceUrl(source)}/${encodeURIComponent(taskId)}`;
}

export async function listSubagentTasksApi(
  source: SubagentTaskSource,
): Promise<SubagentTaskListResponse> {
  return requestApi<SubagentTaskListResponse>(subagentTaskSourceUrl(source), {
    method: "GET",
  });
}

export async function getSubagentTaskMessagesApi(
  source: SubagentTaskSource,
  taskId: string,
): Promise<SubagentTaskMessagesResponse> {
  return requestApi<SubagentTaskMessagesResponse>(
    `${subagentTaskUrl(source, taskId)}/messages`,
    { method: "GET" },
  );
}

export async function stopSubagentTaskApi(
  source: SubagentTaskSource,
  taskId: string,
  signal?: AbortSignal,
): Promise<SubagentTaskActionResult> {
  return requestApi<SubagentTaskActionResult>(
    `${subagentTaskUrl(source, taskId)}/stop`,
    { method: "POST", signal },
  );
}

export async function sendSubagentTaskMessageApi(
  source: SubagentTaskSource,
  taskId: string,
  message: string,
  signal?: AbortSignal,
): Promise<SubagentTaskActionResult> {
  return requestApi<SubagentTaskActionResult>(subagentTaskUrl(source, taskId) + "/messages", {
    body: { message },
    method: "POST",
    signal,
  });
}
