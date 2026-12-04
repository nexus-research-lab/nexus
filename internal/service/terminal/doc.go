// Package terminal 提供绑定 Agent workspace 与 owner 作用域的交互式 PTY 终端会话管理。
// 终端只属于桌面 App：HTTP/WS 入口仅在 desktop 模式 + loopback 监听 + 宿主会话 token 时挂载，网页部署不提供在服务器上开 Shell 的能力。
package terminal
