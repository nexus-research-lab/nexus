// INPUT: registered desktop, chat targets and panel state from the native host.
// OUTPUT: one sidebar switch that shows, hides and returns to the same chat.
// POS: tests the entry with the real bridge routing and a fake native host.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { registerAssistHost, registerAssistTarget, setAssistPanel } from "@/lib/desktop-bridge/assist";

import { AssistLauncher } from "./assist-launcher";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/desktop-bridge/desktop-bridge", () => ({ invokeDesktopBridge: invoke }));
vi.mock("@/shared/i18n/i18n-context", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

const cleanups: Array<() => void> = [];
afterEach(() => { cleanup(); cleanups.splice(0).reverse().forEach((run) => run()); });

it("hides a shown panel and returns to the same chat", async () => {
  invoke.mockResolvedValue({ enabled: true });
  cleanups.push(registerAssistHost("host", vi.fn()));
  cleanups.push(registerAssistTarget("private", { agent: "main", dedicated: true }));
  render(<AssistLauncher />);
  const button = screen.getByRole("button", { name: "nav.desktop_assist" });
  expect(button.getAttribute("aria-pressed")).toBe("false");
  const click = async () => { await act(async () => { fireEvent.click(button); }); };
  await click();
  expect(invoke).toHaveBeenLastCalledWith("app.assist", { op: "open", host: "host", binding: "private", agent: "main" });
  act(() => setAssistPanel("visible"));
  expect(button.getAttribute("aria-pressed")).toBe("true");
  await click();
  expect(invoke).toHaveBeenLastCalledWith("app.assist", { op: "hide", binding: "host" });
  act(() => setAssistPanel("hidden"));
  // Opening another private chat meanwhile must not take over the hidden panel.
  act(() => { cleanups.push(registerAssistTarget("dm", { agent: "other", dedicated: false })); });
  await click();
  expect(invoke).toHaveBeenLastCalledWith("app.assist", { op: "open", host: "host", binding: "private", agent: "main" });
  // Closing the panel starts over, so the open chat can be continued.
  act(() => setAssistPanel("closed"));
  expect(screen.getByRole("button", { name: "nav.desktop_assist_delegate" })).toBe(button);
});
