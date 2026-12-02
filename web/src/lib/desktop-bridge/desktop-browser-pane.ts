// INPUT: 工作台浏览器标签 ID、目标 URL、视口矩形、可见性指令与 Agent 的脚本/截图/真实输入原语。
// OUTPUT: macOS WKWebView / Windows WebView2 隔离原生子浏览器窗格桥接命令、已创建窗格登记与状态事件订阅。
// POS: 桌面原生浏览器窗格前端协议边界；仅允许 http/https，子窗格与主窗口会话 cookie 严格隔离。
//      窗格登记是"原生侧是否已有该窗格"的唯一事实：视图与 Agent 中继都可能先创建，后到者据此接管而非重建。

import { invokeDesktopBridge, isDesktopBridgeAvailable } from "./desktop-bridge";

export const DESKTOP_BROWSER_STATE_EVENT = "nexus:desktop-browser-state";

export interface DesktopBrowserBounds {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface DesktopBrowserPaneState {
  can_go_back: boolean;
  can_go_forward: boolean;
  error?: string;
  is_loading: boolean;
  pane_id: string;
  title: string;
  url: string;
}

export interface DesktopBrowserScreenshot {
  data: string;
  height: number;
  mime_type: string;
  width: number;
}

// 已在原生侧创建的窗格及其最近一次状态；状态由全局事件监听回填。
const createdPanes = new Map<string, DesktopBrowserPaneState | null>();
let stateListenerInstalled = false;

function ensurePaneStateListener(): void {
  if (stateListenerInstalled || typeof window === "undefined") return;
  stateListenerInstalled = true;
  window.addEventListener(DESKTOP_BROWSER_STATE_EVENT, (event) => {
    const state = parseDesktopBrowserPaneState((event as CustomEvent<unknown>).detail);
    if (state && createdPanes.has(state.pane_id)) {
      createdPanes.set(state.pane_id, state);
    }
  });
}

export function canUseDesktopBrowserPane(): boolean {
  return isDesktopBridgeAvailable();
}

export function isDesktopBrowserPaneCreated(paneId: string): boolean {
  return createdPanes.has(paneId);
}

/** 最近一次原生回传的窗格状态；窗格未创建或尚未回传时为 null。 */
export function getDesktopBrowserPaneState(paneId: string): DesktopBrowserPaneState | null {
  return createdPanes.get(paneId) ?? null;
}

export async function createDesktopBrowserPane(
  paneId: string,
  url: string,
  bounds: DesktopBrowserBounds,
): Promise<{ created: boolean }> {
  ensurePaneStateListener();
  // 在发起原生调用前先登记占位，确保 createPane 同步派发的初始状态事件不被丢弃，
  // 且随后挂载的视图能识别窗格已在创建中而不再重复调用 browser.create。
  const existed = createdPanes.has(paneId);
  if (!existed) {
    createdPanes.set(paneId, null);
  }
  try {
    return await invokeDesktopBridge<
      { bounds: DesktopBrowserBounds; pane_id: string; url: string },
      { created: boolean }
    >("browser.create", {
      bounds: normalizeBounds(bounds),
      pane_id: paneId,
      url,
    });
  } catch (error) {
    if (!existed && createdPanes.get(paneId) === null) {
      createdPanes.delete(paneId);
    }
    throw error;
  }
}

export function navigateDesktopBrowserPane(
  paneId: string,
  url: string,
): Promise<{ navigated: boolean }> {
  return invokeDesktopBridge("browser.navigate", {
    pane_id: paneId,
    url,
  });
}

export function setDesktopBrowserPaneBounds(
  paneId: string,
  bounds: DesktopBrowserBounds,
): Promise<{ updated: boolean }> {
  return invokeDesktopBridge("browser.set_bounds", {
    bounds: normalizeBounds(bounds),
    pane_id: paneId,
  });
}

export function setDesktopBrowserPaneVisible(
  paneId: string,
  visible: boolean,
): Promise<{ updated: boolean }> {
  return invokeDesktopBridge("browser.set_visible", {
    pane_id: paneId,
    visible,
  });
}

export function goBackDesktopBrowserPane(paneId: string): Promise<{ updated: boolean }> {
  return invokeDesktopBridge("browser.go_back", { pane_id: paneId });
}

export function goForwardDesktopBrowserPane(paneId: string): Promise<{ updated: boolean }> {
  return invokeDesktopBridge("browser.go_forward", { pane_id: paneId });
}

export function reloadDesktopBrowserPane(paneId: string): Promise<{ updated: boolean }> {
  return invokeDesktopBridge("browser.reload", { pane_id: paneId });
}

export function stopDesktopBrowserPane(paneId: string): Promise<{ updated: boolean }> {
  return invokeDesktopBridge("browser.stop", { pane_id: paneId });
}

export function clearDesktopBrowserPaneData(paneId: string): Promise<{ cleared: boolean }> {
  return invokeDesktopBridge("browser.clear_data", { pane_id: paneId });
}

export function destroyDesktopBrowserPane(paneId: string): Promise<{ destroyed: boolean }> {
  createdPanes.delete(paneId);
  return invokeDesktopBridge("browser.destroy", { pane_id: paneId });
}

/** 账号切换或登出时回收所有原生窗格，避免上一位用户的页面残留在内存里。 */
export function destroyAllDesktopBrowserPanes(): void {
  for (const paneId of [...createdPanes.keys()]) {
    void destroyDesktopBrowserPane(paneId).catch(() => undefined);
  }
}

/** 在页面世界或 Agent 隔离世界执行异步函数体；脚本须返回 JSON 字符串，原样放在 value。 */
export function evaluateDesktopBrowserPane(
  paneId: string,
  script: string,
  world: "isolated" | "page",
): Promise<{ value: string }> {
  return invokeDesktopBridge("browser.evaluate", { pane_id: paneId, script, world });
}

/** 服务端解析好的按键：DOM key/code、Windows VK、macOS keyCode/characters 与修饰键（mod 由原生侧映射为 Cmd 或 Ctrl）。 */
export interface DesktopBrowserKey {
  code: string;
  key: string;
  key_code: number;
  mac_chars: string;
  mac_key_code: number;
  modifiers?: string[];
  text?: string;
  token: string;
}

/** 在视口 CSS 像素坐标发送一次原生左键单击，页面收到的是 isTrusted 事件。 */
export function clickDesktopBrowserPane(paneId: string, x: number, y: number): Promise<{ clicked: boolean }> {
  return invokeDesktopBridge("browser.click", { pane_id: paneId, x, y });
}

/** 向窗格当前焦点发送一次原生按键。 */
export function keyDesktopBrowserPane(paneId: string, key: DesktopBrowserKey): Promise<{ sent: boolean }> {
  return invokeDesktopBridge("browser.key", { key, pane_id: paneId });
}

/** 像输入法提交一样向当前焦点插入文本。 */
export function insertTextDesktopBrowserPane(paneId: string, text: string): Promise<{ inserted: boolean }> {
  return invokeDesktopBridge("browser.insert_text", { pane_id: paneId, text });
}

/** 调用 DevTools 协议；只有 WebView2 支持，macOS 返回错误。 */
export function cdpDesktopBrowserPane(
  paneId: string,
  method: string,
  params: Record<string, unknown>,
): Promise<{ result: Record<string, unknown> }> {
  return invokeDesktopBridge("browser.cdp", { method, pane_id: paneId, params });
}

export function screenshotDesktopBrowserPane(
  paneId: string,
  format: "jpeg" | "png",
  quality?: number,
): Promise<DesktopBrowserScreenshot> {
  return invokeDesktopBridge("browser.screenshot", {
    format,
    pane_id: paneId,
    ...(quality === undefined ? {} : { quality }),
  });
}

/** 订阅原生子浏览器窗格回传的导航/标题/加载状态变更。 */
export function subscribeDesktopBrowserPaneState(
  paneId: string,
  listener: (state: DesktopBrowserPaneState) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  const handleEvent = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    const parsed = parseDesktopBrowserPaneState(detail);
    if (!parsed || parsed.pane_id !== paneId) {
      return;
    }
    listener(parsed);
  };
  window.addEventListener(DESKTOP_BROWSER_STATE_EVENT, handleEvent);
  return () => {
    window.removeEventListener(DESKTOP_BROWSER_STATE_EVENT, handleEvent);
  };
}

function normalizeBounds(bounds: DesktopBrowserBounds): DesktopBrowserBounds {
  return {
    height: Math.max(0, Math.round(bounds.height)),
    width: Math.max(0, Math.round(bounds.width)),
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
  };
}

function parseDesktopBrowserPaneState(raw: unknown): DesktopBrowserPaneState | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const paneId = typeof record.pane_id === "string" ? record.pane_id.trim() : "";
  if (!paneId) {
    return null;
  }
  return {
    can_go_back: Boolean(record.can_go_back),
    can_go_forward: Boolean(record.can_go_forward),
    error: typeof record.error === "string" && record.error.trim() ? record.error.trim() : undefined,
    is_loading: Boolean(record.is_loading),
    pane_id: paneId,
    title: typeof record.title === "string" ? record.title : "",
    url: typeof record.url === "string" ? record.url : "",
  };
}
