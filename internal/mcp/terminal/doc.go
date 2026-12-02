// Package terminal 提供挂载在 nexus MCP 下的只读工作台终端感知工具 read_terminal。
// 该工具只在满足本机桌面宿主条件（desktop + loopback + DesktopSessionToken）时由 app/runtime 装配，
// 始终绑定调用方不可变的 OwnerUserID 与 AgentID，绝不向终端写入输入或执行命令。
//
// L2 | 父级: internal/mcp（L1 见 AGENTS.md）
//
// 成员清单：
//   - server.go：BuildTools 与严格参数解析、只读快照投影。
//   - server_test.go：参数校验、不可变身份绑定、空终端与错误透传测试。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package terminal
