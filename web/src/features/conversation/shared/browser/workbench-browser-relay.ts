// INPUT: 服务端 /ws/workbench-browser 下发的 workbench_browser.command（room_id、agent_id、op、params、budget_ms）。
// OUTPUT: 驱动桌面原生浏览器窗格与工作台 Agent 标签后回执 workbench_browser.result；可重连的宿主连接。
// POS: 工作台浏览器 Agent 后端的桌面前端宿主；只执行原语（导航/历史/脚本/真实点击与按键/文本插入/CDP/截图/状态/关闭），
//      动作语义（代码模式的 state/click/type…）都在服务端。

import { getDesktopWebsocketProtocols } from "@/config/desktop-runtime";
import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import {
  cdpDesktopBrowserPane,
  clickDesktopBrowserPane,
  createDesktopBrowserPane,
  destroyDesktopBrowserPane,
  evaluateDesktopBrowserPane,
  getDesktopBrowserPaneState,
  goBackDesktopBrowserPane,
  goForwardDesktopBrowserPane,
  insertTextDesktopBrowserPane,
  isDesktopBrowserPaneCreated,
  keyDesktopBrowserPane,
  navigateDesktopBrowserPane,
  reloadDesktopBrowserPane,
  screenshotDesktopBrowserPane,
  subscribeDesktopBrowserPaneState,
  type DesktopBrowserKey,
  type DesktopBrowserPaneState,
} from "@/lib/desktop-bridge";
import { agentBrowserTabId, useWorkbenchStore } from "@/store/workbench";

import { normalizeBrowserUrl } from "./browser-url-model";

export const WORKBENCH_BROWSER_PROTOCOL_VERSION = "2";

const ZERO_BOUNDS = { height: 0, width: 0, x: 0, y: 0 };
// 导航后若迟迟没有加载事件（如无历史可退），按当前状态返回。
const QUIET_SETTLE_MS = 1500;
const MAX_LOAD_WAIT_MS = 30_000;
const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10_000, 30_000];

export interface WorkbenchBrowserCommand {
  agent_id: string;
  budget_ms?: number;
  id: string;
  op: string;
  params?: Record<string, unknown>;
  room_id?: string;
}

interface PaneTarget {
  agentId: string;
  paneId: string;
  roomKey: string;
}

type OpHandler = (
  target: PaneTarget,
  params: Record<string, unknown>,
  budgetMs: number,
) => Promise<Record<string, unknown>>;

/** 与工作台视图的 resolveWorkbenchRoomKey 同一规则：DM 无 room_id 时按 Agent 归档。 */
function resolveTarget(command: WorkbenchBrowserCommand): PaneTarget {
  const agentId = command.agent_id.trim();
  const roomKey = command.room_id?.trim() || `agent:${agentId}`;
  return { agentId, paneId: agentBrowserTabId(roomKey, agentId), roomKey };
}

/** 事件回调里传入事件自身的状态：缓存监听可能晚于调用方监听执行。 */
function describeState(
  paneId: string,
  state: DesktopBrowserPaneState | null = getDesktopBrowserPaneState(paneId),
): Record<string, unknown> {
  return {
    loading: state?.is_loading ?? false,
    open: isDesktopBrowserPaneCreated(paneId),
    title: state?.title ?? "",
    url: state?.url ?? "",
  };
}

/** 发出导航类动作并等到页面加载结束；超出等待上限时如实返回 loading=true 而非报错。 */
function settleNavigation(
  paneId: string,
  budgetMs: number,
  action: () => Promise<unknown>,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let sawLoading = false;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (complete: () => void) => {
      unsubscribe();
      clearTimeout(deadlineTimer);
      clearTimeout(quietTimer);
      complete();
    };
    const unsubscribe = subscribeDesktopBrowserPaneState(paneId, (state: DesktopBrowserPaneState) => {
      if (state.error) {
        finish(() => reject(new Error(`页面加载失败：${state.error}`)));
        return;
      }
      if (state.is_loading) {
        sawLoading = true;
        return;
      }
      if (sawLoading) finish(() => resolve(describeState(paneId, state)));
    });
    const waitMs = Math.max(1000, Math.min(budgetMs - 1000, MAX_LOAD_WAIT_MS));
    const deadlineTimer = setTimeout(() => {
      finish(() => resolve({ ...describeState(paneId), loading: true, note: "页面仍在加载" }));
    }, waitMs);
    action().then(
      () => {
        quietTimer = setTimeout(() => {
          if (!sawLoading) finish(() => resolve(describeState(paneId)));
        }, QUIET_SETTLE_MS);
      },
      (error: unknown) => finish(() => reject(error)),
    );
  });
}

/** 页面级原语需要窗格已存在；重启后只剩持久化标签时按其地址重新打开。 */
async function ensurePane(target: PaneTarget, budgetMs: number): Promise<void> {
  if (isDesktopBrowserPaneCreated(target.paneId)) return;
  const room = useWorkbenchStore.getState().byRoom[target.roomKey];
  const tab = room?.tabs.find((item) => item.id === target.paneId);
  const url = tab?.kind === "browser" ? tab.url : "";
  if (!url) {
    throw new Error("工作台浏览器还没有打开页面；先用 navigate 打开一个地址");
  }
  await settleNavigation(target.paneId, budgetMs, () => createDesktopBrowserPane(target.paneId, url, ZERO_BOUNDS));
}

const HISTORY_ACTIONS: Record<string, (paneId: string) => Promise<unknown>> = {
  back: goBackDesktopBrowserPane,
  forward: goForwardDesktopBrowserPane,
  reload: reloadDesktopBrowserPane,
};

const OPS: Record<string, OpHandler> = {
  navigate: async (target, params, budgetMs) => {
    const url = normalizeBrowserUrl(String(params.url ?? ""));
    if (!url) throw new Error("工作台浏览器只支持 http/https 地址");
    // 导航时把 Agent 标签带到前台：用户能看到 Agent 正在操作的页面。
    useWorkbenchStore.getState().ensureAgentBrowserTab(target.roomKey, target.agentId, { activate: true, url });
    return settleNavigation(target.paneId, budgetMs, () => (
      isDesktopBrowserPaneCreated(target.paneId)
        ? navigateDesktopBrowserPane(target.paneId, url)
        : createDesktopBrowserPane(target.paneId, url, ZERO_BOUNDS)
    ));
  },
  history: async (target, params, budgetMs) => {
    const action = HISTORY_ACTIONS[String(params.direction ?? "")];
    if (!action) throw new Error("history 需要 direction=back|forward|reload");
    await ensurePane(target, budgetMs);
    return settleNavigation(target.paneId, budgetMs, () => action(target.paneId));
  },
  evaluate: async (target, params, budgetMs) => {
    await ensurePane(target, budgetMs);
    const world = params.world === "page" ? "page" : "isolated";
    return evaluateDesktopBrowserPane(target.paneId, String(params.script ?? ""), world);
  },
  click: async (target, params, budgetMs) => {
    await ensurePane(target, budgetMs);
    const x = Number(params.x);
    const y = Number(params.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("click 需要视口坐标 x、y");
    return { ...(await clickDesktopBrowserPane(target.paneId, x, y)) };
  },
  key: async (target, params, budgetMs) => {
    await ensurePane(target, budgetMs);
    if (!params.key || typeof params.key !== "object") throw new Error("key 需要按键规格");
    return { ...(await keyDesktopBrowserPane(target.paneId, params.key as DesktopBrowserKey)) };
  },
  text: async (target, params, budgetMs) => {
    await ensurePane(target, budgetMs);
    return { ...(await insertTextDesktopBrowserPane(target.paneId, String(params.text ?? ""))) };
  },
  cdp: async (target, params, budgetMs) => {
    await ensurePane(target, budgetMs);
    const method = String(params.method ?? "");
    if (!method) throw new Error("cdp 需要 method");
    const cdpParams = params.params && typeof params.params === "object" ? params.params as Record<string, unknown> : {};
    return { ...(await cdpDesktopBrowserPane(target.paneId, method, cdpParams)) };
  },
  screenshot: async (target, params, budgetMs) => {
    await ensurePane(target, budgetMs);
    const format = params.format === "jpeg" ? "jpeg" : "png";
    const quality = typeof params.quality === "number" ? params.quality : undefined;
    return { ...(await screenshotDesktopBrowserPane(target.paneId, format, quality)) };
  },
  state: async (target) => describeState(target.paneId),
  close: async (target) => {
    const wasOpen = isDesktopBrowserPaneCreated(target.paneId);
    await destroyDesktopBrowserPane(target.paneId).catch(() => undefined);
    useWorkbenchStore.getState().closeTab(target.roomKey, target.paneId);
    return { closed: wasOpen };
  },
};

/** 执行一条宿主原语；失败以 error 字段回执，由服务端转成工具错误。 */
export async function executeWorkbenchBrowserCommand(
  command: WorkbenchBrowserCommand,
): Promise<{ error?: string; result?: Record<string, unknown> }> {
  const handler = OPS[command.op];
  if (!handler) return { error: `桌面宿主不支持工作台浏览器原语 ${command.op}` };
  if (!command.agent_id?.trim()) return { error: "工作台浏览器指令缺少 agent_id" };
  try {
    const result = await handler(resolveTarget(command), command.params ?? {}, command.budget_ms ?? 30_000);
    return { result };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

export function buildWorkbenchBrowserWebSocketUrl(): string {
  const wsBase = getAgentApiBaseUrl()
    .replace(/\/+$/, "")
    .replace(/^https:\/\//i, "wss://")
    .replace(/^http:\/\//i, "ws://");
  return `${wsBase}/ws/workbench-browser`;
}

/** 建立并维持宿主连接；返回停止函数。断线后按退避重连，服务端以最新连接为活动宿主。 */
export function startWorkbenchBrowserRelay(
  createSocket: (url: string, protocols: string[]) => WebSocket = (url, protocols) => new WebSocket(url, protocols),
): () => void {
  let socket: WebSocket | null = null;
  let stopped = false;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  const connect = () => {
    if (stopped) return;
    const current = createSocket(buildWorkbenchBrowserWebSocketUrl(), getDesktopWebsocketProtocols());
    socket = current;
    current.onopen = () => {
      current.send(JSON.stringify({
        protocol_version: WORKBENCH_BROWSER_PROTOCOL_VERSION,
        type: "workbench_browser.ready",
      }));
    };
    current.onmessage = (event) => {
      const message = parseMessage(event.data);
      if (message?.type === "workbench_browser.accepted") {
        attempt = 0;
        return;
      }
      if (message?.type !== "workbench_browser.command") return;
      const command = message as unknown as WorkbenchBrowserCommand;
      void executeWorkbenchBrowserCommand(command).then((outcome) => {
        if (current.readyState !== WebSocket.OPEN) return;
        current.send(JSON.stringify({ id: command.id, type: "workbench_browser.result", ...outcome }));
      });
    };
    current.onclose = () => {
      if (socket === current) socket = null;
      if (stopped) return;
      const delay = RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];
      attempt += 1;
      reconnectTimer = setTimeout(connect, delay);
    };
  };

  connect();
  return () => {
    stopped = true;
    clearTimeout(reconnectTimer);
    socket?.close();
    socket = null;
  };
}

function parseMessage(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}
