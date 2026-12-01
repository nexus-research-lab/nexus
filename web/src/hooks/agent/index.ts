/**
 * hooks/agent/
 *
 * ## 职责边界
 *
 * - `use-agent-conversation.ts`: 公共装配入口，只组合消息、动作、会话、运行态与传输控制器；命名工作图目录失效通过 `lib/conversation/workgraph-workflow-events.ts` 读取中立事件名，仍只为当前 exact Session 重新绑定目录，不导入 Feature 或发起保存。
 * - `agent-conversation-model.ts`: 使用默认身份哨兵归一化 options，并将内部控制器投影为公开 Hook 返回协议
 * - `use-workspace-markdown.ts`: 由真实正文消费侧订阅 owner-scoped Workspace 文件快照，并把同一 Agent 绑定到路径解析、图片预览和文件打开闭包；显式 Agent 优先，只有 `undefined` 的既有消息调用才回退当前选择，显式 null/空 scope 不推断归属。其他 Agent 文件刷新不重建当前解析器，owner reset 后不保留旧索引。
 * - `use-workspace-file-external-action.ts`: 文件预览、正文产物与运行历史文件按钮共用的下载/桌面定位生命周期。只接受显式 Agent 和原路径，不回退当前选择；缺失身份/路径时禁用，事件入口再次验证。反馈同时绑定 owner 代次、调用方来源、Agent/路径/文件名与最近操作，文案在 render 翻译；切换/卸载丢弃迟到反馈，不取消或重放已发出的文件动作。文件树业务命令继续由目录控制器管理，不把其事务放入按钮 Hook。
 * - `message/`: Assistant 内容身份、消息集合和流式事件各自维护纯数据模型
 * - `actions/`: 用户命令、协议请求构造和发送 ACK 生命周期
 * - `session/`: 会话键迁移、历史窗口，以及 `controller/` 下的身份、后台消息和易失快照装配
 * - `runtime/`: 后端运行态、轮次、权限、Room slot 与精确 Agent stopping/terminal 竞态的唯一前端投影
 * - `reliability/`: DM/Room 共用的会话可靠性状态机；独立管理传输恢复、provider retry 与结构化故障，只允许精确请求/轮次/Agent 轮次或 durable reconcile 证据撤销对应故障
 * - `transport/`: WebSocket 连接、信封校验、稳定分发，以及 `handlers/` 下按协议事件族拆分的路由处理器；`execution_invalidated` 只在 envelope session 匹配当前会话后触发 WorkGraph 重新读取；ACK/明确拒绝先按本地 `client_request_id` 所有权收口原请求，再按 envelope session 决定是否投影当前 Feed/reliability
 * - `command_catalog` 是后端从当前 Nexus 版本内置的 nxs、Claude 清单、Nexus host/固定产品命令与 owner 命名工作图合成的权威快照；`bind_session` 只按当前 Agent runtime 选择清单，不启动 session 或 runtime。Composer 只消费事件，不查询目录、不启动 runtime；命名工作图目录显式刷新/删除后只通过一次相同 Session rebind 请求新快照。文本 `/goal` 与 UI `set_goal` 在后端合流为同一 host command；前端只为两者投影同一种 optimistic 控制记录，不把它们当普通模型输入。固定 `/workgraph` 与动态命名 Slash 仍作为普通 Slash 文本提交，Composer 不解释 runtime 内部元数据。
 *
 * 跨层依赖只能指向稳定的数据函数或小接口；消费者直接导入公共装配入口，不增加单纯转发的目录出口。
 * 公开类型由 `types/agent/agent-conversation.ts` 持有，装配入口不得重复转发类型。
 * 消息集合去重、ACK 失败和事件路由生命周期必须留在所属子域，不得回流公共装配入口。
 *
 * L2 | 父级: hooks/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 hooks/index.ts（L2）
 */
export {};
