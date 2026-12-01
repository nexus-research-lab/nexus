// INPUT: 当前主题、聊天排版、侧栏天空偏好、跨窗口存储事件及宿主注入的视觉主题回调。
// OUTPUT: 应用到文档的主题与排版；持久化不可用时保持实时偏好；视觉主题变化时通知宿主。
// POS: 主题 Context 与文档同步 owner，不拥有业务设置事务。

"use client";

import { ReactNode, useEffect, useMemo, useState } from "react";

import {
  applyTheme,
  detectInitialTheme,
  resolveVisualTheme,
  THEME_CONTEXT,
  Theme,
  ThemeContextValue,
  THEME_STORAGE_KEY,
  VisualTheme,
} from "./theme-context";
import { applyChatTypography, syncChatTypography, useChatTypography } from "./chat-typography";
import { syncSidebarSkyPreference } from "./sidebar-sky-preference";
import { writeThemePreference } from "./theme-storage";
import { ThemeOverlay } from "./theme-overlay";

// 排版订阅放在独立叶子组件，排版变化只同步文档变量，不重渲染 Provider 或主题消费者。
function ChatTypographyDocumentSync() {
  const typography = useChatTypography((state) => state.typography);
  useEffect(() => { applyChatTypography(typography); }, [typography]);
  return null;
}

export function ThemeProvider({
  children,
  onVisualThemeChange,
}: {
  children: ReactNode;
  /** 宿主（如桌面壳）需要跟随的视觉主题；shared 不直接依赖桥接，由 app 层注入。 */
  onVisualThemeChange?: (theme: VisualTheme) => void;
}) {
  useEffect(() => {
    window.addEventListener("storage", syncChatTypography);
    window.addEventListener("storage", syncSidebarSkyPreference);
    return () => {
      window.removeEventListener("storage", syncChatTypography);
      window.removeEventListener("storage", syncSidebarSkyPreference);
    };
  }, []);
  const [theme, setTheme] = useState<Theme>(detectInitialTheme);

  useEffect(() => {
    applyTheme(theme);
    writeThemePreference(THEME_STORAGE_KEY, theme);
  }, [theme]);

  const visualTheme = resolveVisualTheme(theme);
  useEffect(() => {
    onVisualThemeChange?.(visualTheme);
  }, [onVisualThemeChange, visualTheme]);

  const value = useMemo<ThemeContextValue>(() => ({ theme, setTheme }), [theme]);

  return (
    <THEME_CONTEXT.Provider value={value}>
      <ChatTypographyDocumentSync />
      {children}
      <ThemeOverlay />
    </THEME_CONTEXT.Provider>
  );
}
