/**
 * INPUT: 无（当前 owner 的主窗口）。
 * OUTPUT: `/main/deliverables` 的类型化客户端：列出主窗口与其后台任务交付过的文件。
 * POS: 交付列表 HTTP 传输边界；不读取 Store，不解释错误文案。
 */
import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import { requestApi } from "@/lib/api/core/http";
import type { DeliveryView } from "@/types/conversation/deliverable";

export async function listMainDeliverablesApi(): Promise<DeliveryView[]> {
  return requestApi<DeliveryView[]>(`${getAgentApiBaseUrl()}/main/deliverables`, { method: "GET" });
}
