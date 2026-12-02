// INPUT: 桌面运行环境、桥接可用性和宿主持久化的更新状态（可用版本、已下载待重启版本）。
// OUTPUT: 串行轮询的更新提示；已就绪优先于可用，卸载后丢弃迟到结果。
// POS: 侧栏更新提示读取；不启动更新或重放写入。

import { useEffect, useState } from "react";

import { isDesktopRuntime } from "@/config/desktop-runtime";
import {
  getDesktopPersistentState,
  isDesktopBridgeAvailable,
} from "@/lib/desktop-bridge";

const AVAILABLE_STATE_KEY = "desktop.update.available";
const READY_STATE_KEY = "desktop.update.ready";
const UPDATE_STATE_POLL_INTERVAL_MS = 30_000;

export interface SidebarUpdateState {
  version: string;
  /** 更新包已下载并校验，点击即重启安装。 */
  ready: boolean;
}

export function useSidebarUpdateVersion(): SidebarUpdateState | null {
  const [state, setState] = useState<SidebarUpdateState | null>(null);

  useEffect(() => {
    if (!isDesktopRuntime() || !isDesktopBridgeAvailable()) {
      return;
    }

    let active = true;
    let refreshing = false;
    const refresh = async () => {
      if (!active || refreshing) return;
      refreshing = true;
      try {
        const [ready, available] = await Promise.all([
          getDesktopPersistentState(READY_STATE_KEY),
          getDesktopPersistentState(AVAILABLE_STATE_KEY),
        ]);
        if (!active) return;
        const readyVersion = ready.value?.trim();
        const availableVersion = available.value?.trim();
        setState((current) => {
          const next = readyVersion
            ? { version: readyVersion, ready: true }
            : availableVersion
              ? { version: availableVersion, ready: false }
              : null;
          return current?.version === next?.version && current?.ready === next?.ready ? current : next;
        });
      } catch {
        // 更新提示是增强信息，不影响侧边栏主导航。
      } finally {
        refreshing = false;
      }
    };

    void refresh();
    const timer = window.setInterval(refresh, UPDATE_STATE_POLL_INTERVAL_MS);
    // 回到窗口时立即刷新，避免宿主刚发现新版本后要等满一个轮询周期。
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  return state;
}
