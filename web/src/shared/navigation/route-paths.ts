/**
 * INPUT: 产品页面的稳定资源身份，以及 Room 内部/外部 Conversation 身份。
 * OUTPUT: 全应用 canonical 路由模板与编码后的导航构造器。
 * POS: 无运行态的共享路由合同；App 负责匹配与挂载，领域消费者只提供资源身份。
 */
import { getExternalSessionKeyFromConversationId } from "./external-session-conversation-id";

export const APP_ROUTE_PATHS = {
  root: "/",
  login: "/login",
  setup: "/setup",
  joinOrganization: "/join/:token",
  home: "/app",
  team: "/team",
  room: "/rooms/:roomId",
  roomSession: "/rooms/:roomId/sessions/:sessionKey",
  roomConversation: "/rooms/:roomId/conversations/:conversationId",
  contacts: "/contacts",
  projects: "/projects",
  projectDetail: "/projects/:projectId",
  capability: "/capability",
  skills: "/capability/skills",
  skillDetail: "/capability/skills/:skillName",
  connectors: "/capability/connectors",
  connectorDetail: "/capability/connectors/:connectorId",
  connectorsOauthCallback: "/capability/connectors/oauth/callback",
  workGraphDistillations: "/capability/workgraphs",
  workGraphDistillationDetail: "/capability/workgraphs/:distillationId",
  scheduledTasks: "/capability/scheduled-tasks",
  channels: "/capability/channels",
  pairings: "/capability/pairings",
  operations: "/operations",
  adminMembers: "/admin/members",
  settings: "/settings",
} as const;

export const AppRouteBuilders = {
  root: () => APP_ROUTE_PATHS.root,
  login: () => APP_ROUTE_PATHS.login,
  setup: () => APP_ROUTE_PATHS.setup,
  joinOrganization: (token: string) => `/join/${encodeURIComponent(token)}`,
  home: () => APP_ROUTE_PATHS.home,
  team: (roomId?: string) => roomId
    ? `${APP_ROUTE_PATHS.team}?room_id=${encodeURIComponent(roomId)}`
    : APP_ROUTE_PATHS.team,
  room: (roomId: string) => `/rooms/${encodeURIComponent(roomId)}`,
  roomSession: (roomId: string, sessionKey: string) =>
    `/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionKey)}`,
  roomConversation: (roomId: string, conversationId: string) =>
    `/rooms/${encodeURIComponent(roomId)}/conversations/${encodeURIComponent(conversationId)}`,
  conversation: (roomId: string, conversationId: string) => {
    const externalSessionKey = getExternalSessionKeyFromConversationId(conversationId);
    return externalSessionKey
      ? `/rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(externalSessionKey)}`
      : `/rooms/${encodeURIComponent(roomId)}/conversations/${encodeURIComponent(conversationId)}`;
  },
  contacts: () => APP_ROUTE_PATHS.contacts,
  contactAgent: (agentId: string) => `${APP_ROUTE_PATHS.contacts}?agent=${encodeURIComponent(agentId)}`,
  contactsCreate: () => `${APP_ROUTE_PATHS.contacts}?view=create`,
  contactsManage: () => `${APP_ROUTE_PATHS.contacts}?view=manage`,
  projects: () => APP_ROUTE_PATHS.projects,
  projectDetail: (projectId: string) => `/projects/${encodeURIComponent(projectId)}`,
  capability: () => APP_ROUTE_PATHS.capability,
  skills: () => APP_ROUTE_PATHS.skills,
  skillDetail: (skillName: string) => `/capability/skills/${encodeURIComponent(skillName)}`,
  connectors: () => APP_ROUTE_PATHS.connectors,
  connectorDetail: (connectorId: string) => `/capability/connectors/${encodeURIComponent(connectorId)}`,
  connectorsOauthCallback: () => APP_ROUTE_PATHS.connectorsOauthCallback,
  workGraphDistillations: () => APP_ROUTE_PATHS.workGraphDistillations,
  workGraphDistillationDetail: (distillationId: string) => `/capability/workgraphs/${encodeURIComponent(distillationId)}`,
  scheduledTasks: () => APP_ROUTE_PATHS.scheduledTasks,
  channels: () => APP_ROUTE_PATHS.channels,
  pairings: () => APP_ROUTE_PATHS.pairings,
  operations: () => APP_ROUTE_PATHS.operations,
  adminMembers: () => APP_ROUTE_PATHS.adminMembers,
  settings: (section?: string) =>
    section
      ? `${APP_ROUTE_PATHS.settings}?section=${encodeURIComponent(section)}`
      : APP_ROUTE_PATHS.settings,
} as const;
