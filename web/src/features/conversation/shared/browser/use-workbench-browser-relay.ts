// INPUT: 桌面运行时与原生浏览器窗格桥接可用性。
// OUTPUT: 应用生命周期内常驻的工作台浏览器宿主连接（仅桌面 App）。
// POS: 中继的 React 挂载点；网页端与旧宿主不连接，服务端据此把 workbench 后端报告为未连接。

import { useEffect } from "react";

import { isDesktopRuntime } from "@/config/desktop-runtime";
import { canUseDesktopBrowserPane } from "@/lib/desktop-bridge";

import { startWorkbenchBrowserRelay } from "./workbench-browser-relay";

export function useWorkbenchBrowserRelay(): void {
  useEffect(() => {
    if (!isDesktopRuntime() || !canUseDesktopBrowserPane()) return undefined;
    return startWorkbenchBrowserRelay();
  }, []);
}
