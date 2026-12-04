// Package delivery 持久化文件交付记录：智能体经 nexus.deliver_files 登记的最终产物。
//
// L2 | 父级: internal/storage（L1 见 AGENTS.md）
//
// 只承载 SQL 与行模型；哪些会话算主窗口、文件是否仍在由 service/delivery 判断。
// 所有查询都带 owner_user_id 与 agent_id；同一轮重复登记同一路径只留一行。
//
// 成员清单：
//   - repository.go：Delivery 行模型、批量登记（冲突忽略）与按 Agent 读取最近的交付。
//
// 暴露接口：Delivery、Repository、NewRepository。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package delivery
