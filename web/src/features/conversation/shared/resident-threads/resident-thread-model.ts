/**
 * INPUT: 后端 ThreadView 列表、线程作用域、应用事件与失败值。
 * OUTPUT: 作用域键、推送命中判定、状态文案、按日期分组、摘要首句、聚合活动点与 `thread.*` 错误文案键。
 * POS: 常驻线程（后台任务）的唯一展示派生层；面板、流内任务卡与状态圆点都从这里取规则，不各自维护映射。
 */
import { projectMutationFailure } from "@/lib/error-message";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { ThreadScope, ThreadStatus, ThreadView } from "@/types/conversation/conversation";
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

// 状态文案：等你回复与在跑由图标颜色区分，这里只给文字。
const THREAD_STATUS_LABELS: Record<ThreadStatus, TranslationKey> = {
  done: "thread.status_done",
  idle: "thread.status_idle",
  queued: "thread.status_queued",
  ready: "thread.status_ready",
  stopped: "thread.status_stopped",
  waiting_on_you: "thread.status_waiting_on_you",
  working: "thread.status_working",
};

export function getThreadStatusLabelKey(status: ThreadStatus): TranslationKey {
  return THREAD_STATUS_LABELS[status] ?? THREAD_STATUS_LABELS.idle;
}

export function isThreadClosed(status: ThreadStatus): boolean {
  return status === "done" || status === "stopped";
}

export type ThreadDayKey = "today" | "yesterday" | "earlier";

export interface ThreadDayGroup {
  key: ThreadDayKey;
  labelKey: TranslationKey;
  threads: ThreadView[];
}

const DAY_GROUPS: readonly { key: ThreadDayKey; labelKey: TranslationKey }[] = [
  { key: "today", labelKey: "thread.group_today" },
  { key: "yesterday", labelKey: "thread.group_yesterday" },
  { key: "earlier", labelKey: "thread.group_earlier" },
];

/** 按最近动静所在的本地日期分成今天 / 昨天 / 更早，组内最近动过的在上；空组不出现。 */
export function groupThreadsByDay(threads: readonly ThreadView[], now: number = Date.now()): ThreadDayGroup[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const todayStart = today.getTime();
  const yesterdayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime();
  const dayOf = (thread: ThreadView): ThreadDayKey => {
    const at = Date.parse(thread.updated_at);
    if (at >= todayStart) return "today";
    if (at >= yesterdayStart) return "yesterday";
    return "earlier";
  };
  const ordered = [...threads].sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at));
  return DAY_GROUPS
    .map(({ key, labelKey }) => ({ key, labelKey, threads: ordered.filter((thread) => dayOf(thread) === key) }))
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
