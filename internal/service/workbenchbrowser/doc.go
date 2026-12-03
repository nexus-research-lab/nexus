// Package workbenchbrowser 把桌面 App 工作台内置浏览器（macOS WKWebView / Windows WebView2）接成 Agent 可驱动的浏览器后端。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 与 service/browser（Chrome 扩展）是并列的两个后端，由 mcp/browser 的 target 显式选择，绝不互相静默回退：
// 扩展操作用户真实 Chrome（带登录态），工作台浏览器是隔离存储、与用户共享同一个可见窗格。
// 本包只提供原语；页面动作语义（代码模式的 state/click/type…）在 service/browsercode。
//
// 成员清单：
//   - service.go：按 owner 登记桌面前端宿主连接（最新连接生效，断开回落到上一条）、带预算的指令往返与回执路由。
//   - host.go：browsercode.Host 适配（navigate / history / evaluate / click / key / text / screenshot / cdp），
//     以及工作台专属的 logs()（读取宿主注入的页面控制台缓冲）与 close()。
//
// 宿主协议（WebSocket，subprotocol 与桌面会话一致）：
//
//	host → server  {type:"workbench_browser.ready", protocol_version}
//	server → host  {type:"workbench_browser.command", id, op, room_id, agent_id, params, budget_ms}
//	host → server  {type:"workbench_browser.result", id, result | error}
//
// op（协议版本 2）：navigate{url} / history{direction} / evaluate{script, world} / click{x,y} /
// key{key: browsercode.KeySpec} / text{text} / screenshot{format} / cdp{method, params} / state / close。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package workbenchbrowser
