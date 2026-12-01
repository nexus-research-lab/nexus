/**
 * INPUT: 服务端认证状态、登录/登出命令、401 与跨标签页 owner 变化。
 * OUTPUT: 在 owner 客户端状态完成隔离后发布的 Auth Context 与运行时配置刷新。
 * POS: 应用认证装配层；业务缓存身份由 auth-owner-scope 推进，同 owner 的存储失效交回导航 Store 同步。
 *      窗口聚焦只做带冷却的后台复核：不切换 loading，结果与当前快照等价时保留原对象，不触发全应用重渲染。
 */

"use client";

import {
  ReactNode,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { hydrateRuntimeOptions } from "@/app/runtime-options-resource";
import { getAuthStatus, loginApi, logoutApi } from "@/lib/api/account/auth-api";
import type { AuthStatus } from "@/shared/auth/auth-status";
import { AUTH_REQUIRED_EVENT } from "@/lib/api/core/http-auth";
import { getErrorMessage } from "@/lib/error-message";
import { AUTH_CONTEXT } from "@/shared/auth/auth-context";

import {
  applyAuthOwnerScope,
  invalidateLocalAuthOwnerScope,
  isAuthOwnerScopeStorageEvent,
} from "./auth-owner-scope";
import { synchronizeRoomNavigationStorage } from "@/store/room-navigation";
import { runAuthStatusBootstrap } from "./auth-status-bootstrap";
import { isAuthOwnerScopeSupersededError } from "@/shared/auth/auth-owner-generation";

const DEFAULT_UNAUTHORIZED_STATUS: AuthStatus = {
  auth_required: true,
  password_login_enabled: true,
  authenticated: false,
  username: null,
  user_id: null,
  display_name: null,
  role: null,
  avatar: null,
  auth_method: null,
};

// 聚焦复核的最短间隔；身份变化仍会在下一次聚焦或任意 401 时反映到当前窗口。
const AUTH_FOCUS_REFRESH_COOLDOWN_MS = 15_000;

const RUNTIME_OPTIONS_SCOPE_REFRESH_ERROR =
  "登录状态已更新，但当前账号的运行配置没有加载成功。已有账户数据没有被修改；刷新页面后重试。";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [isBootstrapped, setIsBootstrapped] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastStatusReadAtRef = useRef(0);
  const hidePreviousOwnerSurface = useCallback((scopeChanged: boolean) => {
    if (!scopeChanged) {
      return;
    }
    // generation 已推进但新配置尚未完成时，必须同步撤下旧页面；否则仍挂载的
    // 表单可能拿新 generation 提交旧 owner 的 draft/ID。
    setLoading(true);
    setError(null);
    setIsBootstrapped(false);
    setStatus(null);
  }, []);

  const readStatus = useCallback(async (
    { background }: { background: boolean },
  ): Promise<AuthStatus> => {
    lastStatusReadAtRef.current = Date.now();
    if (!background) {
      setLoading(true);
    }
    let superseded = false;
    try {
      return await runAuthStatusBootstrap(
        getAuthStatus,
        async (nextStatus) => {
          const scopeChanged = applyAuthOwnerScope(nextStatus);
          hidePreviousOwnerSurface(scopeChanged);
          const runtimeOptionsError = await refreshRuntimeOptionsForOwnerChange(
            scopeChanged,
          );
          startTransition(() => {
            setStatus((current) => (
              isSameAuthStatus(current, nextStatus) ? current : nextStatus
            ));
            setError(runtimeOptionsError);
            setIsBootstrapped(true);
          });
          return nextStatus;
        },
      );
    } catch (err) {
      if (isAuthOwnerScopeSupersededError(err)) {
        superseded = true;
        throw err;
      }
      const message = getErrorMessage(err, "登录状态暂时无法加载");
      startTransition(() => {
        setError(message);
        setIsBootstrapped(true);
      });
      throw err;
    } finally {
      if (!superseded && !background) {
        setLoading(false);
      }
    }
  }, [hidePreviousOwnerSurface]);

  const refreshStatus = useCallback(
    () => readStatus({ background: false }),
    [readStatus],
  );

  useEffect(() => {
    void refreshStatus().catch((err) => {
      if (isAuthOwnerScopeSupersededError(err)) {
        return;
      }
      console.warn("[AuthProvider] Auth bootstrap failed:", err instanceof Error ? err.message : err);
    });
  }, [refreshStatus]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined;
    }

    const handleAuthRequired = () => {
      applyAuthOwnerScope(DEFAULT_UNAUTHORIZED_STATUS);
      setLoading(false);
      setError(null);
      setIsBootstrapped(true);
      setStatus((currentStatus) => {
        if (!currentStatus) {
          return DEFAULT_UNAUTHORIZED_STATUS;
        }
        return {
          ...currentStatus,
          authenticated: false,
          username: null,
          user_id: null,
          display_name: null,
          role: null,
          organization_id: null,
          organization_name: null,
          organization_role: null,
          avatar: null,
          auth_method: null,
        };
      });
    };

    const handleOwnerScopeStorageChange = (event: StorageEvent) => {
      if (!isAuthOwnerScopeStorageEvent(event)) {
        synchronizeRoomNavigationStorage(event);
        return;
      }
      // Cookie 与 localStorage 都跨标签页共享；先隐藏旧 owner，再读取服务端权威身份。
      invalidateLocalAuthOwnerScope();
      setError(null);
      setIsBootstrapped(false);
      setStatus(null);
      void refreshStatus().catch((err) => {
        if (isAuthOwnerScopeSupersededError(err)) {
          return;
        }
        console.warn(
          "[AuthProvider] Auth scope refresh failed:",
          err instanceof Error ? err.message : err,
        );
      });
    };

    window.addEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired);
    window.addEventListener("storage", handleOwnerScopeStorageChange);
    const refreshOnFocus = () => {
      if (Date.now() - lastStatusReadAtRef.current < AUTH_FOCUS_REFRESH_COOLDOWN_MS) {
        return;
      }
      void readStatus({ background: true }).catch(() => undefined);
    };
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      window.removeEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired);
      window.removeEventListener("storage", handleOwnerScopeStorageChange);
      window.removeEventListener("focus", refreshOnFocus);
    };
  }, [readStatus, refreshStatus]);

  const login = useCallback(async (username: string, password: string): Promise<AuthStatus> => {
    const nextStatus = await loginApi({ username, password });
    const scopeChanged = applyAuthOwnerScope(nextStatus);
    hidePreviousOwnerSurface(scopeChanged);
    const runtimeOptionsError = await refreshRuntimeOptionsForOwnerChange(
      scopeChanged,
    );
    startTransition(() => {
      setLoading(false);
      setStatus(nextStatus);
      setError(runtimeOptionsError);
      setIsBootstrapped(true);
    });
    return nextStatus;
  }, [hidePreviousOwnerSurface]);

  const logout = useCallback(async (): Promise<AuthStatus> => {
    const nextStatus = await logoutApi();
    const scopeChanged = applyAuthOwnerScope(nextStatus);
    hidePreviousOwnerSurface(scopeChanged);
    const runtimeOptionsError = await refreshRuntimeOptionsForOwnerChange(
      scopeChanged,
    );
    startTransition(() => {
      setLoading(false);
      setStatus(nextStatus);
      setError(runtimeOptionsError);
      setIsBootstrapped(true);
    });
    return nextStatus;
  }, [hidePreviousOwnerSurface]);

  const contextValue = useMemo(() => ({
    status,
    loading,
    isBootstrapped,
    error,
    refreshStatus,
    login,
    logout,
  }), [error, isBootstrapped, loading, login, logout, refreshStatus, status]);

  return (
    <AUTH_CONTEXT.Provider
      value={contextValue}
    >
      {children}
    </AUTH_CONTEXT.Provider>
  );
}

function isSameAuthStatus(current: AuthStatus | null, next: AuthStatus): boolean {
  if (!current) {
    return false;
  }
  const keys = new Set([...Object.keys(current), ...Object.keys(next)]) as Set<keyof AuthStatus>;
  return [...keys].every((key) => Object.is(current[key], next[key]));
}

async function refreshRuntimeOptionsForOwnerChange(
  scopeChanged: boolean,
): Promise<string | null> {
  if (!scopeChanged) {
    return null;
  }
  try {
    await hydrateRuntimeOptions();
    return null;
  } catch (error) {
    if (isAuthOwnerScopeSupersededError(error)) {
      throw error;
    }
    console.warn(
      "[AuthProvider] Runtime options refresh failed after owner change:",
      error instanceof Error ? error.message : error,
    );
    return RUNTIME_OPTIONS_SCOPE_REFRESH_ERROR;
  }
}
