const PROTOCOL_VERSION = "7";
const SUBPROTOCOL = "nexus.browser.v1";
const DEFAULT_ENDPOINTS = [
  "ws://127.0.0.1:34343/nexus/v1/internal/browser/ws",
  "ws://127.0.0.1:8010/nexus/v1/internal/browser/ws",
];
const RECONNECT_ALARM = "nexus-browser-reconnect";
const STORAGE_URL = "browser_url";
const STORAGE_ENABLED = "browser_enabled";
const STORAGE_INSTANCE_ID = "browser_instance_id";
const STORAGE_LABEL = "browser_label";
const CONTEXT_MENU_ID = "ask-nexus";
const CONTEXT_TEXT_MAX_CHARS = 2000;
const BROWSER_GENERATION = crypto.randomUUID();
const CURSOR_MOVE_MESSAGE = "NEXUS_CURSOR_MOVE";
const CURSOR_HIDE_MESSAGE = "NEXUS_CURSOR_HIDE";
const CURSOR_ARRIVAL_TIMEOUT_MS = 1500;
const GROUP_COLORS = ["blue", "purple", "cyan", "green", "yellow", "orange", "red", "pink", "grey"];
const PAPER_FORMATS = {
  letter: [8.5, 11],
  legal: [8.5, 14],
  a4: [8.27, 11.69],
  a3: [11.69, 16.54],
  tabloid: [11, 17],
};

function browserNameFromUserAgent(userAgent) {
  return /\bEdg\//.test(String(userAgent || "")) ? "Microsoft Edge" : "Google Chrome";
}

function isControllableURL(rawURL) {
  return /^https?:\/\//i.test(String(rawURL || "").trim());
}

function buildNexusContextPrompt(info, tab) {
  const selection = String(info?.selectionText || "").trim().slice(0, CONTEXT_TEXT_MAX_CHARS);
  const targetURL = [info?.linkUrl, info?.srcUrl, info?.pageUrl, tab?.url]
    .map((value) => String(value || "").trim())
    .find(isControllableURL) || "";
  const title = String(tab?.title || "").trim();
  if (selection) {
    return `请结合这段网页内容帮我：\n\n${selection}${targetURL ? `\n\n来源：${targetURL}` : ""}`;
  }
  if (isControllableURL(info?.linkUrl)) return `请查看并处理这个链接：${targetURL}`;
  return `请查看并处理这个网页${title ? `「${title}」` : ""}${targetURL ? `：${targetURL}` : ""}`;
}

function buildNexusLaunchURL(prompt) {
  const url = new URL("nexus://launcher");
  url.searchParams.set("initial", String(prompt || "").trim());
  return url.href;
}

class BrowserController {
  constructor() {
    this.chrome = chrome;
    this.quarantinedTabs = new Set();
    this.eventCommands = new Set();
    this.attachedTabs = new Set();
    // Nexus 页面运行时所在的隔离 world（与页面 JS 全局互不可见）；导航后上下文失效，按需重建。
    this.isolatedContexts = new Map();
    this.networkTabs = new Set();
    this.networkRequests = new Map();
    this.consoleTabs = new Set();
    this.consoleEntries = new Map();
    this.dialogs = new Map();
    this.groupBySession = new Map();
    this.leaseByTab = new Map();
    this.tabTokens = new Map();
    this.browserInstanceID = "";
    this.browserGeneration = "";
    this.eventSink = () => {};
    this.platform = null;

    this.chrome.tabs.onRemoved.addListener((tabId) => this.handleTabRemoved(tabId));
    this.chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
      void this.runEvent("handleTabUpdated", tabId, change, tab);
    });
    this.chrome.tabs.onActivated.addListener(({ tabId }) => {
      void this.runEvent("handleTabActivated", tabId);
    });
    this.chrome.debugger.onDetach.addListener((source) => {
      if (source.tabId !== undefined) {
        this.clearTab(source.tabId);
      }
    });
    this.chrome.debugger.onEvent.addListener((source, method, params) => {
      if (source.tabId !== undefined) {
        if (method === "Runtime.executionContextsCleared") this.isolatedContexts.delete(source.tabId);
        this.handleNetworkEvent(source.tabId, method, params);
        this.handleConsoleEvent(source.tabId, method, params);
        this.handleDialogEvent(source.tabId, method, params);
      }
    });
    this.chrome.tabGroups.onRemoved.addListener((group) => {
      for (const [session, groupId] of this.groupBySession) {
        if (groupId === group.id) this.groupBySession.delete(session);
      }
    });
    this.chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
      void this.runEvent("inheritCreatedTab", details);
    });
  }

  async runEvent(method, ...args) {
    const context = new BrowserCommandContext({ id: "event", budget_ms: 15000 }, () => {}, () => {});
    this.eventCommands.add(context);
    try { await context.controller(this)[method](...args); }
    catch { /* Event projection is best effort and cannot retain old connection authority. */ }
    finally { context.dispose(); this.eventCommands.delete(context); }
  }

  cancelEvents() {
    for (const context of this.eventCommands) context.cancel("Browser connection closed");
  }

  setIdentity(instanceID, generation) {
    this.browserInstanceID = this.requireText(instanceID, "browser instance id is required");
    this.browserGeneration = this.requireText(generation, "browser generation is required");
  }

  setEventSink(sink) {
    this.eventSink = typeof sink === "function" ? sink : () => {};
  }

  async execute(action, params = {}) {
    params = { ...params };
    if (params.tab_ref !== undefined) {
      const tabId = this.parseTabRef(params.tab_ref);
      if (params.tab_id !== undefined && params.tab_id !== tabId) {
        throw new Error("tab_ref does not match tab_id");
      }
      params.tab_id = tabId;
    }
    this.touchLease(params);
    switch (action) {
      case "list_tabs":
        return this.listTabs(params);
      case "attach_active":
        return this.attachActive(params);
      case "attach_tab":
        return this.attachTab(params);
      case "mark_tab":
        return this.markTab(params);
      case "navigate":
        return this.navigate(params);
      case "find_tab":
        return this.findTab(params);
      case "back":
      case "forward":
      case "reload":
        return this.navigateHistory(action, params);
      case "history":
        return this.history(params);
      case "evaluate":
        return this.evaluate(params);
      case "network":
        return this.network(params);
      case "console":
        return this.console(params);
      case "dialog":
        return this.dialog(params);
      case "click":
        return this.click(params);
      case "hover":
        return this.hover(params);
      case "drag":
        return this.drag(params);
      case "cdp":
        return this.rawCDP(params);
      case "clipboard":
        return this.clipboard(params);
      case "insert_text":
        return this.insertText(params);
      case "key":
        return this.key(params);
      case "screenshot":
        return this.screenshot(params);
      case "save_as_pdf":
        return this.saveAsPDF(params);
      case "upload":
        return this.upload(params);
      case "download":
        return this.download(params);
      case "downloads":
        return this.downloads(params);
      case "close_tab":
        return this.closeTab(params);
      case "close_session":
        return this.closeSession(params);
      case "finalize_round":
        return this.finalizeRound(params);
      default:
        throw new Error("Unsupported browser action: " + action);
    }
  }

  async navigate(params) {
    const url = this.requireText(params.url, "navigate requires url");
    let tab = null;
    let created = false;
    if (!params.new_tab && Number.isInteger(params.tab_id)) {
      try {
        tab = await this.chrome.tabs.get(params.tab_id);
      } catch {
        tab = null;
      }
    }

    if (tab) {
      const currentURL = tab.url || tab.pendingUrl || "";
      const loading = this.waitForNextLoad(tab.id);
      if (currentURL === url) {
        await this.chrome.tabs.reload(tab.id);
      } else {
        await this.chrome.tabs.update(tab.id, { url });
      }
      await loading;
    } else {
      tab = await this.chrome.tabs.create({ url, active: false });
      created = true;
      await this.groupTab(tab.id, params.session, params.group_title);
      await this.waitForLoad(tab.id);
    }

    tab = await this.chrome.tabs.get(tab.id);
    await this.attachDebugger(tab.id);
    this.claimTab(tab.id, params, created);
    return { ...await this.tabResult(tab), created };
  }

  async findTab(params) {
    const pattern = this.requireText(params.url, "find_tab requires url");
    let tab = null;
    let borrowed = false;

    if (params.active) {
      const [active] = await this.chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (active && this.matchesURL(active.url || active.pendingUrl || "", pattern)) {
        tab = active;
        borrowed = true;
      }
    }
    if (!tab) {
      for (const tabId of this.sessionTabIDs(params)) {
        try {
          const candidate = await this.chrome.tabs.get(tabId);
          if (this.matchesURL(candidate.url || candidate.pendingUrl || "", pattern)) {
            tab = candidate;
            break;
          }
        } catch {
          // 已关闭的会话标签页由宿主在下一次操作时自然淘汰。
        }
      }
    }
    if (!tab?.id) {
      throw new Error("No matching tab found");
    }
    await this.attachDebugger(tab.id);
    this.claimTab(tab.id, params, false);
    return { ...await this.tabResult(tab), borrowed };
  }

  async listTabs(params) {
    if (params.scope === "all") {
      const tabs = await this.chrome.tabs.query({});
      return { scope: "all", tabs: await Promise.all(tabs.map((tab) => this.tabResult(tab))) };
    }
    const tabs = [];
    for (const tabId of this.sessionTabIDs(params)) {
      try {
        tabs.push(await this.tabResult(await this.chrome.tabs.get(tabId)));
      } catch {
        // 标签页可能在宿主发出请求前已由用户关闭。
      }
    }
    return { scope: "session", tabs };
  }

  async attachActive(params) {
    const [tab] = await this.chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id) throw new Error("No active browser tab found");
    await this.attachDebugger(tab.id);
    this.claimTab(tab.id, params, false);
    return { ...await this.tabResult(tab), borrowed: true };
  }

  async attachTab(params) {
    const tab = await this.getTab(params.tab_id);
    await this.attachDebugger(tab.id);
    this.claimTab(tab.id, params, false);
    return { ...await this.tabResult(tab), borrowed: true };
  }

  async markTab(params) {
    const tab = await this.getTab(params.tab_id);
    const lease = this.leaseByTab.get(tab.id);
    const session = this.requireText(params.session, "mark_tab requires session");
    if (!lease || lease.session !== session) throw new Error("Tab does not belong to this Session");
    const mark = String(params.mark || "").toLowerCase();
    if (!["none", "deliverable", "handoff"].includes(mark)) {
      throw new Error("mark_tab mark must be none, deliverable, or handoff");
    }
    lease.roundID = this.requireText(params.round_id, "mark_tab requires round_id");
    lease.mark = mark === "none" ? "" : mark;
    this.leaseByTab.set(tab.id, lease);
    return { ...await this.tabResult(tab), marked: mark };
  }

  async navigateHistory(action, params) {
    const tab = await this.getTab(params.tab_id);
    const loading = this.waitForNextLoad(tab.id);
    try {
      if (action === "back") await this.chrome.tabs.goBack(tab.id);
      else if (action === "forward") await this.chrome.tabs.goForward(tab.id);
      else await this.chrome.tabs.reload(tab.id, { bypassCache: false });
      await loading;
    } catch (error) {
      void loading.catch(() => {});
      throw error;
    }
    return { action, ...await this.tabResult(await this.chrome.tabs.get(tab.id)) };
  }

  async history(params) {
    const query = {
      text: String(params.query || ""),
      maxResults: Number.isInteger(params.max_results) ? params.max_results : 100,
    };
    if (Number.isFinite(params.start_time)) query.startTime = params.start_time;
    if (Number.isFinite(params.end_time)) query.endTime = params.end_time;
    const items = await this.chrome.history.search(query);
    return {
      count: items.length,
      items: items.map((item) => ({
        id: item.id,
        url: item.url || "",
        title: item.title || "",
        last_visit_time: item.lastVisitTime,
        visit_count: item.visitCount,
        typed_count: item.typedCount,
      })),
    };
  }

  async evaluate(params) {
    const tab = await this.getTab(params.tab_id);
    const request = {
      expression: this.requireText(params.code, "evaluate requires code"),
      returnByValue: true,
      awaitPromise: true,
      timeout: Number.isInteger(params.timeout_ms) ? params.timeout_ms : 80000,
      userGesture: true,
    };
    const response = params.world === "isolated"
      ? await this.evaluateIsolated(tab.id, request)
      : await this.command(tab.id, "Runtime.evaluate", request);
    this.assertRuntimeResult(response);
    return {
      tab_id: tab.id,
      value: response.result?.value ?? null,
      type: response.result?.type || "undefined",
      description: response.result?.description || "",
      unserializable_value: response.result?.unserializableValue,
    };
  }

  // 在主框架的隔离 world 执行；缓存的上下文在导航后失效时重建一次再试。
  async evaluateIsolated(tabId, request) {
    for (const fresh of [false, true]) {
      if (fresh) this.isolatedContexts.delete(tabId);
      let contextId = this.isolatedContexts.get(tabId);
      if (!contextId) {
        const { frameTree } = await this.command(tabId, "Page.getFrameTree");
        const created = await this.command(tabId, "Page.createIsolatedWorld", {
          frameId: frameTree.frame.id,
          worldName: "nexus-agent",
        });
        contextId = created.executionContextId;
        this.isolatedContexts.set(tabId, contextId);
      }
      try {
        return await this.command(tabId, "Runtime.evaluate", { ...request, contextId });
      } catch (error) {
        if (fresh || !/context/i.test(String(error?.message))) throw error;
      }
    }
    throw new Error("isolated world unavailable");
  }

  async network(params) {
    const tab = await this.getTab(params.tab_id);
    const cmd = String(params.cmd || "").toLowerCase();
    if (cmd === "start") {
      await this.command(tab.id, "Network.enable");
      this.networkTabs.add(tab.id);
      this.networkRequests.set(tab.id, new Map());
      return { tab_id: tab.id, recording: true };
    }
    if (cmd === "stop") {
      if (this.networkTabs.has(tab.id)) {
        await this.command(tab.id, "Network.disable");
      }
      this.networkTabs.delete(tab.id);
      return {
        tab_id: tab.id,
        recording: false,
        count: this.networkRequests.get(tab.id)?.size || 0,
      };
    }
    if (cmd === "list") {
      const filter = String(params.filter || "").toLowerCase();
      const requests = [...(this.networkRequests.get(tab.id)?.values() || [])]
        .filter((item) => !filter || JSON.stringify(item).toLowerCase().includes(filter))
        .sort((left, right) => (left.timestamp || 0) - (right.timestamp || 0))
        .map((item) => ({
          request_id: item.request_id,
          method: item.method,
          url: item.url,
          status: item.status,
          status_text: item.status_text,
          resource_type: item.resource_type,
          mime_type: item.mime_type,
          encoded_data_length: item.encoded_data_length,
          finished: Boolean(item.finished),
          failed: Boolean(item.failed),
          error_text: item.error_text,
        }));
      return { tab_id: tab.id, recording: this.networkTabs.has(tab.id), count: requests.length, requests };
    }
    if (cmd === "detail") {
      const requestId = this.requireText(params.request_id, "network detail requires request_id");
      const detail = this.networkRequests.get(tab.id)?.get(requestId);
      if (!detail) throw new Error("Unknown network request: " + requestId);
      const response = await this.command(tab.id, "Network.getResponseBody", { requestId });
      let body = response.body || "";
      if (response.base64Encoded) {
        try {
          const bytes = Uint8Array.from(atob(body), (character) => character.charCodeAt(0));
          body = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
          body = response.body || "";
        }
      } else {
        try {
          body = JSON.parse(body);
        } catch {
          // 非 JSON 响应保持原始文本。
        }
      }
      return { ...detail, body, base64_encoded: Boolean(response.base64Encoded) };
    }
    throw new Error("network cmd must be start, stop, list, or detail");
  }

  handleNetworkEvent(tabId, method, params) {
    if (!this.networkTabs.has(tabId)) return;
    const requests = this.networkRequests.get(tabId) || new Map();
    this.networkRequests.set(tabId, requests);
    const requestId = params.requestId;
    if (!requestId) return;
    const current = requests.get(requestId) || { request_id: requestId };

    if (method === "Network.requestWillBeSent") {
      requests.set(requestId, {
        ...current,
        request_id: requestId,
        url: params.request?.url || "",
        method: params.request?.method || "",
        request_headers: params.request?.headers || {},
        post_data: params.request?.postData,
        resource_type: params.type || "",
        timestamp: params.timestamp,
        wall_time: params.wallTime,
        redirect_response: params.redirectResponse,
      });
    } else if (method === "Network.responseReceived") {
      requests.set(requestId, {
        ...current,
        url: current.url || params.response?.url || "",
        status: params.response?.status,
        status_text: params.response?.statusText || "",
        response_headers: params.response?.headers || {},
        mime_type: params.response?.mimeType || "",
        protocol: params.response?.protocol || "",
        remote_ip: params.response?.remoteIPAddress || "",
        from_cache: Boolean(params.response?.fromDiskCache || params.response?.fromPrefetchCache),
        resource_type: params.type || current.resource_type,
      });
    } else if (method === "Network.loadingFinished") {
      requests.set(requestId, {
        ...current,
        encoded_data_length: params.encodedDataLength,
        finished: true,
      });
    } else if (method === "Network.loadingFailed") {
      requests.set(requestId, {
        ...current,
        failed: true,
        finished: true,
        canceled: Boolean(params.canceled),
        blocked_reason: params.blockedReason,
        error_text: params.errorText || "",
      });
    }
  }

  async console(params) {
    const tab = await this.getTab(params.tab_id);
    const cmd = String(params.cmd || "").toLowerCase();
    if (cmd === "start") {
      await this.command(tab.id, "Runtime.enable");
      await this.command(tab.id, "Log.enable");
      this.consoleTabs.add(tab.id);
      this.consoleEntries.set(tab.id, []);
      return { tab_id: tab.id, recording: true };
    }
    if (cmd === "stop") {
      this.consoleTabs.delete(tab.id);
      await Promise.allSettled([
        this.command(tab.id, "Runtime.disable"),
        this.command(tab.id, "Log.disable"),
      ]);
      return { tab_id: tab.id, recording: false, count: this.consoleEntries.get(tab.id)?.length || 0 };
    }
    if (cmd === "list") {
      const filter = String(params.filter || "").toLowerCase();
      const limit = Number.isInteger(params.max_results) ? params.max_results : 100;
      const entries = (this.consoleEntries.get(tab.id) || [])
        .filter((entry) => !filter || JSON.stringify(entry).toLowerCase().includes(filter))
        .slice(-limit);
      return { tab_id: tab.id, recording: this.consoleTabs.has(tab.id), count: entries.length, entries };
    }
    throw new Error("console cmd must be start, stop, or list");
  }

  handleConsoleEvent(tabId, method, params) {
    if (!this.consoleTabs.has(tabId)) return;
    const entries = this.consoleEntries.get(tabId) || [];
    if (method === "Runtime.consoleAPICalled") {
      entries.push({
        source: "console",
        level: params.type || "log",
        timestamp: params.timestamp,
        values: (params.args || []).map((value) => this.remoteValue(value)),
        stack_trace: params.stackTrace,
      });
    } else if (method === "Log.entryAdded") {
      const entry = params.entry || {};
      entries.push({
        source: entry.source || "log",
        level: entry.level || "info",
        text: entry.text || "",
        url: entry.url || "",
        line_number: entry.lineNumber,
        timestamp: entry.timestamp,
        stack_trace: entry.stackTrace,
      });
    } else {
      return;
    }
    if (entries.length > 1000) entries.splice(0, entries.length - 1000);
    this.consoleEntries.set(tabId, entries);
  }

  remoteValue(value) {
    if (Object.prototype.hasOwnProperty.call(value || {}, "value")) return value.value;
    return value?.unserializableValue || value?.description || value?.type || "undefined";
  }

  async dialog(params) {
    const tab = await this.getTab(params.tab_id);
    const cmd = String(params.cmd || "").toLowerCase();
    if (cmd === "get") {
      return { tab_id: tab.id, dialog: this.dialogs.get(tab.id) || null };
    }
    const current = this.dialogs.get(tab.id) || null;
    if (!current) return { tab_id: tab.id, handled: false, reason: "no open dialog" };
    const accept = cmd === "accept";
    const commandParams = { accept };
    if (accept && params.prompt_text !== undefined) commandParams.promptText = String(params.prompt_text);
    await this.command(tab.id, "Page.handleJavaScriptDialog", commandParams);
    this.dialogs.delete(tab.id);
    return { tab_id: tab.id, handled: true, accepted: accept, dialog: current };
  }

  handleDialogEvent(tabId, method, params) {
    if (method === "Page.javascriptDialogOpening") {
      this.dialogs.set(tabId, {
        type: params.type || "alert",
        message: params.message || "",
        default_prompt: params.defaultPrompt || "",
        url: params.url || "",
        has_browser_handler: Boolean(params.hasBrowserHandler),
      });
    } else if (method === "Page.javascriptDialogClosed") {
      this.dialogs.delete(tabId);
    }
  }

  async prepareInput(tabId) {
    // Chrome may leave mouseWheel pending for a background tab. Activate before
    // computing coordinates or cursor feedback, never retry input after timeout.
    await this.command(tabId, "Page.bringToFront");
  }

  // 坐标来自 Nexus 页面运行时（视口 CSS 像素），元素定位、遮挡检查都已在服务端完成。
  async click(params) {
    const tab = await this.getTab(params.tab_id);
    await this.prepareInput(tab.id);
    const point = this.point(params);
    await this.moveCursor(tab.id, point);
    await this.mouse(tab.id, "mouseMoved", point, { button: "none" });
    await this.mouse(tab.id, "mousePressed", point, { button: "left", buttons: 1, clickCount: 1 });
    await this.mouse(tab.id, "mouseReleased", point, { button: "left", buttons: 0, clickCount: 1 });
    return { tab_id: tab.id, clicked: true, ...point };
  }

  async hover(params) {
    const tab = await this.getTab(params.tab_id);
    await this.prepareInput(tab.id);
    const point = this.point(params);
    await this.moveCursor(tab.id, point);
    await this.mouse(tab.id, "mouseMoved", point, { button: "none" });
    return { tab_id: tab.id, hovered: true, ...point };
  }

  async drag(params) {
    const tab = await this.getTab(params.tab_id);
    await this.prepareInput(tab.id);
    const from = this.point(params.from);
    const to = this.point(params.to);
    const steps = Number.isInteger(params.steps) ? params.steps : 10;
    await this.moveCursor(tab.id, from);
    await this.mouse(tab.id, "mouseMoved", from, { button: "none" });
    await this.mouse(tab.id, "mousePressed", from, { button: "left", buttons: 1, clickCount: 1 });
    const cursorMove = this.moveCursor(tab.id, to);
    for (let step = 1; step <= steps; step += 1) {
      const ratio = step / steps;
      const point = { x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio };
      await this.mouse(tab.id, "mouseMoved", point, { button: "left", buttons: 1 });
    }
    await cursorMove;
    await this.mouse(tab.id, "mouseReleased", to, { button: "left", buttons: 0, clickCount: 1 });
    return { tab_id: tab.id, dragged: true, from, to, steps };
  }

  point(value) {
    const x = Number(value?.x);
    const y = Number(value?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("A valid x/y point is required");
    return { x, y };
  }

  mouse(tabId, type, point, extra) {
    return this.command(tabId, "Input.dispatchMouseEvent", { type, x: point.x, y: point.y, ...extra });
  }

  async insertText(params) {
    const tab = await this.getTab(params.tab_id);
    await this.prepareInput(tab.id);
    const text = String(params.text ?? "");
    await this.command(tab.id, "Input.insertText", { text });
    return { tab_id: tab.id, inserted: true, text_length: [...text].length };
  }

  // 按键已由 Nexus 解析（DOM key/code、Windows VK、字符）；这里只把 mod 映射为当前平台的 Cmd/Ctrl。
  async key(params) {
    const tab = await this.getTab(params.tab_id);
    await this.prepareInput(tab.id);
    const spec = params.key || {};
    if (!this.platform) this.platform = (await this.chrome.runtime.getPlatformInfo()).os;
    const bits = { alt: 1, ctrl: 2, meta: 4, shift: 8, mod: this.platform === "mac" ? 4 : 2 };
    let modifiers = 0;
    for (const name of spec.modifiers || []) {
      if (!(name in bits)) throw new Error("Unsupported modifier: " + name);
      modifiers |= bits[name];
    }
    const event = {
      modifiers,
      key: spec.key,
      code: spec.code || "",
      windowsVirtualKeyCode: spec.key_code || 0,
      nativeVirtualKeyCode: spec.key_code || 0,
    };
    // 没有文本的键用 rawKeyDown，避免 Chrome 把 Enter/Tab 之外的控制键当作字符输入。
    await this.command(tab.id, "Input.dispatchKeyEvent", spec.text
      ? { ...event, type: "keyDown", text: spec.text, unmodifiedText: spec.text }
      : { ...event, type: "rawKeyDown" });
    await this.command(tab.id, "Input.dispatchKeyEvent", { ...event, type: "keyUp" });
    return { tab_id: tab.id, key: spec.key, modifiers };
  }

  async moveCursor(tabId, point) {
    if (this.commandContext) this.commandContext.cursorDeadline = performance.now() + CURSOR_ARRIVAL_TIMEOUT_MS;
    try {
      await this.sendCursorMove(tabId, point);
      return;
    } catch {
      if (this.commandContext) {
        this.commandContext.check();
        if (performance.now() >= this.commandContext.cursorDeadline) return;
      }
      try {
        await this.chrome.scripting.executeScript({
          files: ["cursor.js"],
          injectImmediately: true,
          target: { tabId },
        });
        if (this.commandContext && performance.now() >= this.commandContext.cursorDeadline) return;
        await this.sendCursorMove(tabId, point);
      } catch {
        return;
      }
    }
  }

  sendCursorMove(tabId, point) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (error) reject(error); else resolve();
      };
      const timeout = setTimeout(() => finish(new Error("Cursor arrival timed out")), CURSOR_ARRIVAL_TIMEOUT_MS);
      this.commandContext?.cleanups.add(() => finish(new Error("Browser command finished")));
      try {
        this.chrome.tabs.sendMessage(tabId, {
          type: CURSOR_MOVE_MESSAGE,
          x: point.x,
          y: point.y,
        }).then(() => finish(), finish);
      } catch (error) {
        finish(error);
      }
    });
  }

  async hideCursor(tabId) {
    if (this.commandContext) this.commandContext.cursorDeadline = performance.now() + CURSOR_ARRIVAL_TIMEOUT_MS;
    try {
      await this.chrome.tabs.sendMessage(tabId, { type: CURSOR_HIDE_MESSAGE });
    } catch {
      // 未注入光标脚本的页面无需清理。
    }
  }

  async rawCDP(params) {
    const tab = await this.getTab(params.tab_id);
    const method = this.requireText(params.method, "cdp requires method");
    if (method.startsWith("Input.")) await this.prepareInput(tab.id);
    return {
      tab_id: tab.id,
      method,
      result: await this.command(tab.id, method, params.params || {}),
    };
  }

  async clipboard(params) {
    const tab = await this.getTab(params.tab_id);
    const cmd = String(params.cmd || "").toLowerCase();
    await this.ensureOffscreenDocument();
    const response = await this.chrome.runtime.sendMessage({
      target: "nexus-browser-offscreen",
      type: cmd === "write" ? "CLIPBOARD_WRITE" : "CLIPBOARD_READ",
      text: String(params.text ?? ""),
    });
    if (!response?.ok) throw new Error(response?.error || "Clipboard operation failed");
    return cmd === "write"
      ? { tab_id: tab.id, written: true, text_length: [...String(params.text ?? "")].length }
      : { tab_id: tab.id, text: response.text || "" };
  }

  async ensureOffscreenDocument() {
    const offscreenURL = this.chrome.runtime.getURL("offscreen.html");
    const contexts = await this.chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenURL],
    });
    if (contexts.length) return;
    try {
      await this.chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["CLIPBOARD"],
        justification: "Read and write the Browser session clipboard",
      });
    } catch (error) {
      if (!String(error?.message || "").includes("single offscreen document")) throw error;
    }
  }

  async screenshot(params) {
    const tab = await this.getTab(params.tab_id);
    const format = String(params.format || "png").toLowerCase();
    if (format !== "png" && format !== "jpeg") throw new Error("format must be png or jpeg");
    const commandParams = {
      format,
      fromSurface: true,
      captureBeyondViewport: Boolean(params.selector || params.full_page),
    };
    if (format === "jpeg" && Number.isInteger(params.quality)) commandParams.quality = params.quality;
    if (params.selector) {
      commandParams.clip = await this.elementClip(tab.id, params.selector);
    } else if (params.full_page) {
      const metrics = await this.command(tab.id, "Page.getLayoutMetrics");
      const size = metrics.cssContentSize || metrics.contentSize;
      if (!size?.width || !size?.height) throw new Error("Unable to measure full page");
      commandParams.clip = { x: 0, y: 0, width: size.width, height: size.height, scale: 1 };
    }
    const response = await this.command(tab.id, "Page.captureScreenshot", commandParams);
    if (!response.data) throw new Error("Chrome returned an empty screenshot");
    return {
      tab_id: tab.id,
      title: tab.title || "",
      url: tab.url || "",
      mime_type: "image/" + format,
      full_page: Boolean(params.full_page),
      data: response.data,
    };
  }

  async elementClip(tabId, selector) {
    const objectId = await this.resolveElement(tabId, selector);
    try {
      await this.command(tabId, "Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: "function() { this.scrollIntoView({ block: 'center', inline: 'center' }); }",
      });
      const response = await this.command(tabId, "DOM.getBoxModel", { objectId });
      const quad = response.model?.border || response.model?.content;
      if (!Array.isArray(quad) || quad.length < 8) throw new Error("Element has no screenshot layout box");
      const xs = [quad[0], quad[2], quad[4], quad[6]];
      const ys = [quad[1], quad[3], quad[5], quad[7]];
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return {
        x,
        y,
        width: Math.max(...xs) - x,
        height: Math.max(...ys) - y,
        scale: 1,
      };
    } finally {
      await this.releaseObject(tabId, objectId);
    }
  }

  async saveAsPDF(params) {
    const tab = await this.getTab(params.tab_id);
    const format = String(params.paper_format || "a4").toLowerCase();
    const paper = PAPER_FORMATS[format];
    if (!paper) throw new Error("Unsupported paper format: " + format);
    const response = await this.command(tab.id, "Page.printToPDF", {
      paperWidth: paper[0],
      paperHeight: paper[1],
      scale: Number(params.scale || 1),
      landscape: Boolean(params.landscape),
      printBackground: Boolean(params.print_background),
      transferMode: "ReturnAsBase64",
    });
    if (!response.data) throw new Error("Chrome returned an empty PDF");
    const fallback = this.safeFileName(tab.title || "page") + ".pdf";
    const fileName = this.safeFileName(params.file_name || fallback, true);
    return {
      tab_id: tab.id,
      title: tab.title || "",
      url: tab.url || "",
      file_name: fileName.toLowerCase().endsWith(".pdf") ? fileName : fileName + ".pdf",
      mime_type: "application/pdf",
      data: response.data,
    };
  }

  async upload(params) {
    const tab = await this.getTab(params.tab_id);
    const files = Array.isArray(params.files) ? params.files.map(String) : [];
    if (!files.length) throw new Error("upload requires files");
    const objectId = await this.resolveElement(tab.id, params.selector);
    try {
      const checked = await this.command(tab.id, "Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: "function() { return this instanceof HTMLInputElement && this.type === 'file'; }",
        returnByValue: true,
      });
      this.assertRuntimeResult(checked);
      if (!checked.result?.value) throw new Error("upload selector must target an input[type=file]");
      await this.command(tab.id, "DOM.setFileInputFiles", { files, objectId });
      return { tab_id: tab.id, uploaded: true, selector: params.selector, files };
    } finally {
      await this.releaseObject(tab.id, objectId);
    }
  }

  async download(params) {
    const url = this.requireText(params.url, "download requires url");
    const options = {
      url,
      conflictAction: "uniquify",
      saveAs: Boolean(params.save_as),
    };
    if (params.file_name) options.filename = this.safeFileName(params.file_name, true);
    const downloadId = await this.chrome.downloads.download(options);
    return { download_id: downloadId, url, file_name: options.filename || "", started: true };
  }

  async downloads(params) {
    const cmd = String(params.cmd || "").toLowerCase();
    if (cmd === "list") {
      const query = {
        limit: Number.isInteger(params.max_results) ? params.max_results : 100,
        orderBy: ["-startTime"],
      };
      if (params.query) query.query = [String(params.query)];
      if (params.download_state) query.state = params.download_state;
      const items = await this.chrome.downloads.search(query);
      return { count: items.length, items: items.map((item) => this.downloadResult(item)) };
    }
    const downloadId = Number(params.download_id);
    if (cmd === "show") {
      const [item] = await this.chrome.downloads.search({ id: downloadId });
      if (!item) throw new Error("Unknown download: " + downloadId);
      await this.chrome.downloads.show(downloadId);
      return { shown: true, item: this.downloadResult(item) };
    }
    if (cmd === "wait") {
      return { item: await this.waitForDownload(downloadId, params.timeout_ms) };
    }
    throw new Error("downloads cmd must be list, wait, or show");
  }

  waitForDownload(downloadId, rawTimeout) {
    const timeoutMs = Number.isInteger(rawTimeout) ? rawTimeout : 60000;
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = async (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.chrome.downloads.onChanged.removeListener(listener);
        if (error) {
          reject(error);
          return;
        }
        try {
          const [item] = await this.chrome.downloads.search({ id: downloadId });
          if (!item) reject(new Error("Unknown download: " + downloadId));
          else resolve(this.downloadResult(item));
        } catch (searchError) {
          reject(searchError);
        }
      };
      const listener = (delta) => {
        if (delta.id !== downloadId) return;
        const state = delta.state?.current;
        if (state === "complete" || state === "interrupted") void finish();
      };
      const timeout = setTimeout(() => void finish(new Error("Download wait timed out")), timeoutMs);
      this.commandContext?.cleanups.add(() => void finish(new Error("Browser command finished")));
      this.chrome.downloads.onChanged.addListener(listener);
      this.chrome.downloads.search({ id: downloadId }).then(([item]) => {
        if (!item) void finish(new Error("Unknown download: " + downloadId));
        else if (item.state === "complete" || item.state === "interrupted") void finish();
      }, (error) => void finish(error));
    });
  }

  downloadResult(item) {
    return {
      download_id: item.id,
      url: item.url || "",
      final_url: item.finalUrl || "",
      file_name: item.filename || "",
      mime_type: item.mime || "",
      state: item.state || "",
      paused: Boolean(item.paused),
      bytes_received: item.bytesReceived || 0,
      total_bytes: item.totalBytes || 0,
      start_time: item.startTime,
      end_time: item.endTime,
      error: item.error || "",
      exists: item.exists,
    };
  }

  async closeTab(params) {
    const tabId = this.parseTabID(params.tab_id);
    try {
      await this.chrome.tabs.remove(tabId);
      this.clearTab(tabId);
      return { closed: true, tab_id: tabId };
    } catch {
      this.clearTab(tabId);
      return { closed: false, tab_id: tabId, reason: "tab already closed" };
    }
  }

  async closeSession(params) {
    const existing = [];
    for (const tabId of this.sessionTabIDs(params)) {
      try {
        await this.chrome.tabs.get(tabId);
        existing.push(tabId);
      } catch {
        this.clearTab(tabId);
      }
    }
    if (existing.length) await this.chrome.tabs.remove(existing);
    existing.forEach((tabId) => this.clearTab(tabId));
    return { closed: existing.length, tab_ids: existing };
  }

  async finalizeRound(params) {
    const session = this.requireText(params.session, "finalize_round requires session");
    const roundID = this.requireText(params.round_id, "finalize_round requires round_id");
    const tabs = [...this.leaseByTab.entries()]
      .filter(([, lease]) => lease.session === session && lease.roundID === roundID)
      .sort(([left], [right]) => left - right);
    const result = { closed: 0, released: 0, handoff: 0 };
    for (const [tabId, lease] of tabs) {
      if (lease.mark === "handoff") {
        await this.hideCursor(tabId);
        lease.roundID = "";
        lease.mark = "";
        this.leaseByTab.set(tabId, lease);
        result.handoff += 1;
      } else if (lease.mark === "deliverable" || !lease.owned) {
        await this.releaseTab(tabId, lease.owned && lease.mark === "deliverable");
        result.released += 1;
      } else {
        await this.closeTab({ tab_id: tabId });
        result.closed += 1;
      }
    }
    return result;
  }

  async resolveElement(tabId, rawSelector) {
    const selector = this.requireText(rawSelector, "selector is required");
    const response = await this.command(tabId, "Runtime.evaluate", {
      expression: "document.querySelector(" + JSON.stringify(selector) + ")",
      returnByValue: false,
    });
    this.assertRuntimeResult(response);
    if (!response.result?.objectId || response.result.subtype === "null") {
      throw new Error("No element matches selector: " + selector);
    }
    return response.result.objectId;
  }

  async releaseObject(tabId, objectId) {
    try {
      await this.command(tabId, "Runtime.releaseObject", { objectId });
    } catch {
      // 页面跳转会自动释放旧对象。
    }
  }

  assertRuntimeResult(response) {
    if (!response?.exceptionDetails) return;
    const message = response.exceptionDetails.exception?.description ||
      response.exceptionDetails.text ||
      "JavaScript execution failed";
    throw new Error(message);
  }

  async tabResult(tab) {
    let groupTitle = "";
    if (Number.isInteger(tab.groupId) && tab.groupId >= 0) {
      try {
        groupTitle = (await this.chrome.tabGroups.get(tab.groupId)).title || "";
      } catch {
        groupTitle = "";
      }
    }
    const lease = this.leaseByTab.get(tab.id);
    return {
      tab_id: tab.id,
      tab_ref: this.tabRef(tab.id),
      title: tab.title || "",
      url: tab.url || tab.pendingUrl || "",
      active: Boolean(tab.active),
      window_id: tab.windowId,
      group_id: tab.groupId,
      group_title: groupTitle,
      owned: Boolean(lease?.owned),
      round_id: lease?.roundID || "",
      mark: lease?.mark || "",
    };
  }

  claimTab(tabId, params, owned) {
    if (this.quarantinedTabs.has(tabId)) throw new Error("Browser tab requires recovery");
    const session = String(params.session || "").trim();
    if (!session || !Number.isInteger(tabId) || tabId <= 0) return;
    const current = this.leaseByTab.get(tabId);
    const roundID = String(params.round_id || current?.roundID || "").trim();
    this.leaseByTab.set(tabId, {
      session,
      groupTitle: String(params.group_title || current?.groupTitle || "Nexus").trim() || "Nexus",
      owned: Boolean(owned || current?.owned),
      roundID,
      mark: current?.roundID === roundID ? current.mark || "" : "",
    });
  }

  touchLease(params) {
    if (!Number.isInteger(params.tab_id) || params.tab_id <= 0) return;
    const lease = this.leaseByTab.get(params.tab_id);
    const session = String(params.session || "").trim();
    const roundID = String(params.round_id || "").trim();
    if (!lease || !session || lease.session !== session || !roundID) return;
    if (lease.roundID !== roundID) lease.mark = "";
    lease.roundID = roundID;
    this.leaseByTab.set(params.tab_id, lease);
  }

  async inheritCreatedTab(details) {
    const sourceTabId = details?.sourceTabId;
    const tabId = details?.tabId;
    const lease = this.leaseByTab.get(sourceTabId);
    if (this.quarantinedTabs.has(sourceTabId)) return;
    if (!lease || !Number.isInteger(tabId) || tabId <= 0) return;
    this.claimTab(tabId, {
      session: lease.session,
      group_title: lease.groupTitle,
      round_id: lease.roundID,
    }, true);
    try {
      await this.groupTab(tabId, lease.session, lease.groupTitle);
      const tab = await this.chrome.tabs.get(tabId);
      this.eventSink("tab_created", {
        session: lease.session,
        source_tab_ref: this.tabRef(sourceTabId),
        tab: await this.tabResult(tab),
        owned: true,
      });
    } catch {
      this.clearTab(tabId);
    }
  }

  handleTabRemoved(tabId) {
    const lease = this.leaseByTab.get(tabId);
    const tabRef = this.tabTokens.has(tabId) ? this.tabRef(tabId) : "";
    if (lease && tabRef) {
      this.eventSink("tab_removed", { session: lease.session, tab_ref: tabRef });
    }
    this.clearTab(tabId);
  }

  async handleTabUpdated(tabId, change, tab) {
    if (change.url || change.status === "loading") this.isolatedContexts.delete(tabId);
    const lease = this.leaseByTab.get(tabId);
    if (!lease || !(change.url || change.title || change.status)) return;
    try {
      const current = tab?.id === tabId ? tab : await this.chrome.tabs.get(tabId);
      this.eventSink("tab_updated", {
        session: lease.session,
        tab: await this.tabResult(current),
        status: change.status || current.status || "",
      });
    } catch {
      this.handleTabRemoved(tabId);
    }
  }

  async handleTabActivated(tabId) {
    const lease = this.leaseByTab.get(tabId);
    if (!lease) return;
    try {
      this.eventSink("tab_activated", {
        session: lease.session,
        tab: await this.tabResult(await this.chrome.tabs.get(tabId)),
      });
    } catch {
      this.handleTabRemoved(tabId);
    }
  }

  async groupTab(tabId, rawSession, rawTitle) {
    const session = String(rawSession || "").trim();
    if (!session) return;
    const title = String(rawTitle || "Nexus").trim() || "Nexus";
    let groupId = this.groupBySession.get(session);
    try {
      if (groupId === undefined) {
        groupId = await this.chrome.tabs.group({ tabIds: [tabId] });
      } else {
        await this.chrome.tabs.group({ tabIds: [tabId], groupId });
      }
    } catch {
      groupId = await this.chrome.tabs.group({ tabIds: [tabId] });
    }
    this.groupBySession.set(session, groupId);
    const hash = [...session].reduce((sum, character) => sum + character.codePointAt(0), 0);
    await this.chrome.tabGroups.update(groupId, {
      title,
      color: GROUP_COLORS[hash % GROUP_COLORS.length],
      collapsed: false,
    });
  }

  matchesURL(rawURL, rawPattern) {
    const url = String(rawURL || "");
    const pattern = String(rawPattern || "").trim();
    if (!url || !pattern) return false;
    if (pattern.includes("*")) {
      const source = pattern
        .split("*")
        .map((part) => part.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&"))
        .join(".*");
      return new RegExp(source, "i").test(url);
    }
    if (url.toLowerCase().includes(pattern.toLowerCase())) return true;
    try {
      const expected = new URL(pattern).hostname.toLowerCase();
      const actual = new URL(url).hostname.toLowerCase();
      return actual === expected || actual.endsWith("." + expected);
    } catch {
      try {
        const actual = new URL(url).hostname.toLowerCase();
        const expected = pattern.toLowerCase().replace(/^\./, "");
        return actual === expected || actual.endsWith("." + expected);
      } catch {
        return false;
      }
    }
  }

  async attachDebugger(tabId) {
    if (this.quarantinedTabs.has(tabId)) throw new Error("Browser tab requires recovery; inspect the page and reload Nexus Browser extension");
    if (this.attachedTabs.has(tabId)) return;
    try {
      await this.chrome.debugger.detach({ tabId });
    } catch {
      // 扩展重启后可能不知道上一条调试会话，先清理再连接。
    }
    try {
      await this.chrome.debugger.attach({ tabId }, "1.3");
      this.attachedTabs.add(tabId);
      await this.chrome.debugger.sendCommand({ tabId }, "Page.enable");
      await this.chrome.debugger.sendCommand({ tabId }, "Runtime.enable");
      await this.chrome.debugger.sendCommand({ tabId }, "Log.enable");
      this.consoleTabs.add(tabId);
      if (!this.consoleEntries.has(tabId)) this.consoleEntries.set(tabId, []);
    } catch (error) {
      this.attachedTabs.delete(tabId);
      try {
        await this.chrome.debugger.detach({ tabId });
      } catch {
        // attach 失败时不一定存在可清理的调试会话。
      }
      throw new Error("Cannot attach debugger to tab " + tabId + ": " + error.message);
    }
  }

  async releaseTab(tabId, removeFromGroup = false) {
    await this.hideCursor(tabId);
    if (this.attachedTabs.has(tabId)) {
      try {
        await this.chrome.debugger.detach({ tabId });
      } catch {
        // 页面关闭或调试会话先行结束时，只需清理本地租约。
      }
    }
    if (removeFromGroup) {
      try {
        await this.chrome.tabs.ungroup(tabId);
      } catch {
        // 标签页已离组或关闭时仍可直接交还用户。
      }
    }
    this.clearTab(tabId);
  }

  async command(tabId, method, params = {}) {
    await this.attachDebugger(tabId);
    return this.chrome.debugger.sendCommand({ tabId }, method, params);
  }

  async getTab(rawTabId) {
    return this.chrome.tabs.get(this.parseTabID(rawTabId));
  }

  parseTabID(value) {
    if (!Number.isInteger(value) || value <= 0) throw new Error("A valid tab_id is required");
    return value;
  }

  tabRef(tabId) {
    tabId = this.parseTabID(tabId);
    if (!this.browserInstanceID || !this.browserGeneration) {
      throw new Error("Browser identity is not initialized");
    }
    let token = this.tabTokens.get(tabId);
    if (!token) {
      token = crypto.randomUUID();
      this.tabTokens.set(tabId, token);
    }
    return JSON.stringify([this.browserInstanceID, this.browserGeneration, tabId, token]);
  }

  parseTabRef(value) {
    let parts;
    try {
      parts = JSON.parse(this.requireText(value, "A valid tab_ref is required"));
    } catch {
      throw new Error("A valid tab_ref is required; run list_tabs again");
    }
    if (!Array.isArray(parts) || parts.length !== 4 ||
        parts[0] !== this.browserInstanceID || parts[1] !== this.browserGeneration ||
        !Number.isInteger(parts[2]) || parts[2] <= 0 ||
        this.tabTokens.get(parts[2]) !== parts[3]) {
      throw new Error("Stale tab_ref; run list_tabs or attach_active again");
    }
    return parts[2];
  }

  tabRefs(values) {
    if (!Array.isArray(values)) return [];
    const tabIds = [];
    for (const value of values) {
      try {
        tabIds.push(this.parseTabRef(value));
      } catch {
        // 已关闭或来自旧扩展代次的标签页不再属于当前 Session。
      }
    }
    return [...new Set(tabIds)];
  }

  sessionTabIDs(params) {
    const tabIds = new Set(this.tabRefs(params.tab_refs));
    const session = String(params.session || "").trim();
    if (session) {
      for (const [tabId, lease] of this.leaseByTab) {
        if (lease.session === session) tabIds.add(tabId);
      }
    }
    return [...tabIds];
  }

  requireText(value, message) {
    const result = String(value ?? "").trim();
    if (!result) throw new Error(message);
    return result;
  }

  safeFileName(value, preserveExtension = false) {
    const cleaned = String(value || "page").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim();
    const result = cleaned || "page";
    return preserveExtension ? result : result.replace(/\.pdf$/i, "");
  }

  waitForLoad(tabId) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.chrome.tabs.onUpdated.removeListener(listener);
        if (error) reject(error); else resolve();
      };
      const timeout = setTimeout(() => {
        finish(new Error("Page load timed out after 30 seconds"));
      }, 30000);
      const listener = (updatedTabId, change) => {
        if (updatedTabId !== tabId || change.status !== "complete") return;
        finish();
      };
      this.commandContext?.cleanups.add(() => finish(new Error("Browser command finished")));
      this.chrome.tabs.onUpdated.addListener(listener);
      this.chrome.tabs.get(tabId).then((current) => {
        if (current.status === "complete") finish();
      }, finish);
    });
  }

  waitForNextLoad(tabId) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.chrome.tabs.onUpdated.removeListener(listener);
        if (error) reject(error); else resolve();
      };
      const timeout = setTimeout(() => finish(new Error("Page load timed out after 30 seconds")), 30000);
      const listener = (updatedTabId, change) => {
        if (updatedTabId === tabId && change.status === "complete") finish();
      };
      this.commandContext?.cleanups.add(() => finish(new Error("Browser command finished")));
      this.chrome.tabs.onUpdated.addListener(listener);
    });
  }

  clearTab(tabId) {
    this.attachedTabs.delete(tabId);
    this.isolatedContexts.delete(tabId);
    this.networkTabs.delete(tabId);
    this.networkRequests.delete(tabId);
    this.consoleTabs.delete(tabId);
    this.consoleEntries.delete(tabId);
    this.dialogs.delete(tabId);
    this.leaseByTab.delete(tabId);
    this.tabTokens.delete(tabId);
  }
}

// A command owns its deadline and every Chrome continuation. Rejecting a wait alone
// cannot cancel Chrome: expired commands lose all authority to continue in JS.
class BrowserCommandContext {
  constructor(message, report, quarantine) {
    this.id = message.id;
    this.startedAt = performance.now();
    this.deadline = this.startedAt + Math.max(1, Math.min(90000, message.budget_ms));
    this.report = report;
    this.quarantine = quarantine;
    this.error = null;
    this.started = false;
    this.cleanups = new Set();
    this.listeners = new Set();
    this.apiCache = new WeakMap();
    this.closed = false;
    this.timer = setTimeout(() => this.cancel("Browser command deadline exceeded"), this.remaining());
  }

  remaining() { return Math.max(0, this.deadline - performance.now()); }

  check() {
    if (this.closed) throw this.error || new Error("Browser command already finished");
    if (!this.error && this.remaining() <= 0) this.cancel("Browser command deadline exceeded");
    if (this.error) throw this.error;
  }

  stage(stage, method = "") {
    this.report({ stage, method, elapsed_ms: Math.round(performance.now() - this.startedAt) });
  }

  cancel(reason) {
    if (this.error) return;
    this.error = new Error(reason + (this.started ? "; result unknown; do not replay the action" : "; command not started"));
    if (this.started) this.quarantine();
    this.stage(this.started ? "unknown" : "cancelled");
    for (const reject of this.listeners) reject(this.error);
    this.listeners.clear();
    this.dispose();
  }

  dispose() {
    this.closed = true;
    clearTimeout(this.timer);
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups.clear();
  }

  wait(promise) {
    return new Promise((resolve, reject) => {
      // Always observe the underlying promise, including an already-cancelled
      // caller, so abandoned event waits cannot become unhandled rejections.
      Promise.resolve(promise).then(value => {
        this.listeners.delete(reject);
        try { this.check(); resolve(value); } catch (error) { reject(error); }
      }, error => { this.listeners.delete(reject); reject(this.error || error); });
      try { this.check(); this.listeners.add(reject); } catch (error) { reject(error); }
    });
  }

  native(method, invoke, optional = false, budget = 15000) {
    this.check();
    this.stage("api_start", method);
    this.check();
    const timeoutMs = Math.min(this.remaining(), budget);
    const promise = new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.cleanups.delete(cleanup);
        this.stage(error ? "api_error" : "api_end", method);
        if (error) reject(error); else resolve(value);
      };
      const cleanup = () => finish(this.error || new Error("Command finished"));
      const timer = setTimeout(() => {
        if (!optional) this.cancel("Browser API timed out: " + method);
        finish(new Error("Browser API timed out: " + method));
      }, timeoutMs);
      this.cleanups.add(cleanup);
      try { Promise.resolve(invoke()).then(value => finish(null, value), error => finish(error)); }
      catch (error) { finish(error); }
    });
    return this.wait(promise);
  }

  chromeAPI(api, path = "") {
    if (this.apiCache.has(api)) return this.apiCache.get(api);
    const context = this;
    const eventListeners = new Map();
    const proxy = new Proxy(api, {
      get(target, key) {
        const value = target[key];
        const method = path ? path + "." + String(key) : String(key);
        if (typeof value !== "function") return value && typeof value === "object" ? context.chromeAPI(value, method) : value;
        if (key === "removeListener") return listener => {
          value.call(target, eventListeners.get(listener) || listener);
        };
        if (key === "addListener") return listener => {
          context.check();
          const guarded = (...args) => { if (!context.error && !context.closed) listener(...args); };
          eventListeners.set(listener, guarded);
          value.call(target, guarded);
          context.cleanups.add(() => target.removeListener(guarded));
        };
        if (method === "runtime.getURL") return (...args) => { context.check(); return value.apply(target, args); };
        return (...args) => {
          const cursor = method === "scripting.executeScript" ||
            (method === "tabs.sendMessage" && [CURSOR_MOVE_MESSAGE, CURSOR_HIDE_MESSAGE].includes(args[1]?.type));
          const budget = cursor ? Math.max(1, (context.cursorDeadline || performance.now() + 1500) - performance.now()) :
            method === "debugger.sendCommand" && ["Runtime.evaluate", "Runtime.callFunctionOn", "Page.printToPDF", "Page.captureScreenshot"].includes(args[1]) ? context.remaining() : 15000;
          return context.native(method === "debugger.sendCommand" ? args[1] : method,
            () => value.apply(target, args), cursor, budget);
        };
      },
    });
    this.apiCache.set(api, proxy);
    return proxy;
  }

  controller(controller) {
    const context = this;
    const api = this.chromeAPI(chrome);
    const methodCache = new Map();
    return new Proxy(controller, {
      get(target, key, receiver) {
        if (key === "commandContext") return context;
        if (key === "chrome") return api;
        context.check();
        const value = Reflect.get(target, key, receiver);
        if (typeof value !== "function") return value;
        if (!methodCache.has(key)) methodCache.set(key, (...args) => {
          context.check();
          const result = value.apply(receiver, args);
          if (result?.then) {
            const pending = context.wait(result);
            // Event waits can be created before the navigation call is awaited.
            pending.catch(() => {});
            return pending;
          }
          context.check();
          return result;
        });
        return methodCache.get(key);
      },
      set(target, key, value) { context.check(); target[key] = value; return true; },
    });
  }
}

class BrowserClient {
  constructor(controller) {
    this.controller = controller;
    this.socket = null;
    this.pendingSocket = null;
    this.currentURL = "";
    this.connecting = false;
    this.generation = 0;
    this.queue = [];
    this.commands = new Map();
    this.running = false;
    this.quarantinedSessions = new Set();
    this.quarantinedTabs = this.controller.quarantinedTabs;
    this.controller.setEventSink((event, data) => {
      if (this.socket) this.send(this.socket, { type: "browser.event", event, data });
    });
  }

  async start() {
    const stored = await chrome.storage.local.get(STORAGE_INSTANCE_ID);
    let instanceID = String(stored[STORAGE_INSTANCE_ID] || "").trim();
    if (!instanceID) {
      instanceID = crypto.randomUUID();
      await chrome.storage.local.set({ [STORAGE_INSTANCE_ID]: instanceID });
    }
    this.controller.setIdentity(instanceID, BROWSER_GENERATION);
    // 同一台机器上的多个 Chrome 配置各自连接 Nexus；聚焦事件告诉宿主用户此刻在用哪个配置。
    chrome.windows.onFocusChanged.addListener((windowId) => {
      if (windowId !== chrome.windows.WINDOW_ID_NONE && this.socket) {
        this.send(this.socket, { type: "browser.event", event: "focus", data: {} });
      }
    });
    chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === RECONNECT_ALARM) void this.reconcile();
    });
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.target === "nexus-browser-offscreen") return false;
      this.handleControlMessage(message).then(sendResponse, (error) => {
        sendResponse({ ok: false, error: error?.message || String(error) });
      });
      return true;
    });
    await this.setBadge("…", "#64748b");
    await this.reconcile();
  }

  async handleControlMessage(message) {
    switch (message?.type) {
      case "GET_STATUS":
        return { ok: true, ...await this.status() };
      case "CONNECT":
        await this.configure(message.url, true);
        return { ok: true, ...await this.status() };
      case "DISCONNECT":
        await this.configure(undefined, false);
        return { ok: true, ...await this.status() };
      case "TEST_CONNECTION":
        await this.testConnection(message.url || DEFAULT_ENDPOINTS[0]);
        return { ok: true };
      case "SET_LABEL":
        await chrome.storage.local.set({ [STORAGE_LABEL]: String(message.label || "").trim().slice(0, 40) });
        await this.configure(undefined, true);
        return { ok: true, ...await this.status() };
      case "RESET_URL":
        await chrome.storage.local.remove(STORAGE_URL);
        await this.configure(undefined, true);
        return { ok: true, ...await this.status() };
      case "OPEN_IN_NEXUS":
        await this.openInNexus();
        return { ok: true };
      default:
        throw new Error("Unknown extension command");
    }
  }

  async configure(rawURL, enabled) {
    if (rawURL !== undefined) {
      const url = String(rawURL || "").trim();
      if (url) {
        await chrome.storage.local.set({ [STORAGE_URL]: this.normalizeEndpoint(url) });
      } else {
        await chrome.storage.local.remove(STORAGE_URL);
      }
    }
    await chrome.storage.local.set({ [STORAGE_ENABLED]: enabled });
    this.generation += 1;
    this.closeSocket();
    if (enabled) {
      await this.reconcile();
    } else {
      await this.setBadge("OFF", "#94a3b8");
    }
  }

  async status() {
    const config = await chrome.storage.local.get([STORAGE_URL, STORAGE_ENABLED, STORAGE_LABEL]);
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const activeURL = String(activeTab?.url || "");
    return {
      connected: this.socket?.readyState === WebSocket.OPEN,
      enabled: config[STORAGE_ENABLED] !== false,
      extension_version: chrome.runtime.getManifest().version,
      configured_url: config[STORAGE_URL] || "",
      label: config[STORAGE_LABEL] || "",
      current_url: this.currentURL,
      default_url: DEFAULT_ENDPOINTS[0],
      active_tab: activeTab?.id === undefined ? null : {
        controlled: this.controller.leaseByTab.has(activeTab.id),
        controllable: isControllableURL(activeURL),
        title: activeTab.title || "",
        url: activeURL,
      },
    };
  }

  async openInNexus(info = {}, tab) {
    const activeTab = tab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    const prompt = buildNexusContextPrompt(info, activeTab);
    if (!prompt || ![info?.linkUrl, info?.srcUrl, info?.pageUrl, activeTab?.url].some(isControllableURL)) {
      throw new Error("当前页面不支持交给 Nexus");
    }
    await chrome.tabs.create({ url: buildNexusLaunchURL(prompt) });
  }

  async reconcile() {
    if (this.connecting || this.socket?.readyState === WebSocket.OPEN) return;
    const generation = this.generation;
    const config = await chrome.storage.local.get([STORAGE_URL, STORAGE_ENABLED]);
    if (config[STORAGE_ENABLED] === false) {
      await this.setBadge("OFF", "#94a3b8");
      return;
    }
    this.connecting = true;
    try {
      const endpoints = config[STORAGE_URL]
        ? [this.normalizeEndpoint(config[STORAGE_URL])]
        : DEFAULT_ENDPOINTS;
      for (const endpoint of endpoints) {
        if (generation !== this.generation) return;
        if (await this.tryEndpoint(endpoint, generation)) return;
      }
      this.currentURL = "";
      await this.setBadge("—", "#94a3b8");
    } finally {
      this.connecting = false;
      if (generation !== this.generation) setTimeout(() => void this.reconcile(), 0);
    }
  }

  async tryEndpoint(endpoint, generation) {
    const label = String((await chrome.storage.local.get(STORAGE_LABEL))[STORAGE_LABEL] || "");
    return new Promise((resolve) => {
      const socket = new WebSocket(endpoint, SUBPROTOCOL);
      this.pendingSocket = socket;
      let accepted = false;
      let settled = false;
      const finish = (success) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (this.pendingSocket === socket) this.pendingSocket = null;
        resolve(success);
      };
      const timeout = setTimeout(() => {
        socket.close();
        finish(false);
      }, 4000);

      socket.addEventListener("open", () => {
        socket.send(JSON.stringify({
          type: "browser.ready",
          protocol_version: PROTOCOL_VERSION,
          extension_version: chrome.runtime.getManifest().version,
          browser_name: browserNameFromUserAgent(globalThis.navigator?.userAgent),
          browser_instance_id: this.controller.browserInstanceID,
          browser_generation: this.controller.browserGeneration,
          browser_label: label,
        }));
      });
      socket.addEventListener("message", (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!accepted && message.type === "browser.accepted") {
          if (generation !== this.generation) {
            socket.close();
            finish(false);
            return;
          }
          accepted = true;
          this.socket = socket;
          this.currentURL = endpoint;
          this.handleMessage(socket, { type: "browser.ping" });
          void chrome.windows.getLastFocused().then((window) => {
            if (window?.focused) this.send(socket, { type: "browser.event", event: "focus", data: {} });
          }, () => {});
          void this.setBadge("ON", "#16a34a");
          finish(true);
          return;
        }
        if (accepted) this.handleMessage(socket, message);
      });
      socket.addEventListener("close", () => {
        this.cancelSocket(socket);
        if (this.socket === socket) {
          this.socket = null;
          this.currentURL = "";
          void this.setBadge("—", "#94a3b8");
          setTimeout(() => void this.reconcile(), 1000);
        }
        if (!accepted) finish(false);
      });
      socket.addEventListener("error", () => {
        if (!accepted) {
          socket.close();
          finish(false);
        }
      });
    });
  }

  handleMessage(socket, message) {
    if (socket !== this.socket) return;
    if (message.type === "browser.ping") {
      this.send(socket, { type: "browser.pong", data: {
        execution_state: this.quarantinedSessions.size ? "recovery_required" : this.commands.size ? "busy" : "ready",
        queued: this.queue.length,
      } });
      return;
    }
    if (message.type === "browser.cancel") {
      this.commands.get(message.id)?.context.cancel("Browser command cancelled by host");
      return;
    }
    if (message.type !== "browser.command" || !message.id || !message.action ||
        !Number.isFinite(message.budget_ms) || this.commands.has(message.id)) return;
    if (this.commands.size >= 64) {
      this.send(socket, { type: "browser.result", id: message.id, error: "Browser queue is full; command not started" });
      return;
    }
    const params = message.params || {};
    const job = { socket, message };
    job.context = new BrowserCommandContext(message,
      data => this.send(socket, { type: "browser.progress", id: message.id, data }),
      () => {
        this.quarantinedSessions.add(params.session || "");
        if (Number.isInteger(params.tab_id)) this.quarantinedTabs.add(params.tab_id);
        for (const [tabId, lease] of this.controller.leaseByTab) {
          if (lease.session === params.session) this.quarantinedTabs.add(tabId);
        }
        for (const tabId of this.quarantinedTabs) {
          if (this.controller.attachedTabs.has(tabId)) void this.releaseQuarantinedDebugger(tabId);
        }
      });
    this.commands.set(message.id, job);
    job.context.stage("queued");
    // Directory reads and health remain available while an action is stalled.
    if (message.action === "list_tabs") void this.runJob(job);
    else { this.queue.push(job); void this.drain(); }
  }

  async drain() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) await this.runJob(this.queue.shift());
    } finally { this.running = false; }
  }

  async runJob(job) {
    const { socket, message, context } = job;
    try {
      context.check();
      if (socket !== this.socket) throw new Error("Browser connection replaced; command not started");
      const params = { ...(message.params || {}) };
      if (params.tab_ref !== undefined) params.tab_id = this.controller.parseTabRef(params.tab_ref);
      if (message.action !== "list_tabs" && (this.quarantinedSessions.has(params.session || "") ||
          this.quarantinedTabs.has(params.tab_id))) {
        throw new Error("Browser session requires recovery after an unknown result; inspect the page and reload Nexus Browser extension before continuing; command not started");
      }
      context.started = true;
      context.stage("running");
      const scoped = context.controller(this.controller);
      const result = await context.wait(scoped.execute(message.action, params));
      context.check();
      context.stage("completed");
      this.send(socket, { type: "browser.result", id: message.id, result });
    } catch (error) {
      this.send(socket, { type: "browser.result", id: message.id, error: error?.message || String(error) });
    } finally {
      context.dispose();
      this.commands.delete(message.id);
    }
  }

  async releaseQuarantinedDebugger(tabId) {
    // Best-effort release of pressed input/debugger state; never clears quarantine
    // or retries the original action, even after a successful detach.
    if (this.releasingTabs?.has(tabId)) return;
    this.releasingTabs ||= new Set();
    this.releasingTabs.add(tabId);
    let timer;
    try {
      await Promise.race([
        chrome.debugger.detach({ tabId }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("detach timed out")), 1500); }),
      ]);
      this.controller.attachedTabs.delete(tabId);
    } catch {
      // Unknown cleanup stays quarantined until an explicit extension reload.
    } finally { clearTimeout(timer); }
  }

  cancelSocket(socket) {
    if (socket === this.socket) this.controller.cancelEvents();
    for (const job of this.commands.values()) {
      if (job.socket === socket) job.context.cancel("Browser connection closed");
    }
  }

  testConnection(rawURL) {
    const endpoint = this.normalizeEndpoint(rawURL);
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(endpoint, SUBPROTOCOL);
      const timeout = setTimeout(() => {
        socket.close();
        reject(new Error("Connection test timed out"));
      }, 4000);
      socket.addEventListener("open", () => {
        clearTimeout(timeout);
        socket.close();
        resolve();
      });
      socket.addEventListener("error", () => {
        clearTimeout(timeout);
        socket.close();
        reject(new Error("Unable to connect"));
      });
    });
  }

  normalizeEndpoint(rawURL) {
    const parsed = new URL(String(rawURL || "").trim());
    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
      throw new Error("URL must use ws:// or wss://");
    }
    return parsed.href;
  }

  closeSocket() {
    const socket = this.socket;
    const pendingSocket = this.pendingSocket;
    this.controller.cancelEvents();
    this.socket = null;
    this.pendingSocket = null;
    this.currentURL = "";
    if (socket) { this.cancelSocket(socket); socket.close(); }
    if (pendingSocket && pendingSocket !== socket) pendingSocket.close();
  }

  send(socket, payload) {
    try {
      if (socket === this.socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
    } catch {
      this.cancelSocket(socket);
      socket.close();
    }
  }

  async setBadge(text, color) {
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
  }
}

const browserClient = new BrowserClient(new BrowserController());
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.remove(CONTEXT_MENU_ID, () => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({
      contexts: ["page", "selection", "link", "image"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
      id: CONTEXT_MENU_ID,
      title: "在 Nexus 中询问",
    });
  });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === CONTEXT_MENU_ID) {
    void browserClient.openInNexus(info, tab).catch((error) => {
      console.warn("Unable to open Nexus context", error);
    });
  }
});
void browserClient.start();
