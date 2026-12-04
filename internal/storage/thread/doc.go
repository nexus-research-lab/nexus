// Package thread 持久化常驻线程：主窗口与项目协调者为一件事开的独立对话。
//
// L2 | 父级: internal/storage（L1 见 AGENTS.md）
//
// 只承载 SQL 与行模型；并发上限、排队、每日上限与状态推导都在 service/thread。
// 所有查询都带 owner_user_id 与作用域条件（scope_kind，project 作用域另带 project_id）；生命周期只经条件更新推进。
// 项目删除时 project 作用域的线程随 projects 行在同一事务里删除（见 storage/project.Repository.Delete）。
//
// 成员清单：
//   - repository.go：Thread 行模型、新建、撤回未启动的新建、按作用域 / 线程对话查找、当日新建数、生命周期条件迁移、改标题与最近回复记录。
//
// 暴露接口：Thread、ErrNotFound、Repository、NewRepository。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package thread
