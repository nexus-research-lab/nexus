/**
 * 子智能体任务域
 *
 * 本目录负责 DM 与 Room 共用的子智能体任务列表、线程资源和任务动作。
 *
 * ## 职责边界
 *
 * - `subagent-task-model.ts` 只做服务端任务数据的归一化与纯派生；实例标题优先使用模型拉起任务时给出的名称/短描述，`agent_type` 仅作缺省回退；消息任务入口只能通过精确 `tool_use_id`（旧记录允许同值 `task_id`）解析详情，不按标题或时间猜测。列表、线程和消息入口头像统一复用 Humation 生成器，以 `tool_use_id` 为稳定种子，旧记录回退 `task_id`。
 * - 列表和详情标题共用 `subagentTaskTitle(task, t)`；名称、短描述与类型都缺失时交给 `lib/agent-display-name.ts` 使用当前语言通称，不另保留硬编码英文兜底。
 * - `subagent-task-list-model.ts` 按可选 `host_agent_id` 过滤当前 Session 的全部任务（省略/null 为未筛选，显式空串为尚无可用调用者，不能放大成全部任务），再按 active/history/unknown 单次分组并排序，同时投影加载与 runtime 支持状态；失败不抹掉仍可读取的快照，也不同时声称没有任务。
 * - `subagent-task-list.tsx` 只装配运行、历史和未知状态分组与选择命令；任务整行必须复用 `UiListRow` 的 `dense` 密度，标题、时间、摘要和说明必须选择 App Typography 角色。Humation 头像通过 `UiSeededAvatar variant="humation" state="running"` 表达执行态，业务层不得复制行 hover/focus、字号/行高或品牌色 ring。
 * - `use-scoped-resource.ts` 统一来源/任务作用域、请求代次和原子快照提交，不解释业务状态；快照提交复用 `shared/lib/react/use-scoped-snapshot.ts`，本文件只追加请求代次。
 * - `use-subagent-task-realtime-refresh.ts` 独占 `subagent_task_changed` 的作用域过滤；短合并、单飞、后台延迟刷新与断线重连补拉复用 `useAppEventRefresh`（只监听，不额外订阅应用事件）；不得启动 HTTP 定时轮询。
 * - `use-subagent-tasks.ts` 只管理来源级列表加载，来源缺省时不读取也不订阅；实时事件必须按精确 Session/Room/Conversation 与可选 host Agent 失效当前列表。`use-has-subagent-tasks.ts` 只把同一目录投影为 Header 入口可见性：首次读取中与空目录为 false，读取失败且无快照为 null。
 * - `thread/` 按纯投影、transcript 资源、mutation controller 和视图拆分单任务线程；服务端返回的独立 Agent transcript 必须复用普通对话消息投影，隐藏父 Agent 下发的 user 任务提示，只保留子 Agent 的思考、回复、工具调用与结果。控制项严格由 task capability 决定：运行中可停止，nxs 可补充指令或沿同一 task 恢复；unsupported 必须解释，不能渲染无效动作。
 * - `subagent-task-surface.tsx` 只负责任务列表与线程之间的页面选择，并接收上游提供的调用者过滤条件、精确 ToolUse 导航请求和头部插槽；移动任务目录使用 `WorkspaceSurfaceView` 的共享 `mobile` Header 与返回语义，不能复用桌面 Page Header 或写死高度。同一请求由 key 与精确 ToolUse 身份识别；只自动进入一次，手动选任务或返回均消耗等待中的旧请求。调用者切换同步清空任务选择，外层 source key 负责卸载旧资源；用户返列表时只补拉一次，不得再次强制打开。来源请求归属由 Room 入口绑定，不得反向依赖 Room 成员组件。
 *
 * ## 不变量
 *
 * - 所有异步资源统一通过作用域资源原语提交，旧作用域不得写回新页面。
 * - capabilities 归一化由统一字段表驱动；缺省/空字段保留既有父级能力继承，出现非布尔值则关闭该项。新增能力时不得在返回对象中复制逐字段回退。
 * - 切换来源必须重建选择状态，不保留上一个来源的任务详情。
 * - 列表读取失败使用 `UiInlineNotice` 保留标题、影响和唯一刷新动作；视图不得复制错误卡片、字号或文字按钮样式，也不在已有动作旁重复同义恢复说明。
 *
 * - 状态别名只接受自有映射项；未知值单独展示为当前语言的未知状态，不猜测运行或终态，不回显 wire 值。相同时间的未知观察不能覆盖已知状态，已知终态继续优先于同时间运行态；明确更晚的观察优先。
 * - 时间只接受有限、正值且在日期范围内的观察，updated_at 无效时回退有效 started_at，否则不展示。相对文字唯一调用 `lib/format/relative-time.ts` 的 compact 模式，并用具备 dateTime/完整日期提示的 time 元素承载；目录使用 `shared/lib/react/use-minute-clock.ts` 在可见时按分钟刷新显示，不触发读取或改变任务分组。
 *
 * - 从目录进入详情后聚焦返回动作，返回目录后优先聚焦原任务行，任务已不存在时退到可用动作或具名 Surface。焦点交接只由实际目录/详情切换触发，任务状态刷新不重置焦点；不改动 Feed 的滚动策略。
 * - 定向任务尚不在已成功读取的目录中时，用公共 InlineNotice 说明并提供唯一刷新动作；读取失败优先显示读取问题，二者不叠加，刷新中维持 busy/禁用。显式 observe 不可用时目录和详情统一收起任务，不能让旧选中项绕过目录投影。
 *
 * L2 | 父级: features/conversation/shared/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/index.ts（L2）
 */
export {};
