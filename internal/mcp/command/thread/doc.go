// Package thread 定义常驻线程的模型工具：主窗口与项目协调者用一级 start_thread 开线程，经 nexus.command 列出、追加输入与收尾线程；线程改自己的标题、给协调者捎话、给有依赖的线程发消息、收尾自己。
//
// L3 | 父级: internal/mcp/command
//
// 成员清单：
//   - registry.go：list_threads（inspect）、message_thread、close_thread（协调者），rename_thread、message_coordinator、message_thread、close_thread（线程）与结果投影；start_thread 的操作定义也在这里。
//   - tool.go：协调者的一级 start_thread 工具（扁平参数，不经 nexus.command 的 contract / invoke）。
//
// 领域规则（并发上限、排队、每日上限、生命周期）全部由 thread service 执行；这里只做输入映射与一次性裁剪，调用方身份与作用域由宿主 Actor 的会话固定。
package thread
