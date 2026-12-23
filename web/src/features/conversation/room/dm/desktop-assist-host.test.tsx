// INPUT: authenticated desktop layout with no conversation mounted.
// OUTPUT: stable per-owner DM routing across hotkey, logout and re-login.
// POS: tests the signed host registration boundary and lazy session creation.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { canLaunchAssist } from "@/lib/desktop-bridge/assist";
import { AUTH_CONTEXT, type AuthContextValue } from "@/shared/auth/auth-context";

import { DesktopAssistHost } from "./desktop-assist-host";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/desktop-bridge/desktop-bridge", () => ({ invokeDesktopBridge: invoke }));
vi.mock("@/config/desktop-runtime", () => ({ getDesktopPlatform: () => "macos" }));
vi.mock("@/config/runtime-options", () => ({
  getDefaultAgentId: () => "main", resolveAgentId: (id: string) => id,
}));
vi.mock("./desktop-assist-session", () => ({
  default: ({ sessionKey }: { sessionKey: string }) => <output>{sessionKey}</output>,
}));
vi.mock("./desktop-assist-readiness", () => ({
  default: ({ openings }: { openings: number }) => <p>ready {openings}</p>,
}));

function layout(owner?: string) {
  const auth = { status: { authenticated: Boolean(owner), user_id: owner } } as AuthContextValue;
  return <AUTH_CONTEXT.Provider value={auth}><DesktopAssistHost /></AUTH_CONTEXT.Provider>;
}

afterEach(() => { cleanup(); invoke.mockReset(); });

it("creates a private DM only on launch and isolates account changes", async () => {
  invoke.mockResolvedValue({ enabled: true });
  const view = render(layout());
  expect(invoke).not.toHaveBeenCalled();
  async function launch(owner: string) {
    view.rerender(layout(owner));
    await waitFor(() => expect(canLaunchAssist()).toBe(true));
    expect(screen.queryByRole("status")).toBeNull();
    window.dispatchEvent(new Event("nexus-assist-launch"));
    const result = (await screen.findByRole("status")).textContent;
    expect(result).toMatch(/^agent:main:ws:dm:desktop-assist-[a-f0-9]{64}$/);
    return result;
  }
  const first = await launch("owner1");
  const second = await launch("owner2");
  expect(first).not.toBe(second);
  view.rerender(layout());
  expect(canLaunchAssist()).toBe(false);
  expect(screen.queryByRole("status")).toBeNull();
  expect(await launch("owner1")).toBe(first);
});

it("opens the dedicated session on an explicit Assist startup", async () => {
  invoke.mockResolvedValue({ enabled: true, launch: true });
  render(layout("owner"));
  expect((await screen.findByRole("status")).textContent).toContain("desktop-assist-");
});

it("prepares Computer Use once the assistant is opened", async () => {
  invoke.mockResolvedValue({ enabled: true });
  render(layout("owner"));
  await waitFor(() => expect(canLaunchAssist()).toBe(true));
  expect(screen.queryByText(/^ready/)).toBeNull();
  window.dispatchEvent(new Event("nexus-assist-launch"));
  await screen.findByText("ready 1");
});
