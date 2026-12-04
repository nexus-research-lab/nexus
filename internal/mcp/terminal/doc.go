// Package terminal 提供挂载在 nexus MCP 下的只读工作台终端感知工具 read_terminal。
// 该工具只在满足本机桌面宿主条件（desktop + loopback + DesktopSessionToken）时由 app/runtime 装配，
// 始终绑定调用方不可变的 OwnerUserID 与 AgentID，绝不向终端写入输入或执行命令。
package terminal
