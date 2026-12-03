// Package message 把 runtime/SDK 消息映射并投影为 Nexus 事件与 assistant 快照。
//
// L2 | 父级: internal（L1 见 AGENTS.md）
//
// 成员清单：
//   - file_delivery.go：精确 nexus.deliver_files 回执投影；与 workspace_artifact.go 区分工作文件变更和显式交付，保留产出 Agent/round。
//   - reducer.go：实时续接与历史回放共用的唯一轮次归约器；轮次身份只来自显式边界事件（用户输入 / runtime 自唤醒 / 隐式），回放行带 transcript 行号游标，ProjectionVersion 变化使持久化读模型重建。
//   - processor.go / event_mapper.go：SDK 消息分发、状态持有、内部中断归一化、统一事件封装与场景装饰。
//   - system.go / task_event.go / memory_attachment.go：可见系统事件（含独立自动审核记录）、用户引导、后台任务事件、记忆引用与同消息多 child token 快照；子任务身份与终态识别供 DM/Room 共用。
//   - result_message.go：assistant API 错误、终态结果消息与 Provider 内容安全拦截归一化。
//   - tool_result.go / workspace_artifact.go / workgraph_artifact.go：工具结果消息、typed applied mutation 观察、fail-closed Goal 进展、工作区产物与受管 WorkGraph 草图卡片投影。
//     Computer Use 观察和动作后观察的图片与 AX 内容只供即时模型响应，持久化投影保留摘要。
//   - segment_assistant.go / projection_result.go：assistant 分段、工具输入与自然语言易失进度投影、结果摘要、排除思考/工具过程的末尾正文提取与 160 字短摘要，以及只公开已知耗时/actual token 的 Goal 完成收据挂载。
//   - helpers.go：共享归一化与单路径 block 投影辅助；block 的 input/content 优先复用原始 JSON 值，免去编解码往返。
//   - runtime_wake.go：runtime 自唤醒（后台任务完成后自行开启 turn）的触发描述、marker 元数据与用户行装饰；live 与 transcript 投影共用同一摘要以对齐 round。
//   - visible_transcript.go：宿主后台模型共用的可见对话摘录（只含用户 / Agent 正文，保留最近部分）。
//   - history_result_summary.go：历史结果的物理 Agent round 配对、旧记录兼容与未匹配结果合成；配对后与实时路径共用 result 终态落点（is_complete、stop_reason），并收口同一 Agent 执行轮的其余 assistant 块；不依赖存储或索引实现。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package message
