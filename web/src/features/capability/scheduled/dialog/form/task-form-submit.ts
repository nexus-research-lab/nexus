import { isExternalSessionChannel } from "@/lib/conversation/external-session";
import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import type {
  CreateScheduledTaskParams,
  ScheduledTaskDeliveryTarget,
  ScheduledTaskSchedule,
  ScheduledTaskSessionTarget,
} from "@/types/capability/scheduled-task/task";

import {
  buildDailyCronExpression,
  buildMonthlyCronExpression,
  isStandardCronExpression,
  toIntervalSeconds,
  zonedDateTimeToEpochMs,
} from "../schedule/task-schedule-time";
import type {
  TaskDialogSessionOption,
  TaskFormDraft,
  TaskScheduleDraft,
} from "../scheduled-task-dialog-types";

type Translate = I18nContextValue["t"];

export interface TaskDialogSubmitContext {
  defaultDeliveryRoomAgentId: string;
  defaultExecutionRoomAgentId: string;
  form: TaskFormDraft;
  schedule: TaskScheduleDraft;
  selectedReplySession: TaskDialogSessionOption | null;
  selectedSession: TaskDialogSessionOption | null;
}

const resolveExecutionRoomAgentId = (c: TaskDialogSubmitContext) => (
  c.form.selectedAgentId.trim() || c.defaultExecutionRoomAgentId.trim()
);
const resolveDeliveryRoomAgentId = (c: TaskDialogSubmitContext) => (
  c.form.selectedDeliveryPresenterAgentId.trim() || c.defaultDeliveryRoomAgentId.trim()
);
const resolveTimezone = (schedule: TaskScheduleDraft) => schedule.timezone.trim() || "Asia/Shanghai";

export function buildSchedule(schedule: TaskScheduleDraft, t: Translate): ScheduledTaskSchedule {
  const timezone = resolveTimezone(schedule);
  if (schedule.kind === "every") {
    const intervalSeconds = toIntervalSeconds(schedule.everyValue, schedule.everyUnit);
    if (intervalSeconds === null) throw new Error(t("capability.scheduled_dialog_validation_interval"));
    return { interval_seconds: intervalSeconds, kind: "every", timezone };
  }
  if (schedule.kind === "cron") {
    if (schedule.selectedWeekdays.length === 0) throw new Error(t("capability.scheduled_dialog_validation_weekday"));
    const cronExpression = buildDailyCronExpression(schedule.dailyTime, schedule.selectedWeekdays);
    if (!cronExpression) throw new Error(t("capability.scheduled_dialog_validation_daily_time"));
    return { cron_expression: cronExpression, kind: "cron", timezone };
  }
  if (schedule.kind === "monthly") {
    const cronExpression = buildMonthlyCronExpression(schedule.dailyTime, schedule.monthlyDay);
    if (!cronExpression) throw new Error(t("capability.scheduled_dialog_validation_monthly"));
    return { cron_expression: cronExpression, kind: "cron", timezone };
  }
  if (schedule.kind === "custom") {
    const cronExpression = schedule.cronExpression.trim();
    if (!isStandardCronExpression(cronExpression)) throw new Error(t("capability.scheduled_dialog_validation_cron"));
    return { cron_expression: cronExpression, kind: "cron", timezone };
  }
  return { kind: "at", run_at: schedule.runAt.trim(), timezone };
}

export function getTaskDialogValidationError(context: TaskDialogSubmitContext, t: Translate): string | null {
  const { form, schedule, selectedReplySession, selectedSession } = context;
  if (!form.instruction.trim()) return t("capability.scheduled_dialog_validation_instruction");
  if (form.executionKind === "script" || form.targetType === "agent") {
    if (!form.selectedAgentId.trim()) return t("capability.scheduled_dialog_validation_agent");
  } else if (!form.selectedRoomId.trim()) {
    return t("capability.scheduled_dialog_validation_room");
  }
  if (form.executionKind !== "script") {
    if ((form.targetType === "room" || form.executionMode === "existing") && !selectedSession) {
      return t("capability.scheduled_dialog_validation_session");
    }
    if (form.targetType === "room" && !resolveExecutionRoomAgentId(context)) {
      return t("capability.scheduled_dialog_validation_member");
    }
    if (form.executionMode === "dedicated" && !form.dedicatedSessionKey.trim()) {
      return t("capability.scheduled_dialog_validation_dedicated");
    }
  }
  if (schedule.kind === "at") {
    const runAtEpoch = zonedDateTimeToEpochMs(schedule.runAt, resolveTimezone(schedule));
    if (runAtEpoch === null) return t("capability.scheduled_dialog_validation_run_at");
    if (runAtEpoch <= Date.now()) return t("capability.scheduled_dialog_validation_run_at_future");
  } else {
    try {
      buildSchedule(schedule, t);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }
  if (form.expiresAt.trim()) {
    const expiresAt = zonedDateTimeToEpochMs(form.expiresAt, resolveTimezone(schedule));
    if (expiresAt === null) return t("capability.scheduled_dialog_validation_expiration");
    if (expiresAt <= Date.now()) return t("capability.scheduled_dialog_validation_expiration_future");
  }
  if (form.executionKind === "script") return null;
  if (form.executionMode === "main" && form.replyMode !== "none") {
    return t("capability.scheduled_dialog_validation_main_delivery");
  }
  if (form.replyMode === "selected") {
    if (!selectedReplySession) return t("capability.scheduled_dialog_validation_reply_session");
    if (form.deliveryTargetType === "agent" && !form.selectedDeliveryAgentId.trim()) {
      return t("capability.scheduled_dialog_validation_delivery_agent");
    }
    if (form.deliveryTargetType === "room" && !form.selectedDeliveryRoomId.trim()) {
      return t("capability.scheduled_dialog_validation_delivery_room");
    }
    if (form.deliveryTargetType === "room" && !resolveDeliveryRoomAgentId(context)) {
      return t("capability.scheduled_dialog_validation_delivery_room_agent");
    }
  }
  return null;
}

function buildSessionTarget(context: TaskDialogSubmitContext, t: Translate): ScheduledTaskSessionTarget {
  const { form, selectedSession } = context;
  if (form.targetType === "room" || form.executionMode === "existing") {
    if (!selectedSession) {
      throw new Error(t(form.targetType === "room"
        ? "capability.scheduled_dialog_validation_member"
        : "capability.scheduled_dialog_validation_session"));
    }
    return { bound_session_key: selectedSession.sessionKey, kind: "bound" };
  }
  if (form.executionMode === "dedicated") {
    return { kind: "named", named_session_key: form.dedicatedSessionKey.trim() };
  }
  return { kind: form.executionMode === "main" ? "main" : "isolated" };
}

function buildDelivery(context: TaskDialogSubmitContext, t: Translate): ScheduledTaskDeliveryTarget {
  const { form, selectedReplySession } = context;
  if (form.replyMode === "none" || form.executionMode === "main") return { mode: "none" };
  if (!selectedReplySession) throw new Error(t("capability.scheduled_dialog_validation_reply_session"));
  const sessionKey = selectedReplySession.sessionKey;
  if (isExternalSessionChannel(null, sessionKey)) return { mode: "last", session_key: sessionKey };
  const roomAgentId = form.deliveryTargetType === "room" ? resolveDeliveryRoomAgentId(context) : "";
  return {
    agent_id: roomAgentId || undefined,
    channel: sessionKey.includes(":internal:") ? "internal" : "websocket",
    mode: "explicit",
    session_key: sessionKey,
    to: sessionKey,
  };
}

export function buildScheduledTaskPayload(context: TaskDialogSubmitContext, t: Translate): CreateScheduledTaskParams {
  const { form, schedule } = context;
  let expiresAt: string | undefined;
  if (form.expiresAt.trim()) {
    const epochMs = zonedDateTimeToEpochMs(form.expiresAt, resolveTimezone(schedule));
    if (epochMs === null) throw new Error(t("capability.scheduled_dialog_validation_expiration"));
    expiresAt = new Date(epochMs).toISOString();
  }
  const agentId = form.executionKind === "script" || form.targetType === "agent"
    ? form.selectedAgentId.trim()
    : resolveExecutionRoomAgentId(context);
  if (form.executionKind !== "script" && form.targetType === "room" && !agentId) {
    throw new Error(t("capability.scheduled_dialog_validation_member"));
  }
  return {
    agent_id: agentId,
    delivery: buildDelivery(context, t),
    enabled: form.enabled,
    execution_kind: "agent",
    expires_at: expiresAt,
    instruction: form.instruction.trim(),
    name: form.taskName.trim() || form.instruction.trim().replace(/\s+/g, " ").slice(0, 40),
    permission_mode: form.permissionMode === "copy" ? undefined : form.permissionMode,
    schedule: buildSchedule(schedule, t),
    session_target: buildSessionTarget(context, t),
  };
}
