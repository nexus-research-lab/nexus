// INPUT: MCP 配置身份、读取模式、Connector ID、工具目录读取函数与同作用域重读键。
// OUTPUT: 按配置身份隔离的工具目录快照、失败、加载态和显式刷新动作；拒绝旧请求的迟到结果。
// POS: 固定与自定义 MCP 工具目录共用的读取资源原语；不决定何时可读，模式由调用方投影。
"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  getResourceFailure,
  type ResourceFailure,
} from "@/lib/error-message";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { CustomMCPToolCatalog } from "@/types/capability/connector";

/**
 * - `load`: 读取当前配置的工具目录。
 * - `clear`: 当前配置不可读，丢弃快照和失败。
 * - `pause`: 当前配置暂停读取，保留已有快照、只清除失败。
 */
export type MCPToolCatalogMode = "load" | "clear" | "pause";

interface ScopedValue<T> {
  identity: string;
  value: T;
}

interface UseMCPToolCatalogOptions {
  connectorId: string | null;
  identity: string;
  loadTools: (connectorId: string) => Promise<CustomMCPToolCatalog>;
  mode: MCPToolCatalogMode;
  /** 同一配置身份下变化时重新读取，例如上游详情对象被刷新。 */
  reloadKey: unknown;
}

export function useMCPToolCatalog({
  connectorId,
  identity,
  loadTools,
  mode,
  reloadKey,
}: UseMCPToolCatalogOptions) {
  const { t } = useI18n();
  const requestIdRef = useRef(0);
  const [catalogSnapshot, setCatalog] = useState<ScopedValue<CustomMCPToolCatalog> | null>(null);
  const [failureSnapshot, setFailure] = useState<ScopedValue<ResourceFailure> | null>(null);
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (mode !== "load" || !connectorId) {
      requestIdRef.current += 1;
      if (mode !== "pause") setCatalog(null);
      setFailure(null);
      setLoading(false);
      return undefined;
    }
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setFailure(null);
    void loadTools(connectorId)
      .then((nextCatalog) => {
        if (requestId === requestIdRef.current) setCatalog({ identity, value: nextCatalog });
      })
      .catch((error: unknown) => {
        if (requestId !== requestIdRef.current) return;
        const failure = getResourceFailure(error, t("capability.custom_mcp_tools_load_failed"));
        if (failure.access) setCatalog(null);
        setFailure({ identity, value: failure });
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setLoading(false);
      });
    return () => {
      if (requestId === requestIdRef.current) requestIdRef.current += 1;
    };
  }, [connectorId, identity, loadTools, mode, reloadKey, revision, t]);

  const refresh = useCallback(() => {
    setRevision((current) => current + 1);
  }, []);

  const catalog = catalogSnapshot?.identity === identity ? catalogSnapshot.value : null;
  const failure = failureSnapshot?.identity === identity ? failureSnapshot.value : null;

  return { catalog, failure, loading, refresh };
}
