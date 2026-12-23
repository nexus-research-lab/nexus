/**
 * useAgentConversation Hook 类型定义
 *
 * [INPUT]: 依赖会话消息和权限协议
 * [OUTPUT]: 对外提供实际消费的 UseAgentConversationOptions、带可靠性快照的 UseAgentConversationReturn、独立 set_goal 控制参数、Room execution/handoff/精确停止易失锚点、execution invalidation payload 与历史窗口解析状态；不重复声明会话 Store 快照
 * [POS]: types 模块的对话交互类型
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */

import type { MessageAttachment } from '@/types/conversation/message/attachment';
import type {
  AssistantMessageStatus,
  Message,
} from '@/types/conversation/message/entity';
import { PendingPermission, PermissionDecisionPayload } from '@/types/conversation/interaction/permission';
import type {
  CommandCatalogData,
  ContextUsageData,
} from '@/types/generated/protocol';
import { WebSocketState } from '@/types/system/websocket';
import type { ConversationReliabilitySnapshot } from '@/types/agent/agent-conversation-reliability';

export type AgentConversationChatType = 'dm' | 'group';
export type AgentConversationRuntimePhase =
  | 'idle'
  | 'sending'
  | 'running'
  | 'streaming'
  | 'compacting'
  | 'awaiting_permission';

export type AgentConversationRuntimeStatus = 'compacting' | null;

/** Room Agent 尚未落成消息的运行态占位，不属于持久化消息协议。 */
export interface RoomPendingAgentSlotState {
  agent_id: string;
  agent_round_id: string;
  handoff_id?: string;
  hidden_from_user?: boolean;
  source?: InputQueueSource;
  msg_id: string;
  round_id: string;
  status: AssistantMessageStatus;
  timestamp: number;
  index?: number;
}

/**
 * Room 单次 Agent 执行在当前 Session 内的展示顺序锚点。
 *
 * permission 决策成功后会先进入 acknowledged；在 slot / message / terminal
 * 证据接棒前，它只维持 execution shell，不再代表可响应权限。实时首见顺序
 * 默认不可变，但持久 message 的显式 display_order 可在快照回填时纠正该锚点；
 * 订阅恢复的权威 pending snapshot 会把其中缺失的非终态锚点中性收口。
 */
export interface RoomAgentExecutionState {
  agent_id: string;
  agent_round_id: string;
  display_order: number;
  first_seen_at: number;
  handoff_id?: string;
  hidden_from_user?: boolean;
  phase: "pending_permission" | "acknowledged" | "active" | "terminal";
  round_id: string;
  status: AssistantMessageStatus;
}

export interface AgentConversationIdentity {
  session_key: string | null;
  agent_id?: string | null;
  room_id?: string | null;
  conversation_id?: string | null;
  room_session_id?: string | null;
  chat_type: AgentConversationChatType;
}

export interface UseAgentConversationOptions {
  ws_url?: string;
  identity?: AgentConversationIdentity | null;
  on_error?: (error: Error) => void;
  /** Called when a room-level WS event arrives for member or room changes. */
  on_room_event?: (eventType: string, data: RoomEventPayload) => void;
}

/** 读者在驻留窗口中的位置；窗口超出预算时围绕它淘汰。 */
export interface HistoryReadingPosition {
  /** 优先让出的一端：head 为最旧，tail 为最新。 */
  evict: "head" | "tail";
  /** 视口内的 round；它们与两侧紧邻的一轮不会被淘汰。 */
  roundIds: readonly string[];
}

/** 一次窗口扩展的结果；null 表示没有提交（失败、取消或无需请求）。 */
export type HistoryWindowExtension = {
  /**
   * 阅读位置不变时再请求也不会有进展的窗口端：这一端没能向外扩展，
   * 或刚为对侧的扩展让出了内容。
   */
  settledEdges: ReadonlyArray<"newer" | "older">;
} | null;

export interface UseAgentConversationReturn {
  messages: Message[];
  session_key: string | null;
  ws_state: WebSocketState;
  is_loading: boolean;
  live_round_ids: string[];
  is_session_loading: boolean;
  is_history_loading: boolean;
  has_more_history: boolean;
  /** 驻留窗口与实时尾部之间断点前的最后一个 round；null 表示窗口连到最新。 */
  history_gap_after_round_id: string | null;
  resolved_history_round_ids: string[];
  runtime_phase: AgentConversationRuntimePhase;
  reliability: ConversationReliabilitySnapshot;
  pending_agent_slots: RoomPendingAgentSlotState[];
  room_agent_execution_states: RoomAgentExecutionState[];
  /** 已发送且尚未被 terminal event 或 interrupt_ack 收口的精确停止目标。 */
  stopping_agent_round_ids: string[];
  input_queue_items: InputQueueItem[];
  command_catalog: CommandCatalogData;
  context_usage: ContextUsageData | null;
  context_usage_by_agent: Readonly<Record<string, ContextUsageData>>;
  send_message: (
    content: string,
    options?: AgentConversationSendOptions,
  ) => Promise<void>;
  set_goal: (
    objective: string,
    options?: AgentConversationGoalOptions,
  ) => Promise<void>;
  rewrite_last_user_message: (
    targetRoundId: string,
    content: string,
  ) => Promise<void>;
  enqueue_input_queue_message: (
    content: string,
    deliveryPolicy?: AgentConversationDeliveryPolicy,
    attachments?: MessageAttachment[],
    targetAgentIDs?: string[],
    /** 发出即在对话里显示本地用户行，等服务端用户行带同一 client_message_id 原位收口。 */
    optimistic?: boolean,
    onPrepared?: (messageId: string) => void,
  ) => Promise<void>;
  guide_input_queue_message: (itemId: string) => Promise<void>;
  bind_session_key: (key: string | null) => void;
  start_session: () => void;
  load_session: (key: string) => Promise<void>;
  /** 把窗口向更早的一侧扩展一页。 */
  load_older_messages: () => Promise<HistoryWindowExtension>;
  /** 断点存在时把窗口向更新的一侧扩展一页。 */
  load_newer_messages: () => Promise<HistoryWindowExtension>;
  /** 丢弃脱离最新的旧窗口并重新接上最新一页。 */
  return_to_latest_messages: () => Promise<HistoryWindowExtension>;
  /** 围绕目标 round 重建驻留窗口，供导航跳转使用。 */
  load_round_window: (roundId: string) => Promise<boolean>;
  /** 声明读者当前的阅读位置，供窗口淘汰使用。 */
  set_history_reading_position: (position: HistoryReadingPosition) => void;
  clear_session: () => void;
  reset_session: () => void;
  stop_generation: (agentRoundId?: string) => void;
  pending_permissions: PendingPermission[];
  send_permission_response: (payload: PermissionDecisionPayload) => boolean;
}

export type AgentConversationDeliveryPolicy = 'queue' | 'guide' | 'interrupt' | 'auto';
export type AgentConversationDefaultDeliveryPolicy = 'queue' | 'interrupt';

export type InputQueueScope = 'dm' | 'room';
export type InputQueueSource = 'host_recovery' | 'user' | 'agent_public_mention' | 'agent_room_directed_message';
export type RoomWakePolicy = 'none' | 'immediate' | 'delayed';
export type RoomReplyRouteMode = 'public' | 'private' | 'none';

export interface RoomReplyRoute {
  mode: RoomReplyRouteMode;
  recipients?: string[];
  wake_policy?: RoomWakePolicy;
  next_reply_route?: RoomReplyRoute;
}

export interface InputQueueItem {
  dispatch_paused?: boolean;
  dispatch_pending?: boolean;
  recovery_execution_id?: string;
  id: string;
  scope: InputQueueScope;
  session_key: string;
  room_id?: string;
  conversation_id?: string;
  agent_id?: string;
  agent_round_id?: string;
  client_message_id?: string;
  source_agent_id?: string;
  source_message_id?: string;
  handoff_id?: string;
  target_agent_ids?: string[];
  source: InputQueueSource;
  content: string;
  attachments?: MessageAttachment[];
  delivery_policy: AgentConversationDeliveryPolicy;
  owner_user_id?: string;
  root_round_id?: string;
  hop_index?: number;
  reply_route?: RoomReplyRoute;
  created_at: number;
  updated_at: number;
}

export interface InputQueueEventPayload {
  scope: InputQueueScope;
  items: InputQueueItem[];
}

export interface AgentConversationSendOptions {
  /** Local correlation only. Never serialized into chat. */
  onPrepared?: (messageId: string) => void;
  delivery_policy?: AgentConversationDeliveryPolicy;
  attachments?: MessageAttachment[];
  /** Composer 已选中的 Room 目标；服务端仍会再次校验当前成员归属。 */
  target_agent_ids?: string[];
}

export interface AgentConversationGoalOptions {
  metadata?: Record<string, unknown>;
  replace_existing?: boolean;
  /** Room Goal 的负责人候选；服务端仍会按当前 Room membership 重新验证。 */
  target_agent_ids?: string[];
  token_budget?: number | null;
}

export interface RoomEventPayload {
  room_id?: string;
  conversation_id?: string;
  agent_id?: string;
  execution_id?: string;
  version?: number;
  paused?: boolean;
  agent_name?: string;
  message_id?: string;
  event_kind?: "created" | "wake_scheduled" | "wake_started" | "wake_queued";
  source_agent_id?: string;
  target_agent_id?: string;
  recipients?: string[];
  reply_route?: RoomReplyRoute;
  wake_policy?: RoomWakePolicy;
  delay_seconds?: number;
  content_chars?: number;
  content?: string;
  correlation_id?: string;
  round_id?: string;
  last_message_id?: string;
  last_message_timestamp?: number;
  last_seen_room_seq?: number;
  latest_room_seq?: number;
  buffer_start_room_seq?: number | null;
}
