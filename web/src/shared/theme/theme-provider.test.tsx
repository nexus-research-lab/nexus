// INPUT: 浏览器拒绝读写本机偏好；宿主注入的视觉主题回调。
// OUTPUT: 主题和正文排版仍能应用到当前文档；视觉主题变化按解析后的值通知宿主。
// POS: 可选视觉存储失败边界回归。
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "./theme-provider";
import { useTheme, type Theme } from "./theme-context";
import { DEFAULT_CHAT_TYPOGRAPHY, useChatTypography } from "./chat-typography";
vi.mock("./theme-overlay", () => ({ ThemeOverlay: () => null }));
beforeEach(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
afterEach(() => {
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

it("reports resolved visual themes to the injected host callback", () => {
  const onVisualThemeChange = vi.fn();
  function SetTheme({ next }: { next: Theme }) {
    const { setTheme } = useTheme();
    return <button onClick={() => setTheme(next)}>{next}</button>;
  }
  render(
    <ThemeProvider onVisualThemeChange={onVisualThemeChange}>
      <SetTheme next="rain" />
      <SetTheme next="sunny" />
    </ThemeProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "rain" }));
  fireEvent.click(screen.getByRole("button", { name: "sunny" }));

  expect(onVisualThemeChange.mock.calls.map(([theme]) => theme)).toEqual(["light", "rain", "light"]);
});
