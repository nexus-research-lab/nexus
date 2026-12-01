// Package terminal 封装交互式终端的 HTTP 与 WebSocket handlers。
//
// L2 | 父级: internal/handler（L1 见 AGENTS.md）
//
// 成员清单：
//   - handlers.go：终端创建/列表/关闭 HTTP 路由与 `/ws/terminals/{terminal_id}` 二进制 PTY 双向通道。
//     这些路由只给本机桌面宿主挂载（`internal/app/server` 的 desktopTerminalAllowed：`NEXUS_APP_MODE=desktop`、
//     loopback 监听地址与 `NEXUS_DESKTOP_SESSION_TOKEN` 三者同时成立）；网页或公网部署不暴露终端。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package terminal
