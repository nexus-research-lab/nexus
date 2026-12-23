// INPUT: simulated desktop wakeups and committed DM projections.
// OUTPUT: assertions on ownership, correlated streaming and interruption.
// POS: desktop assist adapter regression tests without native privileges.
import { act, cleanup, renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { RequestAcceptanceUnknownError } from "@/hooks/agent/actions/use-pending-request-acks";
import { canLaunchAssist, launchAssist, registerAssistHost, type AssistCommand } from "@/lib/desktop-bridge/assist";
import { AUTH_CONTEXT, type AuthContextValue } from "@/shared/auth/auth-context";

import { useDesktopAssist } from "./use-desktop-assist";

const settings = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/conversation/session-api", () => ({ getSessionRuntimeSettingsApi: settings }));
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/desktop-bridge/desktop-bridge", () => ({ invokeDesktopBridge: invoke }));
vi.mock("@/config/desktop-runtime", () => ({ getDesktopPlatform: () => "macos" }));
vi.mock("@/config/runtime-options", () => ({ isMainAgent: (id: string) => id === "main" }));

let unregister: (() => void) | undefined;
afterEach(() => { cleanup(); unregister?.(); invoke.mockReset(); vi.useRealTimers(); });

async function wake(command: AssistCommand) {
  invoke.mockResolvedValueOnce(command);
  await act(async () => { window.dispatchEvent(new Event("nexus-assist-wake")); });
}

async function setup(enabled = true, agentId = "agent", missingDefault = false, dedicated = false) {
  invoke.mockResolvedValue({ enabled });
  if (enabled) unregister = registerAssistHost("host", vi.fn());
  const auth = { status: { authenticated: true, user_id: "u" } } as AuthContextValue;
  const send = vi.fn(async (_, options) => { options.onPrepared("client"); });
  const stop = vi.fn();
  const enqueue = vi.fn(async (...args: unknown[]) => {
    (args[5] as (id: string) => void)(args[1] === "guide" ? "redirect" : "client");
  });
  const hook = renderHook(({ key, messages, connected = true }: { key: string; messages: unknown[]; connected?: boolean }) => {
    useDesktopAssist(key, { agent_id: agentId, name: "A" }, {
      live_round_ids: [], pending_permissions: [], session_key: key, ws_state: connected ? "connected" : "reconnecting",
      send_message: send, enqueue_input_queue_message: enqueue, stop_generation: stop, messages, input_queue_items: [],
    } as unknown as Parameters<typeof useDesktopAssist>[2], dedicated, missingDefault);
  }, {
    initialProps: { key: "dm", messages: [] } as { key: string; messages: unknown[]; connected?: boolean },
    wrapper: ({ children }: { children: ReactNode }) =>
      <AUTH_CONTEXT.Provider value={auth}>{children}</AUTH_CONTEXT.Provider>,
  });
  await act(async () => { await launchAssist(dedicated); });
  return { ...hook, enqueue, send, stop };
}

const user = { role: "user", client_message_id: "client", session_key: "dm", round_id: "round" };
const answer = { role: "assistant", session_key: "dm", round_id: "round",
  content: [{ type: "text", text: "ok" }] };

it("hides the launcher when the signed host disables Assist", async () => {
  const { send } = await setup(false);
  expect(canLaunchAssist()).toBe(false);
  await wake({ op: "submit", id: "1", text: "hello" });
  expect(send).not.toHaveBeenCalled();
});

it("projects only this request and discards delayed commands after switching DMs", async () => {
  const { rerender, send } = await setup();
  expect(canLaunchAssist()).toBe(true);
  await wake({ op: "submit", id: "1", text: "hello" });
  expect(send).toHaveBeenCalledOnce();
  rerender({ key: "dm", messages: [user, { ...answer, session_key: "other" }] });
  expect(invoke).not.toHaveBeenCalledWith("app.assist", expect.objectContaining({ op: "update" }));
  rerender({ key: "dm", messages: [user, answer] });
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "progress", text: "ok" }));
  rerender({ key: "dm", messages: [user, { ...answer, stream_status: "done" }] });
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "result", id: "1" }));
  let resolve!: (value: AssistCommand) => void;
  invoke.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  window.dispatchEvent(new Event("nexus-assist-wake"));
  rerender({ key: "next", messages: [] });
  await act(async () => { resolve({ op: "submit", id: "2", text: "late" }); });
  expect(send).toHaveBeenCalledOnce();
});

it("waits for the accepted round before interrupting once", async () => {
  const { rerender, stop } = await setup();
  await wake({ op: "submit", id: "1", text: "hello" });
  await wake({ op: "stop", id: "1" });
  expect(stop).not.toHaveBeenCalled();
  rerender({ key: "dm", messages: [user] });
  await wake({ op: "stop", id: "1" });
  expect(stop).toHaveBeenCalledOnce();
});

it("uses the main inbox and refuses to interrupt a newer round", async () => {
  const { rerender, enqueue, send, stop } = await setup(true, "main");
  await wake({ op: "submit", id: "1", text: "hello" });
  expect(enqueue).toHaveBeenCalledWith("hello", "queue", [], [], true, expect.any(Function));
  expect(send).not.toHaveBeenCalled();
  rerender({ key: "dm", messages: [user, { ...user, client_message_id: "other", round_id: "new" }] });
  await wake({ op: "stop", id: "1" });
  expect(stop).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "failure" }));
});

it("reconciles after a disconnect without replaying the original submission", async () => {
  const { rerender, send } = await setup();
  await wake({ op: "submit", id: "1", text: "hello" });
  rerender({ key: "dm", connected: false, messages: [user] });
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "progress" }));
  rerender({ key: "dm", connected: true, messages: [user, { ...answer, stream_status: "done" }] });
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "result", text: "ok" }));
  expect(send).toHaveBeenCalledOnce();
});

it("rejects new input while offline", async () => {
  const { rerender, send } = await setup();
  rerender({ key: "dm", connected: false, messages: [] });
  await wake({ op: "submit", id: "1", text: "hello" });
  expect(send).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "failure" }));
});

it("keeps the original turn after a lost ACK and intermediate tool message", async () => {
  const { rerender, send } = await setup();
  send.mockImplementationOnce(async (_, options) => {
    options.onPrepared("client");
    throw new RequestAcceptanceUnknownError("timeout");
  });
  await wake({ op: "submit", id: "1", text: "hello" });
  const tool = { ...answer, stream_status: "done", stop_reason: "tool_use" };
  rerender({ key: "dm", messages: [user, tool] });
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "progress" }));
  rerender({ key: "dm", messages: [user, tool, { ...answer, stream_status: "done" }] });
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "result", id: "1" }));
  expect(send).toHaveBeenCalledOnce();
});

it("blocks an unconfigured inbox before enqueue but respects session overrides", async () => {
  const { enqueue } = await setup(true, "main", true);
  settings.mockResolvedValueOnce({ model: "", provider: "" });
  await wake({ op: "submit", id: "1", text: "hello" });
  expect(enqueue).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({
    state: "failure", text: expect.stringContaining("未配置聊天模型"),
  }));
  settings.mockResolvedValueOnce({ model: "m", provider: "p" });
  await wake({ op: "submit", id: "2", text: "hello" });
  expect(enqueue).toHaveBeenCalledOnce();
});

it("ends silent and unconfirmed stop waits without replay", async () => {
  const { send } = await setup();
  vi.useFakeTimers();
  await wake({ op: "submit", id: "1", text: "hello" });
  await vi.advanceTimersByTimeAsync(30000);
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "failure", id: "1" }));
  await wake({ op: "submit", id: "2", text: "hello" });
  await wake({ op: "stop", id: "2" });
  await vi.advanceTimersByTimeAsync(10000);
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "failure", id: "2" }));
  expect(send).toHaveBeenCalledTimes(2);
});

it("sends a new instruction into the running round and shows the current move", async () => {
  const { rerender, enqueue, send } = await setup(true, "agent", false, true);
  await wake({ op: "submit", id: "1", text: "hello" });
  const move = { type: "tool_use", id: "t", name: "mcp__nexus__act", input: { say: "打开 PyCharm", steps: [{ do: "open" }] } };
  rerender({ key: "dm", messages: [user, { ...answer, content: [...answer.content, move], stop_reason: "tool_use" }] });
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "progress", text: "打开 PyCharm" }));
  await wake({ op: "redirect", id: "1", text: "换成 Python" });
  expect(enqueue).toHaveBeenCalledWith("换成 Python", "guide", [], [], false, expect.any(Function));
  expect(send).toHaveBeenCalledOnce();
  const done = { ...answer, stream_status: "done", stop_reason: "end_turn" };
  invoke.mockClear();
  rerender({ key: "dm", messages: [user, done] });
  expect(invoke).not.toHaveBeenCalledWith("app.assist", expect.objectContaining({ state: "result" }));
  // The round ended before it was read, so the answer belongs to the new round.
  const next = { ...user, client_message_id: "redirect", round_id: "round-2" };
  rerender({ key: "dm", messages: [user, done, next, { ...done, round_id: "round-2", content: [{ type: "text", text: "换好了" }] }] });
  expect(invoke).toHaveBeenLastCalledWith("app.assist", expect.objectContaining({ state: "result", text: "换好了" }));
});

it("keeps the start of a long result within the panel's limit", async () => {
  const { rerender } = await setup();
  await wake({ op: "submit", id: "1", text: "hello" });
  const text = "```html\n" + "字".repeat(4000);
  rerender({ key: "dm", messages: [user, { ...answer, content: [{ type: "text", text }], stream_status: "done", stop_reason: "end_turn" }] });
  const sent = invoke.mock.lastCall?.[1] as { state: string; text: string };
  expect(sent.state).toBe("result");
  expect(sent.text.startsWith("```html\n字")).toBe(true);
  expect(sent.text.endsWith("字\n\n…完整内容见会话记录")).toBe(true);
  expect(new TextEncoder().encode(sent.text).length).toBeLessThan(8192);
});
