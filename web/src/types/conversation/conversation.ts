// INPUT: 当前会话 API、导航、Store、快照同步、消息分页、后台线程、交付物与子代理任务调用。
// OUTPUT: 会话视图、快照、分页/轮次索引、待办、自动化触发判定、常驻线程、交付物与子代理任务契约。
// POS: 跨会话域共享的核心协议契约；不镜像未使用的创建/更新请求。

import { SessionId } from "@/types/system/sdk";
import type { Message } from "@/types/conversation/message/entity";

// ── Conversation & Snapshot ────────────────────────────────────────────────

export interface BaseConversation {
  session_key: string;
  agent_id?: string;
  session_id: SessionId | null;
  room_session_id?: string | null;
  room_id?: string | null;
  conversation_id?: string | null;
  conversation_type?: string;
  title: string;
  options: Record<string, unknown>;
  created_at: number;
  last_activity_at: number;
  is_active?: boolean;
  message_count?: number;
}

export interface Conversation extends BaseConversation {}

export interface RoomConversationView extends BaseConversation {
  room_id: string;
  conversation_id: string;
  is_draft?: boolean;
}

export interface ApiConversation {
  session_key: string;
  agent_id: string;
  session_id: string | null;
  room_session_id?: string | null;
  room_id?: string | null;
  conversation_id?: string | null;
  created_at: string;
  last_activity: string;
  is_active: boolean;
  title: string | null;
  message_count: number;
  options: Record<string, unknown> | null;
}

interface BaseSnapshotPayload {
  has_user_input?: boolean;
  last_activity_at?: number;
  message_count?: number;
  session_id: string | null;
}

export interface SessionSnapshotPayload extends BaseSnapshotPayload {
  session_key: string;
  agent_id?: string | null;
  room_id?: string | null;
  conversation_id?: string | null;
  room_session_id?: string | null;
}

export interface RoomConversationSnapshotPayload extends BaseSnapshotPayload {
  conversation_id: string;
}

export type ConversationSnapshotPayload = SessionSnapshotPayload | RoomConversationSnapshotPayload;

export interface SessionLoaderOptions {
  session_key: string | null;
  load_session: (key: string) => void;
  debug_name?: string;
}

export interface ConversationStoreState {
  conversations: Conversation[];
  loading: boolean;
  error: string | null;
  sync_conversation_snapshot: (
    key: string,
    patch: Partial<Pick<Conversation, "last_activity_at" | "session_id">>,
  ) => void;
  load_conversations_from_server: () => Promise<void>;
  clear_all_conversations: () => void;
}

// ── History & Round Pagination ─────────────────────────────────────────────

export interface ConversationMessagesQuery {
  around_limit?: number | null;
  around_round_id?: string | null;
  before_round_id?: string | null;
  before_round_timestamp?: number | null;
  limit?: number;
}

export interface ApiConversationMessagePage {
  items: Message[];
  has_more: boolean;
  next_before_round_id?: string | null;
  next_before_round_timestamp?: number | null;
}

export interface ConversationMessagePage {
  items: Message[];
  has_more: boolean;
  next_before_round_id: string | null;
  next_before_round_timestamp: number | null;
}

export interface MessageDetailResponse {
  ref: string;
  kind: "tool_result";
  byte_size: number;
  content: unknown;
}

export interface ApiSessionRoundIndexItem {
  round_id: string;
  title?: string;
  timestamp?: number;
  status?: string;
  duration_ms?: number | null;
  is_live?: boolean;
  has_user_message?: boolean;
  agent_ids?: string[] | null;
}

export interface ApiSessionRoundIndex {
  items?: ApiSessionRoundIndexItem[];
}

export interface SessionRoundIndexItem {
  roundId: string;
  title: string;
  timestamp: number | null;
  status: string | null;
  durationMs: number | null;
  isLive: boolean;
  hasUserMessage: boolean;
  agentIds: string[];
}

// ── Todo & Automation Trigger ──────────────────────────────────────────────

export interface TodoItem {
  content: string;
  status: "pending" | "completed" | "in_progress";
  active_form?: string;
}

const AUTOMATION_TASK_MARKER_PATTERN = /(?:^|\n)\s*(?:-\s*)?\[(?:scheduled-task|cron):[^\]\r\n]+\]/;

/** 判断用户消息是否是自动化调度注入的内部触发。 */
export function isAutomationTriggerUserMessage(message: Message | undefined | null): boolean {
  if (!message || message.role !== "user" || typeof message.content !== "string") {
    return false;
  }
  return AUTOMATION_TASK_MARKER_PATTERN.test(message.content);
}

// ── Resident Threads & Deliverables ────────────────────────────────────────

/** 线程归属：主窗口（main）或某个项目协调者（project）。 */
export type ThreadScope =
  | { kind: "main" }
  | { kind: "project"; projectId: string };

/** 线程界面状态：生命周期叠加运行时事实，由后端推导。 */
export type ThreadStatus =
  | "queued"
  | "working"
  | "waiting_on_you"
  | "ready"
  | "idle"
  | "done"
  | "stopped";

export interface ThreadView {
  thread_id: string;
  title: string;
  status: ThreadStatus;
  created_by: "coordinator" | "user";
  /** 线程对话的 session key；主智能体不可用时缺省。 */
  session_key?: string;
  /** 线程最近一轮给用户看的回复。 */
  last_reply?: string;
  created_at: string;
  updated_at: string;
}

/** 收尾结局：done 表示办完，stopped 同时中断线程正在做的事。 */
export type ThreadOutcome = "done" | "stopped";

export interface DeliveryView {
  /** 相对 agent_id 所属 workspace 的路径。 */
  path: string;
  agent_id: string;
  delivered_at: string;
  /** 只在交付来自主窗口的后台任务时给出。 */
  thread_id?: string;
  thread_title?: string;
}

// ── Subagent Tasks ─────────────────────────────────────────────────────────

export type SubagentRuntimeKind = "nxs" | "claude" | "mixed" | "unknown";

export interface SubagentTaskCapabilities {
  observe: boolean;
  transcript: boolean;
  stop: boolean;
  send_message: boolean;
  resume: boolean;
}

export interface SubagentTask {
  task_id: string;
  session_key?: string;
  child_session_id?: string;
  agent_id?: string;
  host_agent_id?: string;
  agent_type?: string;
  description?: string;
  summary?: string;
  last_tool_name?: string;
  model?: string;
  name?: string;
  parent_task_id?: string;
  round_id?: string;
  status: string;
  task_type?: string;
  team_name?: string;
  tool_use_id?: string;
  output_file?: string;
  transcript_path?: string;
  usage?: Record<string, unknown>;
  started_at?: number;
  updated_at?: number;
  runtime_kind: SubagentRuntimeKind;
  capabilities: SubagentTaskCapabilities;
}

export interface SubagentTaskListResponse {
  runtime_kind: SubagentRuntimeKind;
  capabilities: SubagentTaskCapabilities;
  items: SubagentTask[];
}

export interface SubagentTaskMessagesResponse {
  task: SubagentTask;
  messages: Message[];
  output?: string;
}

export interface SubagentTaskActionResult {
  success: boolean;
  task_id: string;
  status: string;
}

export type SubagentTaskSource =
  | { kind: "session"; session_key: string }
  | { kind: "room"; room_id: string; conversation_id: string };
