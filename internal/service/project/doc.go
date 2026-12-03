// Package project 实现 Project 的领域规则：一个人在一个工作目录里的长期工作。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 协调者（主智能体在项目语境中运行）与它开的线程都在 Project 的工作目录里干活；本包落数据、
// 工作目录规则与项目状态目录，并经 coordinator.go 向 DM / Automation 提供项目对话事实与生命周期控制，
// 不直接依赖运行时。产品语义见 docs/specs/project-spec.md。
//
// 成员清单：
//   - service.go：Service、错误词汇、创建 / 列表 / 读取 / 条件更新 / 删除，以及到 protocol.ProjectView 的唯一投影（含协调者 session key）。
//   - coordinator.go：协调者接缝——按对话读取 Coordinator（运行环境覆盖、生命周期闸门、每轮项目头部），
//     状态或目录变化后中断 / 唤醒协调者与线程、归档停用定时任务，删除前删任务并撤销待处理事件；协调者头部带线程索引。
//   - thread.go：线程——开线程（并发上限内启动、超出排队、每日上限）、追加输入、收尾、列出与状态推导（生命周期叠加运行时事实），
//     改标题、线程给协调者捎话（MessageCoordinator）与线程之间的消息（MessageThread 带发送方），
//     协调者转交时逐字附上用户原话（roundUserQuotes），线程对话的运行时事实（ThreadByConversation，项目记忆可写），
//     线程一轮结束时记回复、有回复才转告协调者并补位排队线程；线程变化经 SetThreadsChangedNotifier 实时通知。
//   - workdir.go：工作目录规则——桌面与本地单用户可选任意本机目录，认证部署只能在 owner 的
//     workspace/.projects/ 下选择或新建；规范化、唯一性前置检查、目录失效探测（CheckWorkDir）与服务端候选目录。
//   - state_dir.go：项目状态目录 users/<owner>/state/projects/<id>/（memory/、context/）的创建与删除，全部经 confinedfs。
//   - context_item.go：附加上下文文件的上传、列出与删除；文件副本放在状态目录 context/ 下。
//   - files.go：项目文件面——工作目录只读浏览与项目记忆（memory/）的快照、读取、条件写入、删除；规则沿用 service/workspace.Files。
//
// 暴露接口：Service、NewService、CreateInput、UpdateInput、Coordinator、ThreadFacts、ThreadMessage、ThreadPeer、ThreadUpdate、ResidentActivity、StartThreadInput、ThreadMessageInput、ThreadCommandScope、MainAgents、Coordinators、CoordinatorTasks、ErrWorkDirMissing、Err*。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package project
