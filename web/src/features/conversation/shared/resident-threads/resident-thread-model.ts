/**
 * INPUT: 后端 ThreadView 列表、线程作用域、应用事件与失败值。
 * OUTPUT: 作用域键、推送命中判定、状态徽标、面板分组、摘要首句、聚合活动点与 `thread.*` 错误文案键。
 * POS: 常驻线程（后台任务）的唯一展示派生层；面板、流内任务卡与状态圆点都从这里取规则，不各自维护映射。
 */
import { projectMutationFailure } from "@/lib/error-message";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { ThreadScope, ThreadStatus, ThreadView } from "@/types/conversation/thread";
import type { EventMessage } from "@/types/generated/protocol";

export function threadScopeKey(scope: ThreadScope): string {
  return scope.kind === "main" ? "main" : `project:${scope.projectId}`;
}

/** `resource_changed{resource: "threads", scope, project_id}` 只令同一作用域的列表失效。 */
export function isThreadsChangedEvent(event: EventMessage, scope: ThreadScope): boolean {
  if (event.event_type !== "resource_changed" || event.data.resource !== "threads") return false;
  if (scope.kind === "main") return event.data.scope === "main";
  return event.data.scope === "project" && event.data.project_id === scope.projectId;
}

export interface ThreadStatusBadge {
  labelKey: TranslationKey;
  tone: "default" | "idle" | "running" | "success" | "warning";
}

// 等用户最醒目，在跑用运行色，有结果用成功色，其余中性。
const THREAD_STATUS_BADGES: Record<ThreadStatus, ThreadStatusBadge> = {
  done: { labelKey: "thread.status_done", tone: "default" },
  idle: { labelKey: "thread.status_idle", tone: "idle" },
  queued: { labelKey: "thread.status_queued", tone: "idle" },
  ready: { labelKey: "thread.status_ready", tone: "success" },
  stopped: { labelKey: "thread.status_stopped", tone: "default" },
  waiting_on_you: { labelKey: "thread.status_waiting_on_you", tone: "warning" },
  working: { labelKey: "thread.status_working", tone: "running" },
};

export function getThreadStatusBadge(status: ThreadStatus): ThreadStatusBadge {
  return THREAD_STATUS_BADGES[status] ?? THREAD_STATUS_BADGES.idle;
}

export function isThreadClosed(status: ThreadStatus): boolean {
  return status === "done" || status === "stopped";
}

export type ThreadGroupKey = "attention" | "active" | "queued" | "closed";

export interface ThreadGroup {
  key: ThreadGroupKey;
  labelKey: TranslationKey;
  threads: ThreadView[];
}

const GROUP_OF: Record<ThreadStatus, ThreadGroupKey> = {
  done: "closed",
  idle: "active",
  queued: "queued",
  ready: "attention",
  stopped: "closed",
  waiting_on_you: "attention",
  working: "active",
};

const GROUP_ORDER: readonly { key: ThreadGroupKey; labelKey: TranslationKey }[] = [
  { key: "attention", labelKey: "thread.group_attention" },
  { key: "active", labelKey: "thread.group_active" },
  { key: "queued", labelKey: "thread.group_queued" },
  { key: "closed", labelKey: "thread.group_closed" },
];

/** 待你处理 / 进行中 / 排队中 / 已完成，组内新开的在上；空组不出现。 */
export function groupThreads(threads: readonly ThreadView[]): ThreadGroup[] {
  const ordered = [...threads].sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));
  return GROUP_ORDER
    .map(({ key, labelKey }) => ({
      key,
      labelKey,
      threads: ordered.filter((thread) => GROUP_OF[thread.status] === key),
    }))
    .filter((group) => group.threads.length > 0);
}

/** 列表只给最近回复的第一句正文：跳过 Markdown 标题，去掉列表与引用记号。 */
export function firstReplyLine(text: string | undefined): string | undefined {
  const line = text?.split("\n")
    .filter((value) => !value.trim().startsWith("#"))
    .map((value) => value.replace(/^[>*\-\s]+/, "").trim())
    .find(Boolean);
  return line || undefined;
}

export type ThreadsActivity = "waiting" | "working";

/** 入口圆点：有线程等你回复时是等待态，否则有线程在跑时是工作态，都没有则不亮。 */
export function getThreadsActivity(threads: readonly ThreadView[]): ThreadsActivity | null {
  if (threads.some((thread) => thread.status === "waiting_on_you")) return "waiting";
  if (threads.some((thread) => thread.status === "working")) return "working";
  return null;
}

const THREAD_ERROR_KEYS: Record<string, TranslationKey> = {
  "thread.invalid_input": "thread.error_invalid_input",
  "thread.limit": "thread.error_limit",
  "thread.not_found": "thread.error_not_found",
  "thread.queued": "thread.error_queued",
  "thread.scope_not_active": "thread.error_scope_not_active",
  "thread.unavailable": "thread.error_unavailable",
};

export function getThreadErrorKey(error: unknown, fallback: TranslationKey): TranslationKey {
  const { code } = projectMutationFailure(error, "");
  return (code && THREAD_ERROR_KEYS[code]) || fallback;
}
