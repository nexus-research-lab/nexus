// Package permission 处理 runtime 阻塞式人工交互的呈现与多 transport 响应。
//
// L2 | 父级: internal/runtime（L1 见 AGENTS.md）
//
// 成员清单：
//   - mode.go：权限模式归一化；可保存档位只有 default/auto/bypassPermissions，退役的 acceptEdits/plan/dontAsk 映射到 auto，plan 只经 NormalizeRequestMode 随 /plan 单次请求下发。
//   - request.go：无限时等待用户响应（批准有效期由业务在用户点击后计算）、按绑定时快照与注册时接收者互斥投递、按创建顺序和请求身份稳定重放，并向 Room 投影待确认状态的请求模型。
//   - presenter.go：批准、问答及未知工具的兼容呈现，明确投影单次沙箱外执行、目标连接与审核原因。
//   - context.go：Sender/Room 广播抽象、session 绑定、DM 生命周期 Room 投影、重连活动 route 快照、pending 变化信号与 owner lease 路由上下文。
//   - session_decision.go：Web 与 active-paired IM 共用的 session-scoped pending 查询/决策入口；无 ID 命令只命中唯一请求；成员 runtime key 只匹配该成员，公区 dispatch key 保留聚合语义。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package permission
