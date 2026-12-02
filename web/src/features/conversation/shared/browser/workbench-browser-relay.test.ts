// INPUT: 桌面桥接替身（window.__NEXUS_DESKTOP_BRIDGE__）、工作台 Store 与假 WebSocket。
// OUTPUT: 工作台浏览器中继的原语执行、Agent 标签保活/回收、错误回执与握手协议回归。
// POS: workbench-browser-relay 行为测试；原生窗格状态通过 nexus:desktop-browser-state 事件模拟。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DESKTOP_BROWSER_STATE_EVENT } from "@/lib/desktop-bridge";
import { agentBrowserTabId, useWorkbenchStore } from "@/store/workbench";

import {
  executeWorkbenchBrowserCommand,
  startWorkbenchBrowserRelay,
  type WorkbenchBrowserCommand,
} from "./workbench-browser-relay";

const PANE_ID = agentBrowserTabId("room-1", "agent-1");

function emitState(state: Record<string, unknown>) {
  window.dispatchEvent(new CustomEvent(DESKTOP_BROWSER_STATE_EVENT, {
    detail: { can_go_back: false, can_go_forward: false, pane_id: PANE_ID, title: "", ...state },
  }));
}

function command(op: string, params: Record<string, unknown> = {}): WorkbenchBrowserCommand {
  return { agent_id: "agent-1", budget_ms: 10_000, id: `cmd-${op}`, op, params, room_id: "room-1" };
}

let invoke: ReturnType<typeof vi.fn>;

beforeEach(() => {
  invoke = vi.fn(async (request: { kind: string; payload: Record<string, unknown> }) => {
    if (request.kind === "browser.create" || request.kind === "browser.navigate") {
      const url = request.payload.url;
      setTimeout(() => {
        emitState({ is_loading: true, url });
        emitState({ is_loading: false, title: "Example", url });
      }, 0);
    }
    if (request.kind === "browser.evaluate") return { value: "{\"ok\":true}" };
    return {};
  });
  window.__NEXUS_DESKTOP_BRIDGE__ = { invoke } as unknown as typeof window.__NEXUS_DESKTOP_BRIDGE__;
  useWorkbenchStore.setState({ byRoom: {} });
});

afterEach(async () => {
  await executeWorkbenchBrowserCommand(command("close"));
  delete window.__NEXUS_DESKTOP_BRIDGE__;
});

describe("executeWorkbenchBrowserCommand", () => {
  it("navigate 先创建离屏窗格并打开 Agent 标签，等加载结束后返回页面状态", async () => {
    const outcome = await executeWorkbenchBrowserCommand(command("navigate", { url: "example.com" }));

    expect(outcome.result).toMatchObject({ loading: false, open: true, title: "Example", url: "https://example.com/" });
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
      kind: "browser.create",
      payload: expect.objectContaining({ bounds: { height: 0, width: 0, x: 0, y: 0 }, pane_id: PANE_ID }),
    }));
    const room = useWorkbenchStore.getState().byRoom["room-1"];
    expect(room?.activeTabId).toBe(PANE_ID);
    expect(room?.isOpen).toBe(true);
    expect(room?.tabs[0]).toMatchObject({ agentId: "agent-1", kind: "browser", url: "https://example.com/" });

    await executeWorkbenchBrowserCommand(command("navigate", { url: "https://example.org" }));
    expect(invoke.mock.calls.filter(([request]) => request.kind === "browser.create")).toHaveLength(1);
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ kind: "browser.navigate" }));
  });

  it("页面原语在没有窗格也没有标签地址时提示先 navigate", async () => {
    const outcome = await executeWorkbenchBrowserCommand(command("evaluate", { script: "return '1'" }));
    expect(outcome.error).toContain("先用 navigate");
    expect(invoke).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "browser.evaluate" }));
  });

  it("evaluate 把脚本与脚本世界交给宿主并原样回传", async () => {
    await executeWorkbenchBrowserCommand(command("navigate", { url: "https://example.com" }));
    const outcome = await executeWorkbenchBrowserCommand(command("evaluate", { script: "return '1'", world: "page" }));
    expect(outcome.result).toEqual({ value: "{\"ok\":true}" });
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
      kind: "browser.evaluate",
      payload: { pane_id: PANE_ID, script: "return '1'", world: "page" },
    }));
  });

  it("导航失败以错误回执，不伪装成成功", async () => {
    invoke.mockImplementationOnce(async () => {
      setTimeout(() => emitState({ error: "DNS failure", is_loading: false, url: "https://bad.test/" }), 0);
      return {};
    });
    const outcome = await executeWorkbenchBrowserCommand(command("navigate", { url: "https://bad.test" }));
    expect(outcome.error).toContain("DNS failure");
  });

  it("close 回收原生窗格并移除 Agent 标签", async () => {
    await executeWorkbenchBrowserCommand(command("navigate", { url: "https://example.com" }));
    const outcome = await executeWorkbenchBrowserCommand(command("close"));
    expect(outcome.result).toEqual({ closed: true });
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ kind: "browser.destroy" }));
    expect(useWorkbenchStore.getState().byRoom["room-1"]?.tabs ?? []).toHaveLength(0);
  });

  it("真实输入原语原样转交宿主：点击坐标、按键规格、文本与 CDP", async () => {
    await executeWorkbenchBrowserCommand(command("navigate", { url: "https://example.com" }));
    const key = { code: "Enter", key: "Enter", key_code: 13, mac_chars: "\r", mac_key_code: 36, token: "Enter" };
    expect((await executeWorkbenchBrowserCommand(command("click", { x: 10.5, y: 20 }))).error).toBeUndefined();
    expect((await executeWorkbenchBrowserCommand(command("key", { key }))).error).toBeUndefined();
    expect((await executeWorkbenchBrowserCommand(command("text", { text: "hello" }))).error).toBeUndefined();
    expect((await executeWorkbenchBrowserCommand(command("cdp", { method: "Page.reload", params: {} }))).error)
      .toBeUndefined();
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
      kind: "browser.click", payload: { pane_id: PANE_ID, x: 10.5, y: 20 },
    }));
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ kind: "browser.key", payload: { key, pane_id: PANE_ID } }));
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
      kind: "browser.insert_text", payload: { pane_id: PANE_ID, text: "hello" },
    }));
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
      kind: "browser.cdp", payload: { method: "Page.reload", pane_id: PANE_ID, params: {} },
    }));
    expect((await executeWorkbenchBrowserCommand(command("click", { x: "a" }))).error).toContain("坐标");
  });

  it("未知原语直接报错", async () => {
    expect((await executeWorkbenchBrowserCommand(command("bogus"))).error).toContain("bogus");
  });
});

describe("startWorkbenchBrowserRelay", () => {
  it("打开后发送握手，并把指令结果按 id 回执", async () => {
    const sent: string[] = [];
    const socket = { close: vi.fn(), readyState: 1, send: (data: string) => sent.push(data) } as unknown as WebSocket;
    const stop = startWorkbenchBrowserRelay(() => socket);

    socket.onopen?.(new Event("open"));
    expect(JSON.parse(sent[0] ?? "{}")).toEqual({ protocol_version: "2", type: "workbench_browser.ready" });

    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ ...command("state"), type: "workbench_browser.command" }),
    }));
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(JSON.parse(sent[1] ?? "{}")).toMatchObject({
      id: "cmd-state",
      result: { open: false },
      type: "workbench_browser.result",
    });

    stop();
    expect(socket.close).toHaveBeenCalled();
  });
});
