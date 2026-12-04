// Package thread 实现常驻线程的领域规则：主窗口与项目协调者为一件事开的独立持久对话。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 一套线程模型服务两种常驻协调者：作用域 main 的线程在主智能体 workspace 里运行、与主窗口共享个人记忆，结果交回主窗口；
// 作用域 project 的线程在项目工作目录里运行、共享项目记忆，结果交回项目协调者。存储状态、推导状态、并发排队、
// 每日上限、用户原话透传与 thread_update 回报对两者完全相同，差别只在 service.go 的宿主解析（host）。
// 输入在 handler 与 MCP 入口裁剪一次，本包直接信任。运行时动作只经 Runtime 接缝交给 DM；项目事实只经 Projects 接缝读取，本包不依赖 service/project。产品语义见
// docs/specs/main-agent-spec.md 与 docs/specs/project-spec.md。
//
// 成员清单：
//   - service.go：Service、错误词汇、依赖接缝（MainAgents、MainWindows、Projects、Runtime）与往来载荷（Message、Peer、Update、Activity），
//     作用域宿主事实（是否接收新线程、并发上限）与协调者 session key 的解析，作用域锁（开线程与排队补位串行，防并发超发），线程变化通知。
//   - thread.go：列出、开线程（并发上限内启动、超出排队、每日上限；启动失败撤回；用户直接开的任务没写标题时取任务第一行）、追加输入（协调者或依赖线程，已收尾的重新打开）、改标题、
//     线程给协调者捎话、收尾（done / stopped，停止时中断并撤销待处理输入）、排队补位（启动失败退回排队）与状态推导（生命周期叠加运行时事实）。
//   - resident.go：线程对话事实（ByConversation）、线程工具调用方作用域（CommandScopeOf：线程、项目协调者或主窗口）、
//     协调者头部的线程索引、线程一轮结束时记回复并转告协调者、用户直接开口时重新打开、运行态变化通知，以及项目暂停 / 恢复 / 删除对线程的影响。
//
// 暴露接口：Service、NewService、StartInput、MessageInput、Facts、CommandScope、Message、Peer、Update、Activity、ProjectHost、
// MainAgents、MainWindows、Projects、Runtime、Err*。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package thread
