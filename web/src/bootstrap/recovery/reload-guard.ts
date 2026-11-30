import { getDesktopSessionToken } from "@/config/desktop-runtime";
import { claimSessionOnce } from "@/shared/lib/browser/session-once";

export function shouldReloadOnce(prefix: string, reason: string): boolean {
  const runtimeKey = getDesktopSessionToken() || window.location.origin || "web";
  const reloadKey = `${prefix}${runtimeKey}:${reason}:${window.location.pathname}`;
  // 哨兵不可用时拒绝自动刷新，避免恢复逻辑形成无限循环。
  return claimSessionOnce(reloadKey);
}
