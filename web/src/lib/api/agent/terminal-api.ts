// INPUT: Agent ID、终端 ID 与初始行列配置。
// OUTPUT: 交互式终端 REST 命令客户端与带桌面鉴权子协议的 WebSocket 连接地址。
// POS: 终端 HTTP/WS 协议边界；不直接持有终端实例或 UI 状态。

import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import { requestApi } from "@/lib/api/core/http";

export interface TerminalSessionInfo {
  terminal_id: string;
  agent_id: string;
  cwd: string;
  shell: string;
  cols: number;
  rows: number;
  status: "running" | "exited";
  exit_code?: number | null;
  created_at: string;
}

export interface CreateTerminalParams {
  project_id?: string;
  cwd?: string;
  cols?: number;
  rows?: number;
}

export async function createTerminalApi(
  agentId: string,
  params: CreateTerminalParams = {},
): Promise<TerminalSessionInfo> {
  const baseUrl = getAgentApiBaseUrl();
  return requestApi<TerminalSessionInfo>(
    `${baseUrl}/agents/${encodeURIComponent(agentId)}/terminals`,
    {
      method: "POST",
      body: JSON.stringify(params),
    },
  );
}

export async function listTerminalsApi(
  agentId: string,
): Promise<TerminalSessionInfo[]> {
  const baseUrl = getAgentApiBaseUrl();
  return requestApi<TerminalSessionInfo[]>(
    `${baseUrl}/agents/${encodeURIComponent(agentId)}/terminals`,
    {
      method: "GET",
    },
  );
}

export async function closeTerminalApi(
  agentId: string,
  terminalId: string,
): Promise<void> {
  const baseUrl = getAgentApiBaseUrl();
  await requestApi<{ closed: boolean }>(
    `${baseUrl}/agents/${encodeURIComponent(agentId)}/terminals/${encodeURIComponent(terminalId)}`,
    {
      method: "DELETE",
    },
  );
}

/** 推导与当前 API 同源的终端 WebSocket 地址（/ws/terminals/{terminalId}）。 */
export function buildTerminalWebSocketUrl(terminalId: string): string {
  const apiBase = getAgentApiBaseUrl().replace(/\/+$/, "");
  const wsBase = apiBase
    .replace(/^https:\/\//i, "wss://")
    .replace(/^http:\/\//i, "ws://");
  return `${wsBase}/ws/terminals/${encodeURIComponent(terminalId)}`;
}
