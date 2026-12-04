// Package command 定义 round-scoped nexus.command MCP 工具的请求协议、可信 Actor 与领域操作适配。
//
// L2 | 父级: internal/mcp（L1 见 AGENTS.md）
//
// 成员:
//   - contract.go / input_schema.go：领域请求、contract、operation、result 与按稳定顺序汇总字段错误并附相同 input_schema 的输入校验。
//   - actor.go：模型不能覆盖的 physical-round Actor capability。
//   - tool.go：单一 nexus MCP server 中 command 工具的 schema（NewToolForDomains 按开放的 domain 生成描述）、本轮 Execution schema 复用提示、request_id 格式与条件必填说明、纠错和回执适配；非对象 JSON 结果在结构面包装为 result 字段，文本面保留原值。
//   - diagnostics.go：独立的调用 start/finish 日志、注册操作标签、结果分类与哈希关联；不写正文，不参与 mutation receipt 或重放。
//   - subagent/：子任务 contract、同轮去重与宿主原生控制回连。
//   - goal/：Goal 服务窄契约与固定语义操作。
//   - execution/：Execution/WorkGraph 服务窄契约与固定语义操作。
//   - computer/：round-scoped Computer Use 能力、opaque target/observation 与 mutation reconcile 操作。
//   - followup/：常驻会话跟进的 list/schedule/cancel 操作；只对主智能体 round 开放，领域规则在 dm service。
//   - thread/：常驻线程的 list/start/message/close 操作；主窗口与项目协调者全部可用，线程只能管自己，领域规则在 thread service。
//
// physical-round 共用上下文、重试状态和 typed receipt 位于父级 internal/mcp；
// 托管 Goal/Execution Skill 绑定目录位于 internal/service/agent。
//
// [PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md（L1）
package command
