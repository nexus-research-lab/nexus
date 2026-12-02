// Package browser 把完整浏览器操作暴露为 nexus MCP 中的单个工具。
//
// 工具有 workbench（桌面工作台内置浏览器）与 extension（用户 Chrome 扩展）两个后端，
// 由 target 参数显式选择；默认值按部署固定，所选后端失败时直接报错，绝不静默改用另一个。
//
// L2 | 父级: internal/mcp（L1 见 AGENTS.md）
//
// 成员清单：
//   - server.go：按可用后端生成 target 与动作 schema、动态描述各后端连接状态与 workbench 能力缺口，
//     路由调用并分离模型紧凑文字与完整结构化结果。
//   - server_test.go：默认 target、显式 target 不回落、status 双后端与单后端部署回归。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package browser
