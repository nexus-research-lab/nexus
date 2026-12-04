// Package thread 提供常驻线程的 HTTP handlers：主窗口任务面板与项目概览共用。
//
// L2 | 父级: internal/handler（L1 见 AGENTS.md）
//
// 只做入参解析（字符串在此裁剪一次）、按路径确定作用域、调用 service/thread 与错误映射；owner 鉴权、并发上限与生命周期都在服务层。
// 失败一律以 FailureCore 写出稳定 code（thread.*），前端据此就地提示。
//
// 成员清单：
//   - handlers.go：主窗口线程的列出、新建（用户自己开的任务）与收尾，项目线程的列出与收尾，以及错误映射。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package thread
