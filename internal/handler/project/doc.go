// Package project 提供 Project 的 HTTP handlers。
//
// L2 | 父级: internal/handler（L1 见 AGENTS.md）
//
// 只做入参解析（字符串在此裁剪一次）、调用 service/project 与错误映射；工作目录规则、owner 鉴权与
// 状态目录都在服务层。失败一律以 FailureCore 写出稳定 code（project.*，文件面为 workspace.*），前端据此就地提示。
//
// 成员清单：
//   - handlers.go：项目增删改查、附加上下文上传 / 删除、服务端工作目录候选的列出与新建，以及错误映射（文件面沿用 workspace.* code）。
//   - files.go：工作目录的只读浏览（单目录列举、文件正文）与项目记忆的快照、读取、条件写入、删除。
//   - threads.go：线程的列出与收尾（done / stopped）；开线程与发消息只经协调者工具。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package project
