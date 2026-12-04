// Package thread 定义常驻线程的 nexus.command 操作：主窗口与项目协调者列出、开、追加输入与收尾线程；线程改自己的标题、给协调者捎话、给有依赖的线程发消息、收尾自己。
//
// L3 | 父级: internal/mcp/command
//
// 成员清单：
//   - registry.go：list_threads（inspect）、start_thread、message_thread、close_thread（协调者），rename_thread、message_coordinator、message_thread、close_thread（线程）与结果投影。
//
// 领域规则（并发上限、排队、每日上限、生命周期）全部由 thread service 执行；这里只做输入映射与一次性裁剪，调用方身份与作用域由宿主 Actor 的会话固定。
package thread
