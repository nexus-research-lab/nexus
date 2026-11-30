// INPUT: 当前固定 Connector 详情与 MCP tools/list API。
// OUTPUT: 按配置身份隔离快照和失败，并拒绝旧响应的固定 Connector 工具目录、失败和显式刷新动作。
// POS: 固定 MCP Connector 详情页的只读资源控制器；只投影读取模式，未连接时不发请求。
"use client";

import { useMemo } from "react";

import { getConnectorMCPToolsApi } from "@/lib/api/capability/connector-api";
import type { ConnectorDetail } from "@/types/capability/connector";

import { useMCPToolCatalog } from "../mcp/use-mcp-tool-catalog";

export function useConnectorMCPTools(detail: ConnectorDetail | null) {
  const supported = detail?.connector_id === "richmail";
  const connected = detail?.connection_state === "connected";
  const identity = useMemo(() => detail ? [
    detail.connector_id,
    detail.connection_state,
    detail.mcp_server_url ?? "",
  ].join("\0") : "", [detail]);
  const tools = useMCPToolCatalog({
    connectorId: detail?.connector_id ?? null,
    identity,
    loadTools: getConnectorMCPToolsApi,
    mode: supported && connected ? "load" : "clear",
    reloadKey: detail,
  });

  return { ...tools, supported };
}
