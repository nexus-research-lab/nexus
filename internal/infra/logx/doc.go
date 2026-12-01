// Package logx 提供结构化日志：handler、渲染、配色与滚动落盘。
//
// L2 | 父级: internal/infra（L1 见 AGENTS.md）
//
// 成员清单：
//   - logger.go / handler.go：Logger、slog handler、上下文注入（含仅供日志关联与下游透传的请求 ID）与文本预览。
//   - pretty.go / render.go / color.go：美化输出、渲染、ANSI 配色与日志模型。
//   - rolling.go：滚动落盘。
//   - extract.go / value.go：候选字段抽取、取值与默认复合值长度截断。
//
// 长期日志治理约定：
//   - 进程入口必须调用 slog.SetDefault(logger)，保证所有包级 slog 调用统一走 logx 落盘与级别控制。
//   - 级别分层：Error 仅用于已失败/已拒绝操作；Warn 用于可恢复降级、超时与审计越界；Info 仅记录低频生命周期与状态迁移；
//     Debug 承载逐消息派发、完整环境变量键/参数、逐 chunk 确认与后台周期维护。
//   - 统一规范字段名：session_key、agent_id、round_id、room_id、conversation_id、request_id、err（禁止单字母缩写或 error 混用）。
//   - 隐私与体量护栏：Info 日志禁止记录用户输入正文（如 content_preview），仅保留 content_chars 等长度摘要；
//     禁止在 Info 重复展开高基数切片（如 50+ env key），详表归属 Debug。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package logx
