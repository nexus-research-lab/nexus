/**
 * INPUT: 后端 `protocol.DeliveryView` 的 JSON 形状。
 * OUTPUT: 主窗口「产出」面板的一项：智能体用 deliver_files 交付过的文件。
 * POS: 交付跨层协议；列表资源与面板归 features/conversation/room/deliverables。
 */

export interface DeliveryView {
  /** 相对 agent_id 所属 workspace 的路径。 */
  path: string;
  agent_id: string;
  delivered_at: string;
  /** 只在交付来自主窗口的后台任务时给出。 */
  thread_id?: string;
  thread_title?: string;
}
