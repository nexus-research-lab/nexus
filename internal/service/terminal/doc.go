// Package terminal 提供绑定 Agent workspace 与 owner 作用域的交互式 PTY 终端会话管理。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 成员清单：
//   - model.go：终端会话投影与创建参数模型。
//   - ring_buffer.go：256 KiB 有界环形回放缓冲，用于工作台折叠恢复与 WS 重连回放。
//   - pty.go / pty_unix.go / pty_windows.go：跨平台 PTY 进程抽象（Unix creack/pty + 进程组回收，Windows ConPTY + Job Object 回收）。
//   - service.go：owner 隔离、confinedfs cwd 边界校验、Linux enforce 沙箱门禁、每 owner 并发上限（6）与关闭全量回收。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package terminal
