// INPUT: Deferred bridge reads and polling time.
// OUTPUT: Serial updates, ready-over-available precedence, and disposal of late responses.
// POS: Sidebar version hint hook regression.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSidebarUpdateVersion } from "./use-sidebar-update-version";
const mocks = vi.hoisted(() => ({ desktop: vi.fn(), available: vi.fn(), read: vi.fn(), config: vi.fn() }));
vi.mock("@/config/desktop-runtime", () => ({ isDesktopRuntime: mocks.desktop, getDesktopRuntimeConfig: mocks.config }));
vi.mock("@/lib/desktop-bridge", () => ({ isDesktopBridgeAvailable: mocks.available, getDesktopPersistentState: mocks.read }));
function stateFor(values: Record<string, string | null>) {
  return (key: string) => Promise.resolve({ key, value: values[key] ?? null });
}
beforeEach(() => {
  vi.useFakeTimers(); mocks.desktop.mockReturnValue(true); mocks.available.mockReturnValue(true); mocks.read.mockReset(); mocks.config.mockReturnValue(null);
});
afterEach(() => { vi.useRealTimers(); });
it.each([[false, true], [true, false]])("does not poll without desktop bridge (%s, %s)", async (desktop, available) => {
  mocks.desktop.mockReturnValue(desktop); mocks.available.mockReturnValue(available);
  const hook = renderHook(useSidebarUpdateVersion);
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(mocks.read).not.toHaveBeenCalled(); expect(hook.result.current).toBeNull();
});
it("skips overlapping reads and retains a known version on failure", async () => {
  let resolve!: (value: { value: string }) => void;
  mocks.read.mockImplementationOnce(() => Promise.resolve({ value: null }));
  mocks.read.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const hook = renderHook(useSidebarUpdateVersion);
  await act(async () => { await vi.advanceTimersByTimeAsync(90_000); });
  expect(mocks.read).toHaveBeenCalledTimes(2);
  expect(mocks.read).toHaveBeenCalledWith("desktop.update.ready");
  expect(mocks.read).toHaveBeenCalledWith("desktop.update.available");
  await act(async () => { resolve({ value: " 1.2.3 " }); });
  expect(hook.result.current).toEqual({ version: "1.2.3", ready: false });
  mocks.read.mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce({ value: null });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(hook.result.current).toEqual({ version: "1.2.3", ready: false });
  mocks.read.mockImplementation(stateFor({}));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(hook.result.current).toBeNull();
});
it("prefers a downloaded update and refreshes on window focus", async () => {
  mocks.read.mockImplementation(stateFor({ "desktop.update.available": "1.2.3" }));
  const hook = renderHook(useSidebarUpdateVersion);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(hook.result.current).toEqual({ version: "1.2.3", ready: false });
  mocks.read.mockImplementation(stateFor({ "desktop.update.available": "1.2.3", "desktop.update.ready": "1.2.3" }));
  await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(0); });
  expect(hook.result.current).toEqual({ version: "1.2.3", ready: true });
});
it("hides persisted versions that are not newer than the running app", async () => {
  mocks.config.mockReturnValue({ appVersion: "0.3.1" });
  mocks.read.mockImplementation(stateFor({ "desktop.update.available": "0.3.1", "desktop.update.ready": "v0.3.0" }));
  const hook = renderHook(useSidebarUpdateVersion);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(hook.result.current).toBeNull();
  mocks.read.mockImplementation(stateFor({ "desktop.update.available": "v0.3.10" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(hook.result.current).toEqual({ version: "v0.3.10", ready: false });
});
