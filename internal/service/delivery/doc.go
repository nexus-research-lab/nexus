// Package delivery 记下智能体经 nexus.deliver_files 交付的文件，并为主窗口「产出」面板列出它们。
//
// L2 | 父级: internal/service（L1 见 AGENTS.md）
//
// 交付在 deliver_files 校验通过后登记（每个路径一行，按会话与轮次），登记失败只记日志，不影响交付本身。
// 主窗口产出只取主智能体在主窗口会话与主窗口后台线程会话里的交付，同一路径只留最近一次，并标出来自哪条线程；
// 项目与其他智能体的交付不进入。主智能体、主窗口对话与线程列表只经窄接口读取，本包不依赖 service/thread 的实现。
// 产品语义见 docs/specs/main-agent-spec.md。
//
// 成员清单：
//   - service.go：Service、依赖接缝（MainAgents、MainWindows、MainThreads）、登记（RecordDeliveries）、主窗口产出列表（ListMain）与变化通知。
//
// 暴露接口：Service、NewService、MainAgents、MainWindows、MainThreads。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
package delivery
