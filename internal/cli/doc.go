// Package cli 装配 nexusctl / nexuscfg 命令行应用，并持有 AppServices、数据库与
// owner/global scope 等本地控制面能力。模型侧结构化命令位于 internal/mcp/command，
// 不经本包或 shell 执行。
package cli
