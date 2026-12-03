// Package project 持久化 Project、附加上下文条目与线程。
//
// L2 | 父级: internal/storage（L1 见 AGENTS.md）
//
// 只承载 SQL 与行模型：工作目录规范化、目录状态探测和项目状态目录的文件操作都在 service/project。
// 所有查询都带 owner_user_id 条件；修改只走带 revision 的条件更新，revision 不匹配返回 ErrRevisionConflict。
//
// 成员清单：
//   - model.go：Project、ContextItem 行模型（状态词汇沿用 protocol.ProjectStatus / ProjectWorkDirState）。
//   - repository.go：项目的增删查、按 owner + work_dir 查重、按协调者对话 conversation_id 查找、条件更新与附加上下文条目的增删列。
//   - thread.go：线程行模型、新建、按项目 / 线程对话查找、当日新建数、生命周期条件迁移与最近回复记录。
//
// 暴露接口：Project、ContextItem、Thread、ErrNotFound、ErrRevisionConflict、ErrWorkDirTaken、Repository、NewRepository。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package project
