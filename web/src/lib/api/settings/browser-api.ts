import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import { requestApi } from "@/lib/api/core/http";

/** 一个已连接的 Chrome 配置；default 为智能体默认使用的（用户最近聚焦的）配置。 */
export interface BrowserExtensionProfile {
  id: string;
  label: string;
  browser_name?: string;
  extension_version?: string;
  default?: boolean;
}

export interface BrowserExtensionStatus {
  browser_name?: string;
  profiles?: BrowserExtensionProfile[];
  connected: boolean;
  connection_state: "connected" | "disconnected" | "incompatible";
  extension_version?: string;
  observed_extension_version?: string;
  observed_protocol_version?: string;
  protocol_version: string;
}

const BROWSER_STATUS_API_URL = `${getAgentApiBaseUrl()}/internal/browser/status`;

export async function getBrowserExtensionStatusApi(): Promise<BrowserExtensionStatus> {
  return requestApi<BrowserExtensionStatus>(BROWSER_STATUS_API_URL, {
    method: "GET",
    timeout_ms: 5_000,
  });
}
