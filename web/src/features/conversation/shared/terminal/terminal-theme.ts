// INPUT: Nexus 当前主题标识（light / dark / rain）。
// OUTPUT: 与 Nexus 暖纸/深墨/雨天主题协调的 xterm.js ANSI 调色板。
// POS: 终端配色投影；集中隔离 ANSI 调色板，不污染共享 UI token。

import type { ITheme } from "@xterm/xterm";

import type { Theme } from "@/shared/theme/theme-context";

const LIGHT_TERMINAL_THEME: ITheme = {
  background: "#f9f9f7",
  foreground: "#1c1c1a",
  cursor: "#5b72ff",
  cursorAccent: "#ffffff",
  selectionBackground: "rgba(91, 114, 255, 0.22)",
  black: "#1c1c1a",
  red: "#b52f3e",
  green: "#14734f",
  yellow: "#895b00",
  blue: "#4355c9",
  magenta: "#8100c2",
  cyan: "#0e7490",
  // 浅底终端不能把 ANSI white/brightWhite 设为近白色，否则 PowerShell PSReadLine 成员高亮会白字白底。
  white: "#57554f",
  brightBlack: "#6d6b67",
  brightRed: "#d13f4f",
  brightGreen: "#1d8f63",
  brightYellow: "#a67000",
  brightBlue: "#5b72ff",
  brightMagenta: "#9c27b0",
  brightCyan: "#0891b2",
  brightWhite: "#383733",
};

const DARK_TERMINAL_THEME: ITheme = {
  background: "#131316",
  foreground: "#e8e8ea",
  cursor: "#8ea4ff",
  cursorAccent: "#131316",
  selectionBackground: "rgba(142, 164, 255, 0.26)",
  black: "#1e1e24",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#fbbf24",
  blue: "#8ea4ff",
  magenta: "#c084fc",
  cyan: "#38bdf8",
  white: "#d4d4d8",
  brightBlack: "#71717a",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#fde047",
  brightBlue: "#a5b4fc",
  brightMagenta: "#d8b4fe",
  brightCyan: "#7dd3fc",
  brightWhite: "#fafafa",
};

const RAIN_TERMINAL_THEME: ITheme = {
  ...DARK_TERMINAL_THEME,
  background: "#313944",
  foreground: "#eef2f6",
  cursor: "#9ab7ff",
  cursorAccent: "#313944",
  selectionBackground: "rgba(154, 183, 255, 0.28)",
};

export function getWorkbenchTerminalTheme(theme: Theme): ITheme {
  if (theme === "dark") return DARK_TERMINAL_THEME;
  if (theme === "rain") return RAIN_TERMINAL_THEME;
  return LIGHT_TERMINAL_THEME;
}
