/**
 * Room Round Card
 *
 * ## 职责
 *
 * - 停止消息的“继续此任务”复用 shared/execution 的会话级动作；传递真实 `agent_round_id`，不能用合成的展示 round ID 匹配责任。
 *
 * - `RoomAgentStopButton` 统一本地与在线执行的停止按钮及 stopping 反馈；调用方只能传精确执行命令，按钮不拥有任务状态或权限判断。
 *
 * - `group-round-card-model.ts` 聚合一轮内的用户消息、Agent 执行身份、人工介入请求和权威展示顺序。
 * - 模型只输出 `entries` 与 root 用户消息，不接受姓名/头像目录或翻译函数；没有旧版 completed/pending 数组及第二次兼容归组。`group-agent-reply.tsx` 必须接收当前完整身份目录，在显示边界用共享名称所有者处理缺失成员，不能把 UI 姓名混入结构归组或稳定 key。
 * - `group-round-card-group.tsx` 按统一 entries 顺序编排用户消息与 Agent slot，不按运行状态重排。
 * - `group-agent-reply.tsx` 只把 canonical public entry 装配进 `group-agent-execution-shell.tsx`；成功且明确无公开回复的 entry 已由 `group-agent-timeline-model.ts` 在节点投影时移除，视图不得再次返回空壳。可见输出判定必须与 ContentRenderer 一致，单独的 `tool_result`、`task_progress`、document/resource 等内部块和被主 Feed 隐藏的任务工具不能建立公开卡片。执行外壳从 pending、streaming、stopping 到 terminal 始终复用同一个 `MessageItem` Assistant 外壳；首次 handoff 直接进入真实几何流，不附加位移动画。`group-agent-execution-model.ts` 从 pending 起复用“正在思考”，正文流式时复用“正在回复”，工具收口后回到 Agent“正在思考”而不是回放工具前的旧状态，其余按已有 slot/message/permission 证据翻译共享 activity 语义，并为没有任何 Assistant 消息的失败/停止终态补齐窄投影，不复制运行状态机、正文或 result 规则。
 * - 进行中的 Agent 卡片复用 assistant 消息通道的宽度与响应式基线，禁止在 feed 通道内再次居中或叠加横向缩进。
 * - `thread-action-button.tsx` 是主 Feed 中 Thread 开关的唯一语义适配；可见文案固定为 `Thread`，使用共享 xs Button（28px/metadata）并通过 aria-expanded 表达展开，完整可访问名称含当前 Agent 展示名与打开/关闭动作；右栏保留显式关闭入口。
 * - 相邻 Agent 依靠身份头、留白与头像同轴的短提示建立边界，不使用贯穿正文列的横线；Markdown `hr` 只表达模型正文语义。
 *
 * ## 边界
 *
 * - 视图身份映射由群聊面板完整提供，不接受缺失目录后再补空对象；时间线结构模型不依赖该目录。
 * - 活动状态与最终正文沿用共享 `MessageItem` 投影；Room 只从同一 execution entry 投影“思考/执行/回复/等待”语义，并补充执行身份、Thread/停止动作和无消息终态。
 * - 公区保留进行中 slot 的身份、加载标识和 Thread 入口；流式正文直接在同一 Assistant 内容列增长，不得先压成单行摘要再整体切换终态组件。
 * - 公区正文的单次 turn 即使已经完成，只要同一 `agent_round_id` 的 lifecycle 仍 active，就必须在原卡片正文后继续显示共享活动提示；只有 lifecycle terminal 或 `result_summary` 才移除。
 * - 卡片与 Thread 选择态以 `agent_round_id` 隔离；同 Agent 的历史执行与当前执行不得共用 React key 或展开态。
 * - 单目标 guide 优先按持久化的消费方 `agent_round_id` 归卡；只有旧历史缺少该身份时才按时间兼容。
 * - Agent 卡片只按稳定 `display_order` / slot 顺序排列；pending、streaming、terminal 状态变化以及 guide 到达都不得移动已展示卡片。
 * - 公区不显示 thinking、工具详情、MCP/CLI 调用或可展开过程栏；存在未收口工具时，原有活动位置复用 Thread 工具组头部的图标栈与当前工具标题，不读取 Provider ToolUseSummary，工具收口后回退“正在思考/正在回复”。工具、思考和回复必须共用等高、同内边距且首个图标与 Agent 头像左边缘同轴的稳定活动槽，只替换内部图标与文字，不得把状态切换产生的高度差交给 Feed 防抖或 FOLLOW 补偿。公开最终回复与 Composer-owned 人工介入保持独立，具体过程进入 Thread 后再按现有折叠逻辑查看，同一执行外壳内的内容增长不得依赖滚动层补救组件整体替换。
 * - 公区终态过滤 thinking；成功完成且明确无公开回复的槽位不进入主 Feed，内部过程仍保留在会话数据中，不得用空卡片暴露编排噪音。
 * - 公区是 Agent 最终答复的唯一展示面；Thread 检查器只保留思考、工具和系统过程，不重复用户输入、身份元数据或最终答复。
 * - 每个 pending interaction 只由 Composer 提供操作面；Agent 槽位与终态正文不得重复渲染结构化问题或批准按钮。
 * - 带 root round 与 `agent_round_id` 的权限若对应 execution 已由 lifecycle 收口，必须在卡片与 root fallback 两层同时过滤，不能以通用交互卡重新出现。
 * - 所有会让 runtime 等待用户响应的请求都由 Composer 输入框上方的确认卡成为唯一操作面（输入框保留）；Room 主卡片与 Thread 只保留请求身份、等待状态和执行结果等只读证据，不得重复批准、回答或计划确认按钮。
 * - 每个活动卡片只在 Agent 标题行右侧保留一组单层 Thread/停止工具栏，不把运行操作散落到状态行或正文；Thread 固定为最右侧入口，停止只在运行时出现在其左侧并绑定 entry 自身的精确 `agent_round_id`，`stopping` 时原位禁用，terminal/ACK 到达后不得被迟到的 streaming 事件复活。
 * - 执行头控制条保留 Thread 最右、停止在左的单层顺序，两动作共用 xs Button；外壳最小 32px 高、2px 内边距，不固定高度裁切。stopping 同时 disabled/aria-busy，仅禁用精确停止命令，Thread 继续可用；终态短反馈使用 metadata/muted，停止图标只装饰，不新增运行状态机或人工交互面。
 *
 * L2 | 父级: features/conversation/room/group/thread/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/room/group/thread/index.ts（L2）
 */
export {};
