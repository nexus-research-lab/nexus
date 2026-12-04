// INPUT: 桌面运行环境（含当前应用版本）、桥接可用性和宿主持久化的更新状态（可用版本、已下载待重启版本）。
// OUTPUT: 串行轮询的更新提示（已就绪优先于可用，不比当前版本新的残留值不提示，卸载后丢弃迟到结果）与启动原生更新的动作。
// POS: 侧栏更新状态读取与启动入口；执行、校验与错误反馈仍归原生宿主。

import { useEffect, useState } from "react";

import { getDesktopRuntimeConfig, isDesktopRuntime } from "@/config/desktop-runtime";
import {
  getDesktopPersistentState,
  isDesktopBridgeAvailable,
  startDesktopUpdate,
} from "@/lib/desktop-bridge";

const AVAILABLE_STATE_KEY = "desktop.update.available";
const READY_STATE_KEY = "desktop.update.ready";
const UPDATE_STATE_POLL_INTERVAL_MS = 30_000;

/** 与原生宿主 ComparableVersion 同规则：去掉 v 前缀与 -/+ 后缀，按数字段比较。 */
function versionParts(raw: string): number[] {
  const base = raw.trim().replace(/^v/i, "").split(/[-+]/, 1)[0] ?? "";
  return base.split(".").filter(Boolean).map((part) => Number.parseInt(part, 10) || 0);
}

/** 宿主持久化的版本是否仍比当前应用新；当前版本未知时信任宿主。 */
function isNewerThanCurrent(candidate: string, current: string | undefined): boolean {
  if (!current?.trim()) return true;
  const next = versionParts(candidate);
  const installed = versionParts(current);
  for (let index = 0; index < Math.max(next.length, installed.length); index += 1) {
    const diff = (next[index] ?? 0) - (installed[index] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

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
        // 宿主只在启动检查后清理上次运行留下的值；升级后首屏可能先读到旧值，这里按当前版本兜底过滤。
        const currentVersion = getDesktopRuntimeConfig()?.appVersion;
        const pick = (value: string | null | undefined) => {
          const version = value?.trim();
          return version && isNewerThanCurrent(version, currentVersion) ? version : undefined;
        };
        const readyVersion = pick(ready.value);
        const availableVersion = pick(available.value);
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

export interface SidebarDesktopUpdate {
  state: SidebarUpdateState | null;
  starting: boolean;
  start: () => void;
}

/** 侧栏唯一的更新入口状态：读取宿主更新状态，并通过 `app.start_update` 交给原生下载/安装链路。 */
export function useSidebarDesktopUpdate(): SidebarDesktopUpdate {
  const state = useSidebarUpdateVersion();
  const [starting, setStarting] = useState(false);
  const start = () => {
    if (starting) return;
    setStarting(true);
    void startDesktopUpdate()
      .then((result) => {
        if (result.status === "disabled" || result.status === "unavailable") {
          throw new Error(`Desktop update is ${result.status}`);
        }
      })
      .catch((error: unknown) => {
        console.error("[DesktopUpdate] Failed to start native update:", error);
      })
      .finally(() => setStarting(false));
  };
  return { state, starting, start };
}
