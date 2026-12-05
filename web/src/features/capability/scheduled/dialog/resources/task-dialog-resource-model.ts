/**
 * INPUT: Automation 表单目标、当前语言、Agent/Room 目录与统一 Session 读模型。
 * OUTPUT: 严格按 DM/Room 身份隔离、无内部 ID 显示兜底的候选、资源状态和 Room 解析。
 * POS: 定时任务弹窗所有目标与 Session 候选的唯一纯投影入口。
 */
import { buildAgentSelectionOptions } from "@/lib/agent-helpers";
import {
  getExternalSessionChannelLabel,
  getExternalSessionDisplayLabel,
} from "@/lib/conversation/external-session";
import { buildRoomSharedSessionKey, parseSessionKey } from "@/lib/conversation/session-key";
import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import { buildNamedSelectionOptions } from "@/shared/lib/selection-options";
import type { Agent, AgentSession } from "@/types/agent/agent";
import type { RoomAggregate, RoomContextAggregate, RoomRecord } from "@/types/conversation/room";

import type {
  TargetType,
  TaskDestinationOption,
  TaskDialogLabelOption,
  TaskDialogSessionOption,
  TaskFormDraft,
} from "../scheduled-task-dialog-types";
import type { DialogResource, DialogResourceStatus } from "./use-dialog-resource";

const OPEN_RESOURCE_KEY = "open";

export interface TaskDialogResourceKeys {
  agentSessions: string | null;
  agents: string | null;
  allSessions: string | null;
  roomContexts: string | null;
  rooms: string | null;
}

export interface TaskDialogSessionData {
  options: TaskDialogSessionOption[];
  status: DialogResourceStatus;
}

export interface TaskDialogRoomAgentData {
  defaultAgentId: string;
  options: TaskDialogLabelOption[];
}

function buildRoomSelectionOptions(
  rooms: readonly RoomRecord[],
  t: I18nContextValue["t"],
  directory: readonly RoomRecord[] = rooms,
) {
  const source = (room: RoomRecord) => {
    const createdAt = Date.parse(room.created_at || "");
    return { createdAt: Number.isFinite(createdAt) ? createdAt : undefined, label: room.name, value: room.id };
  };
  return buildNamedSelectionOptions(rooms.map(source), {
    fallbackLabel: t("home.untitled_room"),
    numberedLabel: (name, number) => t("common.selection_numbered", { name, number }),
  }, directory.map(source));
}

function distinguishSessionOptions(
  options: TaskDialogSessionOption[],
  t: I18nContextValue["t"],
): TaskDialogSessionOption[] {
  const labels = buildNamedSelectionOptions(options, {
    fallbackLabel: t("capability.scheduled_dialog_unnamed_session"),
    numberedLabel: (name, number) => t("common.selection_numbered", { name, number }),
  });
  return options.map((option, index) => ({ ...option, label: labels[index].label }));
}

export function buildTaskDialogResourceKeys(form: TaskFormDraft, isOpen: boolean): TaskDialogResourceKeys {
  const isAgentExec = isOpen && form.executionKind === "agent";
  return {
    agentSessions: isAgentExec && form.targetType === "agent" && form.executionMode === "existing" && form.selectedAgentId
      ? form.selectedAgentId
      : null,
    agents: isOpen ? OPEN_RESOURCE_KEY : null,
    allSessions: isAgentExec ? OPEN_RESOURCE_KEY : null,
    roomContexts: isAgentExec && form.targetType === "room" && form.selectedRoomId ? form.selectedRoomId : null,
    rooms: isAgentExec ? OPEN_RESOURCE_KEY : null,
  };
}

export function buildRoomOptions(rooms: RoomAggregate[], t: I18nContextValue["t"]): TaskDialogLabelOption[] {
  return buildRoomSelectionOptions(rooms.filter(isGroupRoom).map((item) => item.room), t);
}

export function buildExecutionRoomOptions(rooms: RoomAggregate[], t: I18nContextValue["t"]): TaskDialogLabelOption[] {
  const eligibleIds = new Set(
    rooms
      .filter((room) => isGroupRoom(room) && room.members.some((m) => m.member_type === "agent" && !m.participation_paused))
      .map((item) => item.room.id),
  );
  return buildRoomOptions(rooms, t).filter((option) => eligibleIds.has(option.value));
}

export function buildTaskDialogSessionData(
  targetType: TargetType,
  resources: { agentSessions: DialogResource<AgentSession>; roomContexts: DialogResource<RoomContextAggregate> },
  t: I18nContextValue["t"],
): TaskDialogSessionData {
  const options = targetType === "room"
    ? buildRoomSessionOptions(resources.roomContexts.items, t)
    : buildAgentSessionOptions(resources.agentSessions.items, t);
  return {
    options: distinguishSessionOptions(options, t),
    status: targetType === "room" ? resourceStatus(resources.roomContexts) : resourceStatus(resources.agentSessions),
  };
}

export function buildTaskDialogDeliverySessionData(
  form: TaskFormDraft,
  sessions: DialogResource<AgentSession>,
  t: I18nContextValue["t"],
): TaskDialogSessionData {
  if (form.replyMode !== "selected") return { options: [], status: resourceStatus(sessions) };
  const options = form.deliveryTargetType === "room"
    ? buildDeliveryRoomOptions(sessions.items, form.selectedDeliveryRoomId, t)
    : buildDeliveryAgentOptions(sessions.items, form.selectedDeliveryAgentId, t);
  return { options: distinguishSessionOptions(options, t), status: resourceStatus(sessions) };
}

export function buildExecutionRoomAgentData(
  contexts: RoomContextAggregate[],
  selectedSessionKey: string,
  agents: Agent[],
  t: I18nContextValue["t"],
): TaskDialogRoomAgentData {
  const conversationId = roomConversationId(selectedSessionKey);
  const context = contexts.find((item) => item.room.room_type === "room" && item.conversation.id === conversationId);
  if (!context) return { defaultAgentId: "", options: [] };
  const availableIds = new Set(context.sessions.map((session) => session.agent_id.trim()).filter(Boolean));
  const eligibleIds = new Set(
    context.member_agents
      .filter((agent) => availableIds.has(agent.agent_id) && !agent.room_participation_paused)
      .map((agent) => agent.agent_id),
  );
  const options = buildAgentSelectionOptions(context.member_agents, t, agents).filter((o) => eligibleIds.has(o.value));
  const defaultAgentId = context.room.host_agent_id?.trim() || "";
  return { defaultAgentId: options.some((o) => o.value === defaultAgentId) ? defaultAgentId : "", options };
}

export function buildDeliveryRoomAgentData(
  sessions: AgentSession[],
  rooms: RoomAggregate[],
  roomId: string,
  selectedSessionKey: string,
  agents: Agent[],
  t: I18nContextValue["t"],
): TaskDialogRoomAgentData {
  const normalizedRoomId = roomId.trim();
  const conversationId = roomConversationId(selectedSessionKey);
  if (!normalizedRoomId || !conversationId) return { defaultAgentId: "", options: [] };
  const seen = new Set<string>();
  const candidates: Array<{ agent_id: string }> = [];
  for (const session of sessions) {
    if (session.room_id !== normalizedRoomId || session.conversation_id !== conversationId || !isAgentSessionOfChatType(session, "group")) {
      continue;
    }
    const agentId = session.agent_id.trim();
    if (agentId && !seen.has(agentId)) {
      seen.add(agentId);
      candidates.push({ agent_id: agentId });
    }
  }
  const options = buildAgentSelectionOptions(candidates, t, agents);
  const defaultAgentId = rooms.find((room) => isGroupRoom(room) && room.room.id === normalizedRoomId)?.room.host_agent_id?.trim() || "";
  return { defaultAgentId: options.some((o) => o.value === defaultAgentId) ? defaultAgentId : "", options };
}

export function resolveTaskDialogRoomId(sessions: AgentSession[], sessionKey: string): string {
  const parsed = parseSessionKey(sessionKey.split("::executor:", 1)[0]);
  const conversationId = parsed.conversation_id || parsed.ref || "";
  if (!conversationId) return "";
  return sessions.find((session) => (
    isAgentSessionOfChatType(session, "group") && session.conversation_id === conversationId && Boolean(session.room_id)
  ))?.room_id?.trim() || "";
}

function roomConversationId(sessionKey: string): string {
  const parsed = parseSessionKey(sessionKey);
  return parsed.is_structured && parsed.kind === "room" ? (parsed.conversation_id || parsed.ref || "") : "";
}

export function resourceStatus<T>(resource: DialogResource<T>): DialogResourceStatus {
  return { error: resource.error, loading: resource.loading, retry: resource.retry };
}

function isGroupRoom(room: RoomAggregate): boolean {
  return room.room.room_type.trim().toLowerCase() === "room";
}

function normalizeSessionChatType(value: string | null): string {
  const normalized = value?.trim().toLowerCase() ?? "";
  if (!normalized || normalized === "dm") return "dm";
  return normalized === "group" || normalized === "room" ? "group" : normalized;
}

function isAgentSessionOfChatType(session: AgentSession, expectedChatType: "dm" | "group"): boolean {
  const parsed = parseSessionKey(session.session_key);
  if (!parsed.is_structured || parsed.kind !== "agent" || normalizeSessionChatType(parsed.chat_type) !== expectedChatType) {
    return false;
  }
  const stored = session.chat_type.trim();
  return !stored || normalizeSessionChatType(stored) === expectedChatType;
}

function isAvailableExternalSession(session: AgentSession): boolean {
  return !getExternalSessionChannelLabel(session.channel_type, session.session_key)
    || session.external_identity?.current_pairing === true;
}

function buildAgentSessionOption(session: AgentSession, t: I18nContextValue["t"]): TaskDialogSessionOption {
  const channelLabel = getExternalSessionDisplayLabel(session.channel_type, session.session_key, session.external_identity);
  return {
    badge: channelLabel ? `IM · ${channelLabel}` : null,
    label: session.title?.trim() || t("capability.scheduled_dialog_unnamed_session"),
    sessionKey: session.session_key,
    value: session.session_key,
  };
}

function buildAgentSessionOptions(sessions: AgentSession[], t: I18nContextValue["t"]): TaskDialogSessionOption[] {
  return sessions
    .filter((session) => isAgentSessionOfChatType(session, "dm") && isAvailableExternalSession(session))
    .map((session) => buildAgentSessionOption(session, t));
}

function isUserVisibleDeliverySession(session: AgentSession): boolean {
  const parsed = parseSessionKey(session.session_key);
  return parsed.channel !== "automation"
    && !(parsed.channel === "internal" && parsed.ref === "automation-inbox")
    && session.options.created_by !== "automation_delivery";
}

function buildDeliveryAgentOptions(sessions: AgentSession[], agentId: string, t: I18nContextValue["t"]): TaskDialogSessionOption[] {
  const normalized = agentId.trim();
  if (!normalized) return [];
  const seen = new Set<string>();
  const options: TaskDialogSessionOption[] = [];
  for (const session of sessions) {
    if (
      session.agent_id === normalized
      && isAgentSessionOfChatType(session, "dm")
      && isUserVisibleDeliverySession(session)
      && isAvailableExternalSession(session)
      && !seen.has(session.session_key)
    ) {
      seen.add(session.session_key);
      options.push(buildAgentSessionOption(session, t));
    }
  }
  return options;
}

function buildDeliveryRoomOptions(sessions: AgentSession[], roomId: string, t: I18nContextValue["t"]): TaskDialogSessionOption[] {
  const normalized = roomId.trim();
  if (!normalized) return [];
  const seen = new Set<string>();
  const options: TaskDialogSessionOption[] = [];
  for (const session of sessions) {
    const conversationId = session.conversation_id?.trim() || "";
    if (session.room_id === normalized && isAgentSessionOfChatType(session, "group") && conversationId && !seen.has(conversationId)) {
      seen.add(conversationId);
      const sharedSessionKey = buildRoomSharedSessionKey(conversationId);
      options.push({
        badge: "Room",
        label: session.title?.trim() || t("capability.scheduled_dialog_unnamed_session"),
        sessionKey: sharedSessionKey,
        value: sharedSessionKey,
      });
    }
  }
  return options;
}

function buildRoomSessionOptions(contexts: RoomContextAggregate[], t: I18nContextValue["t"]): TaskDialogSessionOption[] {
  return contexts
    .filter((context) => context.room.room_type === "room" && context.conversation.id.trim() && context.sessions.length > 0)
    .map((context) => {
      const sessionKey = buildRoomSharedSessionKey(context.conversation.id);
      return {
        badge: "Room",
        label: context.conversation.title?.trim() || t("capability.scheduled_dialog_unnamed_session"),
        sessionKey,
        value: sessionKey,
      };
    });
}

// 复用既有可投递会话资格，按父对象分组；Room 仍使用共享会话身份。
export function buildTaskDestinations(
  sessions: AgentSession[],
  agents: TaskDialogLabelOption[],
  rooms: TaskDialogLabelOption[],
  t: I18nContextValue["t"],
): TaskDestinationOption[] {
  return [
    ...agents.flatMap((agent) => distinguishSessionOptions(buildDeliveryAgentOptions(sessions, agent.value, t), t)
      .map((option) => ({ ...option, agentId: agent.value, group: agent.label, roomId: "", targetType: "agent" as const }))),
    ...rooms.flatMap((room) => distinguishSessionOptions(buildDeliveryRoomOptions(sessions, room.value, t), t)
      .map((option) => ({ ...option, agentId: "", group: room.label, roomId: room.value, targetType: "room" as const }))),
  ];
}

// 与创建时的权限快照保持相同优先级；资源未就绪时不猜测权限。
export function resolveTaskInheritedPermission(
  form: TaskFormDraft,
  agents: DialogResource<Agent>,
  agentSessions: DialogResource<AgentSession>,
  roomContexts: DialogResource<RoomContextAggregate>,
  defaultAgentId: string,
): string | null {
  if (agents.loading || agents.error) return null;
  const agent = agents.items.find((item) => item.agent_id === (form.selectedAgentId || defaultAgentId));
  if (!agent) return null;
  let sessionMode: unknown;
  if (form.targetType === "room") {
    if (roomContexts.loading || roomContexts.error) return null;
    const context = roomContexts.items.find((item) => item.conversation.id === roomConversationId(form.selectedSessionKey));
    if (!context) return null;
    const sessions = context.sessions.filter((item) => item.agent_id === agent.agent_id);
    sessionMode = (sessions.find((item) => item.is_primary) ?? sessions[0])?.options.permission_mode;
  } else if (form.executionMode === "existing") {
    if (agentSessions.loading || agentSessions.error) return null;
    const session = agentSessions.items.find((item) => item.session_key === form.selectedSessionKey);
    if (!session) return null;
    sessionMode = session.options.permission_mode;
  }
  return (typeof sessionMode === "string" ? sessionMode.trim() : "") || agent.options.permission_mode?.trim() || "default";
}
