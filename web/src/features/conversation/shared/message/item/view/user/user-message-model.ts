// INPUT: Durable user content, control-record metadata, delivery policy and timestamp.
// OUTPUT: Display content, Goal/guidance facts, time and available actions without CSS; runtime self-wake and
// host-event trigger facts, including the host run outcome folded into the divider.
// POS: User-message semantic projection; reading geometry belongs to message-reading-layout.

import { formatMessageTime } from "../../../message-content-model";
import type { Message, MessageExternalSource, UserMessage } from "@/types/conversation/message/entity";
import { HOST_RUN_OUTCOME_SUBTYPE } from "../../controller/projection/message-item-system-events";

export interface UserMessagePresentation {
  displayContent: string;
  externalSource: MessageExternalSource | null;
  goal: boolean;
  guided: boolean;
  hasContent: boolean;
  timestamp: string;
}

export function projectUserMessagePresentation(
  content: string,
  message: UserMessage,
): UserMessagePresentation {
  const goal = message.metadata?.subtype === "goal_set";
  const displayContent = goal
    ? content.replace(/^\s*\/goal(?:\s+|$)/i, "").trim()
    : content;
  return {
    displayContent,
    externalSource: message.external_source?.channel ? message.external_source : null,
    goal,
    guided: message.delivery_policy === "guide",
    hasContent: Boolean(displayContent),
    timestamp: formatMessageTime(message.timestamp),
  };
}

export type RuntimeWakeLabelKey =
  | "message.scheduled_task"
  | "message.follow_up.triggered"
  | "message.coordinator_message.triggered"
  | "message.thread_update.triggered"
  | "message.thread_message.triggered"
  | "message.runtime_wake.task_completed"
  | "message.runtime_wake.task_failed"
  | "message.runtime_wake.task_stopped"
  | "message.runtime_wake.resumed";

export type HostRunOutcomeLabelKey =
  | "message.host_run.quiet"
  | "message.host_run.failed"
  | "message.stopped";

// 宿主 run 没有回复时的结局（system 行 metadata.outcome）到分隔条后缀的完整映射；有回复时回复本身就是记录。
const HOST_RUN_OUTCOME_LABELS: Record<string, HostRunOutcomeLabelKey | undefined> = {
  failed: "message.host_run.failed",
  quiet: "message.host_run.quiet",
  stopped: "message.stopped",
};

/** 从一轮消息里读出宿主 run 的结局；它只并进触发分隔条，不作为系统事件单独渲染。 */
export function projectHostRunOutcome(messages: readonly Message[]): HostRunOutcomeLabelKey | null {
  for (const message of messages) {
    if (message.role === "system" && message.metadata?.subtype === HOST_RUN_OUTCOME_SUBTYPE) {
      return HOST_RUN_OUTCOME_LABELS[String(message.metadata.outcome ?? "")] ?? null;
    }
  }
  return null;
}

export interface RuntimeWakePresentation {
  /** 触发来源决定图标；文案由 labelKey 单独表达。 */
  source: RuntimeWakeSource;
  labelKey: RuntimeWakeLabelKey;
  /** 宿主 run 没有回复时的结局后缀（无需提醒 / 未完成 / 已停止）；运行中或有回复时为空。 */
  outcomeKey: HostRunOutcomeLabelKey | null;
  /** runtime 原文摘要、定时任务名称或跟进备注；没有证据时为空，视图不得补占位。 */
  summary: string;
  /** 线程回报所属的线程；主窗口里分隔条的标题可点开这条后台任务。 */
  threadId?: string;
  timestamp: string;
}

export type RuntimeWakeSource = "runtime_wake" | "scheduled_task" | "follow_up" | "coordinator_message" | "thread_update";

type HostEventMetadata = Record<string, unknown>;

// 常驻会话宿主事件 input_kind 到分隔条的完整映射：来源图标、文案与摘要所在的 metadata 字段。
// 线程收到的输入分三种：协调者开线程时的任务（thread_start，不显示：任务详情的标题已经说明）、协调者的补充、另一条线程的消息（from_thread_title）；
// 协调者收到的线程输入分两种：一轮的回报与线程直接捎来的话（thread_message）。
const HOST_EVENT_TRIGGERS: Record<string, {
  labelKey: RuntimeWakeLabelKey | ((metadata: HostEventMetadata) => RuntimeWakeLabelKey);
  source: RuntimeWakeSource;
  summaryKey: string;
} | undefined> = {
  coordinator_message: {
    labelKey: (metadata) => (
      metadata.from_thread_title ? "message.thread_message.triggered" : "message.coordinator_message.triggered"
    ),
    source: "coordinator_message",
    summaryKey: "coordinator_note",
  },
  follow_up: { labelKey: "message.follow_up.triggered", source: "follow_up", summaryKey: "follow_up_note" },
  scheduled_task: { labelKey: "message.scheduled_task", source: "scheduled_task", summaryKey: "task_name" },
  thread_update: {
    labelKey: (metadata) => (metadata.thread_message === "true" ? "message.thread_message.triggered" : "message.thread_update.triggered"),
    source: "thread_update",
    summaryKey: "thread_title",
  },
};

// 后台任务状态到触发文案的完整映射；未知状态统一归入“继续执行”。
const RUNTIME_WAKE_TASK_LABELS: Record<string, RuntimeWakeLabelKey> = {
  completed: "message.runtime_wake.task_completed",
  failed: "message.runtime_wake.task_failed",
  killed: "message.runtime_wake.task_stopped",
  stopped: "message.runtime_wake.task_stopped",
};

/**
 * 非用户输入的触发行不是用户气泡：runtime 自唤醒（metadata.input_kind=runtime_wake）
 * 与常驻会话宿主事件（metadata.input_kind=scheduled_task / follow_up / coordinator_message / thread_update）都返回触发事实供视图渲染为分隔条；
 * 普通用户消息返回 null。宿主事件行的正文是给模型的指令包装，只展示元数据里的名称或备注摘要。
 */
/**
 * 不显示的触发行：开线程时交来的任务包装（任务详情顶栏的标题已经说明这件事）；
 * 个人助理呈现下的 runtime 自唤醒（后台任务收尾由紧接着的回复说明）。
 */
export function isHiddenHostTrigger(message: UserMessage, personal: boolean): boolean {
  const kind = message.metadata?.input_kind;
  return (kind === "coordinator_message" && message.metadata?.thread_start === "true")
    || (personal && kind === "runtime_wake");
}

export interface ForwardedUserQuotesPresentation {
  /** 宿主逐字抄录的用户原话，每条一个气泡。 */
  quotes: string[];
  /**
   * forwarded：协调者带 quote_user 转来的原话，气泡下标「转发自主窗口 / 项目对话」；
   * task_list：用户从任务列表直接开的任务，本来就是用户发的，不加标注。
   */
  origin: "forwarded" | "task_list";
  /** 协调者在原话之外写的补充；没有或就是原话本身时为空。 */
  note: string;
}

/**
 * 协调者交给线程的输入里若附了用户原话（metadata.cited_user_messages），时间线显示用户本人的气泡，
 * 而不是把协调者的转述塞进「Nexus 的补充」分隔条；线程之间的消息与没有原话的补充返回 null，照旧走分隔条。
 */
export function projectForwardedUserQuotes(message: UserMessage): ForwardedUserQuotesPresentation | null {
  const metadata = message.metadata;
  if (metadata?.input_kind !== "coordinator_message" || metadata.from_thread_title) {
    return null;
  }
  const quotes = parseCitedUserMessages(metadata.cited_user_messages);
  if (quotes.length === 0) {
    return null;
  }
  const origin = metadata.thread_by_user === "true" ? "task_list" : "forwarded";
  const note = origin === "forwarded" && typeof metadata.coordinator_note === "string"
    ? metadata.coordinator_note.trim()
    : "";
  return { quotes, origin, note };
}

function parseCitedUserMessages(value: unknown): string[] {
  if (typeof value !== "string" || !value) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.trim() !== "")
      : [];
  } catch {
    return [];
  }
}

export function projectRuntimeWakePresentation(
  message: UserMessage,
  outcomeKey: HostRunOutcomeLabelKey | null = null,
): RuntimeWakePresentation | null {
  const metadata = message.metadata;
  const hostEvent = HOST_EVENT_TRIGGERS[String(metadata?.input_kind ?? "")];
  if (metadata && hostEvent) {
    const summary = metadata[hostEvent.summaryKey];
    const threadId = hostEvent.source === "thread_update" && typeof metadata.thread_id === "string"
      ? metadata.thread_id.trim()
      : "";
    return {
      source: hostEvent.source,
      labelKey: typeof hostEvent.labelKey === "function" ? hostEvent.labelKey(metadata) : hostEvent.labelKey,
      outcomeKey,
      summary: typeof summary === "string" ? summary.trim() : "",
      ...(threadId ? { threadId } : {}),
      timestamp: formatMessageTime(message.timestamp),
    };
  }
  if (metadata?.input_kind !== "runtime_wake") {
    return null;
  }
  const backgroundTask = metadata.trigger_kind === "background_task";
  const status = typeof metadata.task_status === "string" ? metadata.task_status : "";
  return {
    source: "runtime_wake",
    labelKey: backgroundTask
      ? RUNTIME_WAKE_TASK_LABELS[status] ?? "message.runtime_wake.task_completed"
      : "message.runtime_wake.resumed",
    outcomeKey: null,
    summary: backgroundTask ? message.content.trim() : "",
    timestamp: formatMessageTime(message.timestamp),
  };
}

export function projectAvailableUserMessageAction<Action>(
  available: boolean,
  action: Action,
): Action | undefined {
  return available ? action : undefined;
}
