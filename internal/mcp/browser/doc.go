// Package browser 把浏览器操作暴露为 nexus MCP 中的单个代码模式工具。
//
// 模型提交 JavaScript，在每个后端 + 会话一个的持久 REPL（internal/service/browsercode）里执行；
// 工具有 workbench（桌面工作台内置浏览器）与 extension（用户 Chrome 扩展）两个后端，
// 由 target 参数显式选择；默认值按部署固定，所选后端失败时直接报错，绝不静默改用另一个。
//
// L2 | 父级: internal/mcp（L1 见 AGENTS.md）
//
// 成员清单：
//   - server.go：按可用后端生成 {code, target, timeout_ms} schema、动态描述函数清单与各后端连接状态，
//     组装运行时键与本轮 Host/专属函数，把文本输出与截图渲染为工具结果。
//   - server_test.go：默认 target、按后端隔离的持久变量、显式 target 不回落、未连接描述与单后端部署回归。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package browser
