import { buildRoomSharedSessionKey, parseSessionKey } from "@/lib/conversation/session-key";
import type { ScheduledTaskItem } from "@/types/capability/scheduled-task/task";

import { createDefaultTaskSchedule, getDefaultTimezone } from "../schedule/task-schedule-model";
import {
  isoToZonedLocalInput,
  parseDailyCronExpression,
  parseMonthlyCronExpression,
} from "../schedule/task-schedule-time";
import type {
  ExecutionMode,
  TaskDialogCreatePreset,
  TaskDialogInitialState,
  TaskFormDraft,
  TaskScheduleDraft,
} from "../scheduled-task-dialog-types";

const SESSION_TARGET_MODES: Record<ScheduledTaskItem["session_target"]["kind"], ExecutionMode> = {
  bound: "existing",
  isolated: "temporary",
  main: "main",
  named: "dedicated",
};

const INTERVAL_RULES: ReadonlyArray<{ divisor: number; unit: TaskScheduleDraft["everyUnit"] }> = [
  { divisor: 3600, unit: "hours" },
  { divisor: 60, unit: "minutes" },
  { divisor: 1, unit: "seconds" },
];

function buildRoomSharedSelection(sessionKey: string): string {
  const parsed = parseSessionKey(sessionKey);
  if (parsed.kind === "agent" && parsed.ref) return buildRoomSharedSessionKey(parsed.ref);
  return parsed.kind === "room" ? sessionKey : "";
}

function needsSessionRebind(task: ScheduledTaskItem, issue: "delivery" | "execution"): boolean {
  if (task.session_binding_state !== "rebind_required") return false;
  const issues = task.session_binding_issues ?? [];
  return issues.length === 0 || issues.includes(issue);
}

function buildTaskSchedule(task: ScheduledTaskItem): TaskScheduleDraft {
  const timezone = task.schedule.timezone?.trim() || getDefaultTimezone();
  const defaults = createDefaultTaskSchedule(new Date(), timezone);
  if (task.schedule.kind === "cron") {
    const expression = task.schedule.cron_expression;
    const daily = parseDailyCronExpression(expression);
    if (daily) return { ...defaults, dailyTime: daily.dailyTime, kind: "cron", selectedWeekdays: daily.selectedWeekdays };
    const monthly = parseMonthlyCronExpression(expression);
    if (monthly) return { ...defaults, dailyTime: monthly.dailyTime, kind: "monthly", monthlyDay: monthly.monthlyDay };
    return { ...defaults, cronExpression: expression, kind: "custom" };
  }
  if (task.schedule.kind === "at") {
    return {
      ...defaults,
      kind: "at",
      runAt: isoToZonedLocalInput(task.schedule.run_at, timezone) || task.schedule.run_at.replace("Z", "").slice(0, 19),
    };
  }
  const { interval_seconds: seconds } = task.schedule;
  const rule = INTERVAL_RULES.find(({ divisor }) => seconds % divisor === 0) ?? INTERVAL_RULES[INTERVAL_RULES.length - 1];
  return { ...defaults, everyUnit: rule.unit, everyValue: String(seconds / rule.divisor), kind: "every" };
}

export function buildDefaultTaskDialogInitialState(
  agentId: string,
  preset?: TaskDialogCreatePreset | null,
): TaskDialogInitialState {
  const schedule = createDefaultTaskSchedule();
  return {
    form: {
      dedicatedSessionKey: "",
      deliveryTargetType: "agent",
      enabled: true,
      executionKind: "agent",
      executionMode: "temporary",
      expiresAt: "",
      instruction: preset?.instruction ?? "",
      permissionMode: "copy",
      replyMode: "selected",
      selectedAgentId: agentId,
      selectedDeliveryAgentId: agentId,
      selectedDeliveryPresenterAgentId: "",
      selectedDeliveryRoomId: "",
      selectedReplySessionKey: "",
      selectedRoomId: "",
      selectedSessionKey: "",
      targetType: "agent",
      taskName: preset?.taskName ?? "",
    },
    schedule: preset
      ? { ...schedule, dailyTime: preset.dailyTime, kind: "cron", selectedWeekdays: preset.selectedWeekdays }
      : schedule,
  };
}

export function buildTaskDialogInitialState(task: ScheduledTaskItem): TaskDialogInitialState {
  const schedule = buildTaskSchedule(task);
  const isScript = task.execution_kind === "script";
  const boundKey = task.session_target.kind === "bound" ? task.session_target.bound_session_key : "";
  const isRoomTarget = !isScript && parseSessionKey(boundKey).kind === "room";

  const rawDelivery = task.delivery.session_key?.trim()
    || (task.delivery.mode === "explicit" ? task.delivery.to?.trim() || "" : "");
  const parsedDelivery = parseSessionKey(rawDelivery);
  const isLegacyInbox = parsedDelivery.kind === "agent"
    && parsedDelivery.channel === "internal"
    && parsedDelivery.ref === "automation-inbox";
  const resolvedDeliveryKey = !isScript && parsedDelivery.is_structured && !isLegacyInbox ? rawDelivery : "";
  const isRoomDelivery = !isScript && parsedDelivery.kind === "room";

  const form: TaskFormDraft = {
    dedicatedSessionKey: !isScript && !isRoomTarget && task.session_target.kind === "named"
      ? task.session_target.named_session_key
      : "",
    deliveryTargetType: isRoomDelivery ? "room" : "agent",
    enabled: task.enabled,
    executionKind: isScript ? "script" : "agent",
    executionMode: isScript ? "temporary" : isRoomTarget ? "existing" : SESSION_TARGET_MODES[task.session_target.kind],
    expiresAt: task.expires_at === null
      ? ""
      : isoToZonedLocalInput(new Date(task.expires_at).toISOString(), schedule.timezone) ?? "",
    instruction: task.instruction,
    permissionMode: task.permission_mode ?? "default",
    replyMode: isScript || task.delivery.mode === "none" ? "none" : "selected",
    // Source 记录不可变 provenance；重绑 Agent 后必须回显 task.agent_id。
    selectedAgentId: task.agent_id,
    selectedDeliveryAgentId: isScript || isRoomDelivery ? "" : (parsedDelivery.agent_id || task.agent_id),
    selectedDeliveryPresenterAgentId: isRoomDelivery ? (task.delivery.agent_id?.trim() || "") : "",
    selectedDeliveryRoomId: "",
    selectedReplySessionKey: needsSessionRebind(task, "delivery") ? "" : resolvedDeliveryKey,
    selectedRoomId: "",
    selectedSessionKey: isScript || needsSessionRebind(task, "execution")
      ? ""
      : isRoomTarget ? buildRoomSharedSelection(boundKey) : boundKey,
    targetType: isRoomTarget ? "room" : "agent",
    taskName: task.name,
  };
  return { form, schedule };
}
