// INPUT: Requests made by the real App entry in an isolated native QA process.
// OUTPUT: Fixed read-only directory/auth/provider snapshots and an idle local event socket.
// POS: App-shell fixture boundary; no production imports, backend forwarding or mutation support.

import { WebSocketServer } from "ws";

const AGENTS = [
  { id: "qa-main", agent_id: "qa-main", name: "Nexus", description: "Local UI fixture" },
  { id: "qa-reader", agent_id: "qa-reader", name: "Research", description: "Read-only directory fixture" },
];

const READS = new Map([
  ["/nexus/v1/auth/status", { auth_required: false, authenticated: true,
    password_login_enabled: false, setup_required: false, username: "ui-fixture",
    user_id: "ui-fixture", display_name: "UI Fixture", role: "admin", auth_method: "desktop_local" }],
  ["/auth/v1/status", { auth_required: false, authenticated: true,
    password_login_enabled: false, setup_required: false, username: "ui-fixture",
    user_id: "ui-fixture", display_name: "UI Fixture", role: "admin", auth_method: "desktop_local" }],
  ["/nexus/v1/agents", AGENTS],
  ["/nexus/v1/main/threads", []],
  ["/nexus/v1/capability/scheduled/tasks", []],
  ["/nexus/v1/executions/latest", null],
  ["/nexus/v1/sessions/messages", { items: [], has_more: false }],
  ["/nexus/v1/sessions/rounds", { items: [] }],
  ["/nexus/v1/runtime/options", { default_agent_id: "qa-main" }],
  ["/nexus/v1/launcher/bootstrap", { agents: AGENTS, rooms: [], conversations: [] }],
  ["/nexus/v1/settings/providers/options", { default_provider: "qa", default_model: "qa-model",
    default_selection: { provider: "qa", provider_display_name: "Local UI Fixture", model: "qa-model", model_display_name: "Fixture" },
    default_image_provider: null, default_image_model: null, default_image_selection: null,
    items: [{ provider: "qa", display_name: "Local UI Fixture", models: [{ model_id: "qa-model", display_name: "Fixture", is_default: true }] }],
    background_items: [], image_items: [], vision_items: [] }],
]);

// Opening Assist checks Computer Use. A ready component keeps setup out of these suites.
const COMPUTER_USE = "/nexus/v1/settings/runtime/computer-use";
const COMPUTER_USE_READY = { installed: true, enabled: true, permissions: {
  screen_capture: "granted", accessibility: "granted", input_control: "granted" } };

export function appShellRead(method, pathname) {
  if (method === "GET" && pathname === COMPUTER_USE ||
      method === "POST" && pathname === COMPUTER_USE + "/permissions/check") {
    return { data: COMPUTER_USE_READY };
  }
  // getAuthStatus() unconditionally probes deployment multiplayer capability since 91877a042.
  // Default to disabled; suites that need multiplayer override this route explicitly.
  if (method === "GET" && pathname === "/nexus/v1/team/capabilities") {
    return { data: { enabled: false } };
  }
  if (method === "GET" && pathname === "/nexus/v1/team/commands") {
    return {data:{status:"ready",commands:[{name:"browser",description:"Browser",execution:"runtime",enabled:true}]}};
  }
  if (method === "POST" && pathname === "/nexus/v1/team/bootstrap") {
    return { data: {
      team: { id: "qa-team", deployment_id: "qa-deployment", name: "QA Team" },
      room: { id: "qa-room", team_id: "qa-team", name: "QA Room" },
      conversation: {
        id: "qa-conversation", room_id: "qa-room", type: "room",
        high_water_message_seq: 0, last_activity_at: null, sync_stream_id: "qa-stream",
        stream_epoch: "qa-epoch", high_water_sync_event_seq: 0,
      },
    } };
  }
  return method === "GET" && READS.has(pathname) ? { data: READS.get(pathname) } : null;
}

// Runs before the real App bootstrap. This seeds only isolated UI preferences,
// not React state or application modules; events still reach production handlers.
export const APP_SHELL_INIT_SCRIPT = `(() => {
  if (!['http:', 'https:'].includes(location.protocol)) return;
  const route = new URL(new URL(location.href).searchParams.get('desktop_route') || location.pathname + location.search, location.origin);
  const theme = route.searchParams.get('theme') || localStorage.getItem('nexus-theme') || 'light';
  const locale = route.searchParams.get('locale') || localStorage.getItem('nexus-locale') || 'en';
  localStorage.setItem('nexus-theme', theme);
  localStorage.setItem('nexus-locale', locale);
  localStorage.setItem('nexus:onboarding:tours', JSON.stringify({'launcher-guide':true,'sidebar-navigation':true}));
  localStorage.setItem('nexus:onboarding:dismissed-tours', JSON.stringify({'launcher-guide':true,'sidebar-navigation':true}));
  localStorage.setItem('nexus:sidebar-onboarding-dismissed', 'true');
  window.qaEvents = []; window.qaErrors = [];
  for (const type of ['click','keydown','input']) document.addEventListener(type, e => qaEvents.push({type,key:e.key || null,trusted:e.isTrusted}),true);
  window.addEventListener('error',e => qaErrors.push(e.message));
  window.addEventListener('unhandledrejection',e => qaErrors.push(String(e.reason)));
})()`;

export function attachAppShellSocket(httpServer, observations) {
  const sockets = new WebSocketServer({ noServer: true });
  httpServer.on("upgrade", (request, socket, head) => {
    if (new URL(request.url, "http://localhost").pathname !== "/nexus/v1/chat/ws") return;
    sockets.handleUpgrade(request, socket, head, (client) => {
      observations.socketConnections += 1;
      client.on("message", (raw) => {
        let message;
        try { message = JSON.parse(raw.toString()); } catch { message = {}; }
        const type = message?.type;
        const assistRead = (["subscribe_workspace", "unsubscribe_workspace"].includes(type) &&
          message.agent_id === "qa-main") || (["bind_session", "unbind_session"].includes(type) &&
          /^agent:qa-main:ws:dm:desktop-assist-[0-9a-f]{64}$/.test(message.session_key));
        if (!assistRead && !["ping", "subscribe_app_events", "unsubscribe_app_events"].includes(type)) {
          observations.rejected.push(`WS ${String(type)}`);
          client.close(1008, "Unsupported fixture command");
          return;
        }
        observations.socketMessages.push(type);
        if (type === "ping") client.send(JSON.stringify({ event_type: "pong" }));
      });
    });
  });
  return () => { for (const client of sockets.clients) client.terminate(); sockets.close(); };
}
