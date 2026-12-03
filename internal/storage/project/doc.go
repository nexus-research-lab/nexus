// Package project 持久化 Project 与附加上下文条目；项目线程在 storage/thread。
//
// L2 | 父级: internal/storage（L1 见 AGENTS.md）
//
// 只承载 SQL 与行模型：工作目录规范化、目录状态探测和项目状态目录的文件操作都在 service/project。
// 所有查询都带 owner_user_id 条件；修改只走带 revision 的条件更新，revision 不匹配返回 ErrRevisionConflict。
//
// 成员清单：
//   - model.go：Project、ContextItem 行模型（状态词汇沿用 protocol.ProjectStatus / ProjectWorkDirState）。
//   - repository.go：项目的增删查、按 owner + work_dir 查重、按协调者对话 conversation_id 查找、条件更新与附加上下文条目的增删列；删除时同一事务清掉项目作用域的线程行。
//
// 暴露接口：Project、ContextItem、ErrNotFound、ErrRevisionConflict、ErrWorkDirTaken、Repository、NewRepository。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package project
