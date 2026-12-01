// INPUT: 浏览器拒绝读写本机偏好。
// OUTPUT: 主题和正文排版仍能应用到当前文档。
// POS: 可选视觉存储失败边界回归。
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "./theme-provider";
import { applyTheme, useTheme } from "./theme-context";
import { DEFAULT_CHAT_TYPOGRAPHY, useChatTypography } from "./chat-typography";
vi.mock("./theme-overlay", () => ({ ThemeOverlay: () => null }));
beforeEach(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
afterEach(() => {
  delete window.__NEXUS_DESKTOP_BRIDGE__;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  act(() => useChatTypography.getState().setTypography(DEFAULT_CHAT_TYPOGRAPHY));
});
function ChangeTheme() {
  const { theme, setTheme } = useTheme();
  return <button onClick={() => setTheme("dark")}>{theme}</button>;
}
it("applies a live theme even when stored preferences cannot be read or written", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("unavailable"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("unavailable"); });
  render(<ThemeProvider><ChangeTheme /></ThemeProvider>);
  fireEvent.click(screen.getByRole("button"));
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(screen.getByRole("button").textContent).toBe("dark");
});

it("applies typography changes without re-rendering theme consumers", () => {
  let renders = 0;
  function Consumer() {
    useTheme();
    renders += 1;
    return null;
  }
  render(<ThemeProvider><Consumer /></ThemeProvider>);
  const before = renders;
  act(() => useChatTypography.getState().setTypography({ ...DEFAULT_CHAT_TYPOGRAPHY, fontSize: DEFAULT_CHAT_TYPOGRAPHY.fontSize + 1 }));
  expect(renders).toBe(before);
  expect(document.documentElement.style.getPropertyValue("--chat-font-size"))
    .toBe(`${DEFAULT_CHAT_TYPOGRAPHY.fontSize + 1}px`);
});

it("syncs resolved visual themes to the desktop bridge when available", () => {
  const invoke = vi.fn().mockResolvedValue({ updated: true });
  window.__NEXUS_DESKTOP_BRIDGE__ = { invoke };

  applyTheme("dark");
  applyTheme("rain");
  applyTheme("sunny");

  expect(invoke).toHaveBeenNthCalledWith(1, {
    schema_version: 1,
    kind: "app.set_theme",
    payload: { theme: "dark" },
  });
  expect(invoke).toHaveBeenNthCalledWith(2, {
    schema_version: 1,
    kind: "app.set_theme",
    payload: { theme: "rain" },
  });
  expect(invoke).toHaveBeenNthCalledWith(3, {
    schema_version: 1,
    kind: "app.set_theme",
    payload: { theme: "light" },
  });
});
