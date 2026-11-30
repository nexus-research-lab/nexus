// INPUT: 当前自定义 MCP 配置身份与工具目录 API。
// OUTPUT: 按配置身份隔离快照和失败，并拒绝旧响应的工具目录快照、失败和显式刷新动作。
// POS: 自定义 MCP 详情页工具发现资源控制器；只投影读取模式，停用时保留已有目录。
"use client";

import { useMemo } from "react";

import { getCustomMCPToolsApi } from "@/lib/api/capability/connector-api";
import type { CustomMCPServer } from "@/types/capability/connector";

import { useMCPToolCatalog, type MCPToolCatalogMode } from "../../mcp/use-mcp-tool-catalog";

function getCustomMCPToolMode(server: CustomMCPServer | null): MCPToolCatalogMode {
  if (!server || server.configuration_state !== "ready") return "clear";
  return server.enabled ? "load" : "pause";
}

export function useCustomMCPTools(server: CustomMCPServer | null) {
  const identity = useMemo(() => server ? [
    server.connector_id,
    server.configuration_state,
    server.enabled ? "enabled" : "disabled",
    server.type,
    server.command ?? "",
    ...(server.args ?? []),
    server.url ?? "",
    server.auth_type ?? "",
  ].join("\0") : "", [server]);

  return useMCPToolCatalog({
    connectorId: server?.connector_id ?? null,
    identity,
    loadTools: getCustomMCPToolsApi,
    mode: getCustomMCPToolMode(server),
    reloadKey: server,
  });
}
