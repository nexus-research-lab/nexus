// INPUT: Room/Conversation 目录、已订阅的主智能体身份、活动状态与主窗口后台任务的聚合状态。
// OUTPUT: 主智能体禁删且优先置顶（活动点合并主窗口自身与后台任务，等你优先于在跑），其余聊天按最新活动排序；摘要复用消息协议清理。
// POS: 聊天目录纯投影，不按名称猜测系统身份。
import { stripRoomControlMarkers } from "@/features/conversation/shared/message/message-content-model";
import { getDefaultAgentId } from "@/config/runtime-options";
import type { TeamRoomView } from "@/lib/api/conversation/team-api";
import { isExternalSessionChannel } from "@/lib/conversation/external-session";
import type { Locale } from "@/shared/i18n/messages";
import type {
  LauncherAgentSummary,
  LauncherConversationSummary,
  LauncherRoomMemberSummary,
  LauncherRoomSummary,
} from "@/types/app/launcher";

import type { RoomActivityStatus } from "../room-activity-resource";
import { getIntlLocale } from "@/shared/i18n/locale-settings";

export interface SidebarConversationItem {
  id: string;
  isPinned: boolean;
  kind: "room" | "dm" | "team";
  title: string;
  summary: string;
  timeLabel: string;
  members: LauncherRoomMemberSummary[];
  avatar?: string | null;
  roomId?: string;
  routeRoomId?: string;
  conversationId?: string;
  sessionKey?: string;
  agentId?: string;
  directUserId?: string;
  lastActivityAt: number;
  messageCount: number;
  notificationKey?: string | null;
  activityStatus: RoomActivityStatus | null;
  unreadConversationId?: string | null;
  unreadCount?: number;
  unreadTargetKey?: string | null;
  canDelete: boolean;
}

interface ConversationProjectionContext {
  mainAgentId: string;
  mainThreadsActivity: RoomActivityStatus | null;
  roomActivity: ReadonlyMap<string, RoomActivityStatus>;
  agentById: Map<string, LauncherAgentSummary>;
  latestByRoomId: Map<string, LauncherConversationSummary>;
  locale: Locale;
  untitledRoomLabel: string;
}

export function buildConversationItems({
  agents,
  conversations,
  locale = "zh",
  rooms,
  untitledRoomLabel,
  roomActivity = EMPTY_ROOM_ACTIVITY,
  mainAgentId = getDefaultAgentId(),
  mainThreadsActivity = null,
}: {
  agents: LauncherAgentSummary[];
  conversations: LauncherConversationSummary[];
  locale?: Locale;
  rooms: LauncherRoomSummary[];
  untitledRoomLabel: string;
  mainAgentId?: string;
  roomActivity?: ReadonlyMap<string, RoomActivityStatus>;
  /** 主窗口后台任务的聚合状态；主窗口本身空闲时点亮固定的 Nexus 行。 */
  mainThreadsActivity?: RoomActivityStatus | null;
}): SidebarConversationItem[] {
  const context: ConversationProjectionContext = {
    roomActivity,
    mainAgentId,
    mainThreadsActivity,
    agentById: new Map(agents.map((agent) => [agent.id, agent])),
    latestByRoomId: buildLatestConversationByRoomId(conversations),
    locale,
    untitledRoomLabel,
  };
  const items = rooms
    .map((room) => projectConversationItem(room, context))
    .filter((item): item is SidebarConversationItem => item !== null);

  return sortConversationItems(items, locale);
}

export function sortConversationItems(
  items: SidebarConversationItem[],
  locale: Locale,
): SidebarConversationItem[] {
  return [...items].sort((left, right) => {
    if (left.isPinned !== right.isPinned) {
      return left.isPinned ? -1 : 1;
    }
    if (left.lastActivityAt !== right.lastActivityAt) {
      return right.lastActivityAt - left.lastActivityAt;
    }
    return left.title.localeCompare(right.title, getIntlLocale(locale));
  });
}

export function buildTeamConversationItem({
  fallbackTitle,
  locale,
  summary,
  team,
}: {
  fallbackTitle: string;
  locale: Locale;
  summary: string;
  team: TeamRoomView;
}): SidebarConversationItem {
  const lastActivityAt = toTimestamp(team.conversation.last_activity_at);
  return {
    activityStatus: null,
    avatar: team.room.avatar || null,
    canDelete: Boolean(team.room.direct_user_id),
    conversationId: team.conversation.id,
    id: `team:${team.conversation.id}`,
    isPinned: false,
    kind: "team",
    unreadCount: team.unread_count ?? 0,
    directUserId: team.room.direct_user_id,
    lastActivityAt,
    members: [],
    messageCount: team.conversation.high_water_message_seq,
    roomId: team.room.id,
    summary,
    timeLabel: formatSidebarTime(lastActivityAt, locale),
    title: team.room.name || fallbackTitle,
  };
}

function isMainAgentDmRoom(room: LauncherRoomSummary, mainAgentId: string): boolean {
  return room.room_type === "dm" && Boolean(
    mainAgentId && room.dm_target_agent_id?.trim() === mainAgentId.trim(),
  );
}

function projectConversationItem(
  room: LauncherRoomSummary,
  context: ConversationProjectionContext,
): SidebarConversationItem | null {
  const latest = context.latestByRoomId.get(room.id);
  if (!latest) {
    return null;
  }
  const isDm = room.room_type === "dm";
  const isPinned = isMainAgentDmRoom(room, context.mainAgentId);
  const dmAgent = room.dm_target_agent_id
    ? context.agentById.get(room.dm_target_agent_id)
    : undefined;
  const lastActivityAt = toTimestamp(latest.last_activity);
  const title = resolveConversationTitle(room, dmAgent, context.untitledRoomLabel);

  return {
    agentId: room.dm_target_agent_id,
    avatar: room.avatar,
    canDelete: !isPinned,
    conversationId: latest.conversation_id,
    id: room.id,
    isPinned,
    kind: isDm ? "dm" : "room",
    lastActivityAt,
    members: resolveConversationMembers(room, dmAgent),
    messageCount: latest.message_count ?? 0,
    roomId: room.id,
    routeRoomId: room.id,
    activityStatus: mergeActivity(context.roomActivity.get(room.id) ?? null, isPinned ? context.mainThreadsActivity : null),
    sessionKey: latest.session_key,
    summary: stripRoomControlMarkers(latest.last_reply_preview ?? ""),
    timeLabel: formatSidebarTime(lastActivityAt, context.locale),
    title,
  };
}

// 主窗口自己在跑时，后台任务等你回复的蓝点不能被盖住：等你优先于在跑。
function mergeActivity(
  room: RoomActivityStatus | null,
  threads: RoomActivityStatus | null,
): RoomActivityStatus | null {
  if (room === "waiting" || threads === "waiting") return "waiting";
  return room ?? threads;
}

function buildLatestConversationByRoomId(
  conversations: LauncherConversationSummary[],
): Map<string, LauncherConversationSummary> {
  const latestByRoomId = new Map<string, LauncherConversationSummary>();
  for (const conversation of conversations) {
    if (!conversation.room_id
      || isExternalSessionChannel(conversation.channel_type, conversation.session_key)) {
      continue;
    }
    const current = latestByRoomId.get(conversation.room_id);
    if (!current || toTimestamp(conversation.last_activity) > toTimestamp(current.last_activity)) {
      latestByRoomId.set(conversation.room_id, conversation);
    }
  }
  return latestByRoomId;
}

function resolveConversationMembers(
  room: LauncherRoomSummary,
  dmAgent?: LauncherAgentSummary,
): LauncherRoomMemberSummary[] {
  if (room.room_type !== "dm") {
    return room.members ?? [];
  }
  return dmAgent
    ? [{ id: dmAgent.id, name: dmAgent.name, avatar: dmAgent.avatar }]
    : room.members ?? [];
}

function resolveConversationTitle(
  room: LauncherRoomSummary,
  dmAgent: LauncherAgentSummary | undefined,
  untitledRoomLabel: string,
): string {
  if (room.room_type === "dm") {
    return dmAgent?.name
      ?? room.members?.[0]?.name
      ?? room.name?.trim()
      ?? "DM";
  }
  return room.name?.trim() || untitledRoomLabel;
}

function toTimestamp(value?: string | null): number {
  if (!value) {
    return 0;
  }
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function formatSidebarTime(timestamp: number, locale: Locale): string {
  if (!timestamp) {
    return "";
  }
  const date = new Date(timestamp);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const itemDayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDelta = Math.floor((todayStart - itemDayStart) / 86_400_000);
  const intlLocale = getIntlLocale(locale);

  if (dayDelta <= 0) {
    return date.toLocaleTimeString(intlLocale, {
      hour: "2-digit",
      hourCycle: "h23",
      minute: "2-digit",
    });
  }
  if (dayDelta === 1) {
    return capitalizeFirst(new Intl.RelativeTimeFormat(intlLocale, {
      numeric: "auto",
    }).format(-1, "day"), intlLocale);
  }
  if (dayDelta < 7) {
    return new Intl.DateTimeFormat(intlLocale, { weekday: "short" })
      .format(date);
  }
  return new Intl.DateTimeFormat(intlLocale, {
    day: "numeric",
    month: "numeric",
  }).format(date);
}

function capitalizeFirst(value: string, locale: string): string {
  return value.length > 0
    ? `${value[0].toLocaleUpperCase(locale)}${value.slice(1)}`
    : value;
}

const EMPTY_ROOM_ACTIVITY: ReadonlyMap<string, RoomActivityStatus> = new Map();
