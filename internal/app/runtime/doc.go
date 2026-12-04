// Package runtime 装配 Nexus 进程向 Agent runtime 暴露的宿主能力。
//
// 通讯 MCP 固化实际输入证据与 exact Session/round，IM 回传地址由宿主解析。
//
// L2 | 父级: internal/app（L2 见 ../doc.go）
//
// 成员清单：
//   - builtin_tools.go：装配绑定当前 Agent/round 的文件交付、浏览器、图片生成、可视化及桌面宿主专享只读终端（read_terminal）工具，不接受模型选择身份。
//   - command.go / builtin_tools.go / *_mcp.go：round-scoped nexus MCP、内建工具与显式选择的第三方 Connector MCP（含 RichMail 与复用 OAuth 授权的 GitHub 远程 MCP）。
//   - command.go：从 SDK 可信 metadata 绑定原始工具 identity，分发 subagent 原生控制；主窗口与项目协调者另挂一级 start_thread 工具；主窗口的 command 只开放 computer / automation / follow_up / thread（已绑定 Goal 的续跑轮次除外）；Room 分离业务根轮次与成员物理 AgentRoundID；Automation 输入和 plan 栅栏在确认前校验，写入前再次复核；注入与业务回执分离的哈希调用诊断。
//   - configuration.go：nexuscfg loopback 配置 broker；round-scoped Agent 可 review 配置 receipt，但不能提交人工 reconcile。
//   - *_authorization.go / mcp_authority.go：真人授权与可信 runtime 身份边界。
//   - human_tool_approval.go：高风险工具人工批准路由。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 ../doc.go（L2）
package runtime
