// INPUT: 启用开关与工作台各类面板的打开/切换回调。
// OUTPUT: 全局快捷键监听（Mod+\ 开关、Mod+Shift+F 文件、Mod+J 终端（仅桌面 App）、Mod+Shift+B 浏览器）。
// POS: 桌面聊天页的工作台快捷键适配；输入法组合态自动让行。

"use client";

import { useEffect } from "react";

import { isTerminalDesktopRuntime } from "@/config/desktop-runtime";

interface WorkbenchShortcutsOptions {
  enabled: boolean;
  onOpenBrowser: () => void;
  onOpenFiles: () => void;
  onOpenTerminal: () => void;
  onToggleWorkbench: () => void;
}

export function useWorkbenchShortcuts({
  enabled,
  onOpenBrowser,
  onOpenFiles,
  onOpenTerminal,
  onToggleWorkbench,
}: WorkbenchShortcutsOptions): void {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.altKey) return;

      const key = event.key.toLowerCase();
      if (!event.shiftKey && key === "\\") {
        event.preventDefault();
        onToggleWorkbench();
        return;
      }
      if (!event.shiftKey && key === "j" && isTerminalDesktopRuntime()) {
        event.preventDefault();
        onOpenTerminal();
        return;
      }
      if (event.shiftKey && key === "f") {
        event.preventDefault();
        onOpenFiles();
        return;
      }
      if (event.shiftKey && key === "b") {
        event.preventDefault();
        onOpenBrowser();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, onOpenBrowser, onOpenFiles, onOpenTerminal, onToggleWorkbench]);
}
