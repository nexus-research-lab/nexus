// Package runtime 驱动 bridge runtime 的 round 执行与会话生命周期。
//
// L2 | 父级: internal（L1 见 AGENTS.md）
//
// 成员清单：
//   - resources.go：共享会话额度、factory 前预留、同 key 与全局资源共用的等待预算、内存准入（复用已连接的常驻 runtime 不被内存压力阻塞）与按物理任务登记的续跑额度；压力回收复用 idle.go，只选择无启动、round 收尾、后台写入和活动子任务的 LRU 会话。
//   - result_hook.go：能力协商后启用的 Stop 结果路由；warm client 只交给唯一活动 round，子任务和歧义回调不写回。
//   - sandbox_diagnostic.go：启动与诊断共用的已知 nxs-mxc/mxc-sdk 沙箱错误提示与关闭沙箱的出路说明。
//   - autodream.go：一次性 AutoDream control 经共享启动事务、后台取消及终态退休；不拥有记忆领域规则。
//   - client.go：Client 接口、Factory 与 agentClient（宿主管理 Agent runtime 的能力边界），
//     并统一收口并发连接失败、永久撤销失去 Manager 所有权的 client、取消换代中的
//     connect/config RPC、识别关闭态控制错误及隔离未收口的 SDK 会话；清理失败不被
//     普通断管分类吞掉，也不释放重连或旧配置启动重试的栅栏；读流提前关闭时先关闭精确子进程再等待退出，避免超大消息阻塞管道收尾。
//   - client_message_test.go：脚本化进程覆盖完整 CUA 图片消息预算及超限后的有界断流收尾，不使用 Provider 或用户内容。
//   - session.go / round.go / idle*.go / owner.go / interrupt.go / streaming_input.go / task.go /
//     goal_accounting.go：Manager 管理 session_key → SDK client、owner（经 WithRuntimeOwner/WithRuntimeProvider 上下文在进程内传递，不再向子进程写入 NEXUS_RUNTIME_USER_ID/NEXUS_RUNTIME_PROVIDER，并在 client.go 透传前防御性剥离）、运行中 round、
//     key 级启动与关闭栅栏、client 换代、lease 条件关闭、round keyed state、
//     兼容性在 GetOrCreate 前已失败时对既有 warm client 的 owner-fenced 退休、
//     idle 消息消费者租约，以及不占用全局锁的 owner epoch/reap flight；Goal accounting、
//     scope-aware Goal create guard、ClearGoalAccountingRounds 部分 activation 回滚与
//     objective revision adoption 均随 round state 统一清理；interrupt.go 额外区分唯一运行
//     round 的 provider interrupt 与 exact local context cancellation，并在 provider interrupt
//     窗口阻止 successor admission，共享 session 不回退为可能误伤 successor 的 interrupt；
//     Goal pause 使用 exact Goal/revision→round accounting identity 逐轮取消，不误伤同 session 其他工作。
//   - tool_guard.go：按会话语境追加的 PreToolUse 收窄回调与拒绝结果（放行返回空响应）。
//   - guidance.go / contextual_input.go / command_context.go / responsibility_authority.go / work_binding_state.go / goal_authority.go / goal_continuation_authority.go / subagent_hook.go：轮内引导、按 priority/name/content/metadata 确定性排序并绑定 user、由 nxs 保留在 live model history 而不落 transcript 的隐藏上下文与输入选项、runtime lease 与 Connector 选择、Room 根轮次与成员 AgentRoundID 分离、Goal/Execution/Work/Review 共用且由宿主 mutation receipt 原子推进的动态 responsibility snapshot（WorkBinding exact fail-close）、DM Goal continuation 的 host-only exact owner/Agent/session/Goal/revision/Execution/round binding、provider init/fork 后动态更新且 command 调用时读取的 SDK Session identity、Goal steering 与 mutation fence 分离，以及按 parent round/tool_use_id 冻结 lifecycle callback 的 Agent tool 强准入、迟到事件、固定 grace deadline 持久化、无上限退避 fallback 与重启时 process-cutoff orphan 对账。
//   - subagent_control.go：绑定 exact parent round 的 bridge 子智能体 capability 回连。
//   - diagnostics_env.go / cache_surface.go：同时覆盖结构化 RuntimeConfig 与兼容 Env 的诊断开关、stderr 归一化，以及不持久化
//     prompt/tool schema 明文、也不冒充 provider cache key 的宿主 tool surface 脱敏归因；
//     同一指纹也为不支持会话内动态工具更新的 runtime 提供保守 resume/reset 栅栏。
//   - goal_usage.go / task.go / context_usage.go：Goal actual/budget token
//     口径换算（含矛盾 provider 零 total 的 breakdown 回退）、跨 round 的 nxs child task 累计量去重，以及 runtime 权威上下文快照
//     的归一化与按 Session/Agent 热缓存；跨进程恢复由 Session 服务负责。
//   - lifecycle.go：session 关闭栅栏、保留失败结果与跨 core/exec 共用的 round 中断宽限。
//   - shutdown.go：宿主退出时永久关闭 Manager 准入，标记 host_shutdown 后取消 round/后台任务，先等待在途启动和回执写入，再以独立于 idle abort 的关闭预算并行回收全部 Session；重复调用等待同一结果，调用者超时不关闭仍有写入的数据库。
//   - process_policy.go：进程策略指纹，显式纳入不进入普通 settings JSON 的文件/搜索/本地媒体/远程图片网络/Skill/设置写入能力与资源要求，Windows/Unix owner 目录键，以及仅在启动或 initialize 生效的 EnvInheritance、UnsetEnv 与非敏感 RuntimeConfig。
//   - sandbox_policy.go：桌面托管沙箱跨 Full Access 边界时要求退休旧进程，不通过权限热更新伪装生效。
//   - sandbox_admission.go：以单一需求表核对受限桌面 nxs 合同并在 Connect 后确认 Bridge 能力；macOS 完全访问保留严格 MCP 配置和生命周期标记但不要求沙箱能力；不持久化，也不替代 OS 隔离证据。
//
// 子包：exec/（轮次执行内核，ExecuteRound 主链）、trace/（SDK 消息调试字段与摘要）。
// 系统消息到产品事件的投影统一由 internal/message 负责，runtime 不保留第二套展示语义。
//
// [PROTOCOL]: 变更时更新此头部，然后检查父级入口 AGENTS.md（L1）
// 桌面策略另要求 RequireContextFiles，并将其纳入进程身份；指令能力不代表全局配置和后台 IO。
// 桌面策略另要求 RequireNotebookFiles；Notebook 能力不代表 Notebook 执行或远程网络已受限。
// 桌面策略独立要求 RequireProjectFiles，项目发现读取失败不能被旧 nxs 能力掩盖。
// 托管策略完整性通过 RequireManagedPolicy 独立要求；它同样进入进程指纹。
// 普通配置读取和完整快照通过 RequireSettingsFiles 独立要求并参与进程替换。
// 受控配置写入通过 RequireSettingsWrites 独立要求；成功更新后旧 runtime 不再发起 provider 请求。
// clientopts 在最终环境中固定 nxs Provider/后台唤醒的宿主所有权，任务覆盖不能撤销。
// Provider 所有权、凭据清理和后台唤醒标记参与进程指纹；变化先替换进程，不伪装成环境热更新。
// macOS nxs 的 MCP 专用网络要求与显式配置参与进程指纹和有效策略回执；不授予命令网络。
// MCP helper 要求进入进程策略和有效回执，不能用远端网络能力代替命令执行合同。
// macOS stdio MCP 通过 RequireMCPStdio 独立要求受限进程，纳入替换指纹与有效策略回执。
package runtime
