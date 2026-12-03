// Package workbenchbrowser 承载桌面前端到工作台浏览器服务的 WebSocket 宿主通道。
//
// L2 | 父级: internal/handler（L1 见 AGENTS.md）
//
// 成员清单：
//   - handler.go：`/ws/workbench-browser` 握手（协议版本）、按认证 owner 登记宿主、心跳与回执转交。
//     只给本机桌面宿主挂载（与交互式终端同一 desktopTerminalAllowed 门禁）；不解释浏览器动作。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package workbenchbrowser
