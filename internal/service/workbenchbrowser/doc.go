// Package workbenchbrowser 把桌面 App 工作台内置浏览器（macOS WKWebView / Windows WebView2）接成 Agent 可驱动的浏览器后端。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 与 service/browser（Chrome 扩展）是并列的两个后端，由 mcp/browser 的 target 显式选择，绝不互相静默回退：
// 扩展操作用户真实 Chrome（带登录态），工作台浏览器是隔离存储、与用户共享同一个可见窗格。
//
// 成员清单：
//   - service.go：按 owner 登记桌面前端宿主连接（最新连接生效，断开回落到上一条）、带预算的指令往返与回执路由。
//   - actions.go：模型 action 到宿主原语（navigate / history / evaluate / screenshot / state / close）的单一动作表，
//     批处理、快照增量与 wait_for_url 轮询；不支持的 action 明确提示改用 target=extension。
//   - agent_runtime.js：随 evaluate 下发的页面侧运行时（可访问性快照与 @e 引用、合成指针/键盘输入、填表、正文提取、控制台缓冲读取）。
//
// 宿主协议（WebSocket，subprotocol 与桌面会话一致）：
//
//	host → server  {type:"workbench_browser.ready", protocol_version}
//	server → host  {type:"workbench_browser.command", id, op, room_id, agent_id, params, budget_ms}
//	host → server  {type:"workbench_browser.result", id, result | error}
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package workbenchbrowser
