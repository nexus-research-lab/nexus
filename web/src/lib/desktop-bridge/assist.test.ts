// INPUT: registered desktop, foreground DM and assistant-only DM.
// OUTPUT: exclusive launch and stale binding checks.
// POS: tests routing independently from the native child process.
import { afterEach, expect, it, vi } from "vitest";

import {
  canLaunchAssist, hasAssistDelegate, isAssistSelected, launchAssist, registerAssistHost, registerAssistTarget,
} from "./assist";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("./desktop-bridge", () => ({ invokeDesktopBridge: invoke }));

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).reverse().forEach((cleanup) => cleanup());
  invoke.mockReset();
});

it("separates global launch from explicit DM delegation", async () => {
  invoke.mockResolvedValue({ enabled: true });
  const prepare = vi.fn();
  const opening = vi.fn();
  window.addEventListener("nexus-assist-opening", opening);
  cleanups.push(() => window.removeEventListener("nexus-assist-opening", opening));
  cleanups.push(registerAssistHost("host", prepare));
  cleanups.push(registerAssistTarget("dm", { agent: "agent", dedicated: false }));
  expect(hasAssistDelegate()).toBe(true);
  await launchAssist(true);
  expect(prepare).toHaveBeenCalledOnce();
  expect(invoke).not.toHaveBeenCalled();
  cleanups.push(registerAssistTarget("private", { agent: "main", dedicated: true }));
  await vi.waitFor(() => expect(isAssistSelected("private")).toBe(true));
  expect(opening).toHaveBeenCalledOnce();
  await launchAssist(false);
  expect(isAssistSelected("dm")).toBe(true);
  expect(isAssistSelected("private")).toBe(false);
  cleanups.push(registerAssistTarget("other", { agent: "other", dedicated: false }));
  expect(hasAssistDelegate()).toBe(false);
  await expect(launchAssist(false)).rejects.toThrow();
  await launchAssist(true);
  expect(isAssistSelected("private")).toBe(true);
});

it("invalidates an in-flight open when the account is detached", async () => {
  invoke.mockResolvedValue({ enabled: true });
  const logout = registerAssistHost("old", vi.fn());
  cleanups.push(registerAssistTarget("a", { agent: "a", dedicated: true }));
  const launch = launchAssist(true);
  logout();
  await expect(launch).rejects.toThrow();
  expect(canLaunchAssist()).toBe(false);
  expect(isAssistSelected("a")).toBe(false);
  expect(invoke).toHaveBeenLastCalledWith("app.assist", { op: "detach", binding: "a" });
});
