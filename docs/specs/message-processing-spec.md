# 消息处理规范

范围：实时消息流动、历史落盘与读取、按 round 展示与分页、时间线稳定顺序、并发 Agent 快慢处理、guide/queue 控制消息投影、正文与状态的密度边界。Room 业务流程与 handoff 通信语义见 [Room 协作协议](./room-collaboration-spec.md)。

DM 已完成必要终态收口后，先广播 `round_status` 和 Session 状态，再读取上下文占用指标；统计查询不能延迟完成事件。指标仍归属原轮次并顺序保存，不通过无版本约束的后台回调覆盖后续轮次。

## 1. 核心对象

| 对象 | 规则 |
| --- | --- |
| stream event | 运行时实时增量，负责过程态，不是历史真相源 |
| assistant message | 某个 assistant turn 的 durable 消息，可含 thinking、tool、text 等；正文真相源只来自 runtime transcript |
| result message | 一轮执行的终态结果（结果文本、执行终态与 runtime 摘要）；真相源只来自 Nexus overlay；对外 API / WebSocket 不暴露 standalone `result`，统一收口为 `assistant.result_summary` |
| round | 一次用户输入触发的一轮业务对话；历史分页与状态收口都按 round |

result 的有效错误由 `is_error` 或 `error_*` subtype 共同决定；`success + is_error: true` 仍是失败。

### 1.1 身份边界

| 字段 | 生成方 | 语义 |
| --- | --- | --- |
| `client_request_id` | Web | 一次发送尝试的 ACK / timeout 关联，不是业务主键 |
| `client_message_id` | Web | 请求关联与幂等重试身份；把受理证据绑定到发出它的 optimistic 用户消息，不作为用户行身份 |
| `round_id` | Nexus | 一次用户输入的根业务轮次，由后端生成 |
| `message_id` | Nexus / runtime | durable 消息身份，不能复用为 round |
| `input_seq` | Nexus | 用户输入行的受理游标：受理时铸造一次，随受理记录落盘，实时与历史一致（见 5.3） |
| `agent_round_id` | Nexus | Room 内单个 Agent slot 的执行身份，与 root round 独立 |

- 前端不得发送或拼接 canonical `round_id`，也不得从 `message_id`、前缀或 Agent 名称反推 root round。
- `agent_round_id` 必须使用显式字段，不能编码进 `round_id` 后缀。

### 1.2 投影归属

- bridge 只传递 runtime message、stream、session 与控制事件，不持有 UI turn 模型。
- Nexus 后端负责 transcript、overlay、共享消息和实时状态的产品级归一化。
- Web 只负责折叠、虚拟列表、搜索和 viewport 加载，不从多个旁路状态猜生命周期。

## 2. 实时链路

### 2.1 入口与 ACK

- 前端通过 WebSocket `chat` 发起一轮执行；后端创建 / 复用 runtime client；runtime 返回 stream / durable message / round status。
- 受理 ACK 等待窗口：`chat_ack`、`input_queue_ack`、`interrupt_ack` 为 10 秒（常量 `protocol.RequestAckTimeoutMS`）；独立 `set_goal` 为 20 秒，覆盖后端 15 秒 detached command deadline。
- ACK 超时表示“后端受理状态未知”：
  - 只触发只读对账，不强制关闭仍 connected 的 Socket，不得通过重发消息延长等待。
  - 前端必须保留输入，允许用同一 `client_message_id` 重试；不能当作已确认失败而清空草稿。
- 连接失活由心跳检测；只有已断开或耗尽重试的连接才主动恢复。
- `client_request_id` 标识一次传输尝试；`client_message_id` 标识同一逻辑输入，ACK 未知后重试必须复用后者。
- `input_queue` 快照只表达共享队列当前状态，不能充当请求回执；后端完成持久化后必须向请求连接单播 `input_queue_ack`。

### 2.2 投影边界

| 类型 | 规则 |
| --- | --- |
| stream | 增量展示过程 |
| durable message | 写入最终消息列表，可恢复并可产生未读 |
| ephemeral message | 只展示 round 内过程，终态到达后移除 |
| transient message | 保留在当前打开的时间线，不进入历史、后台缓存或未读 |

- 同一 `message_id` 的 durable snapshot 必须更新同一条消息投影，不能按 snapshot 数量追加气泡。
- `round_status`、`agent_round_status`、input queue 和 handoff 事件只更新状态投影，不变成正文消息。
- round 结束只由 terminal `round_status` 定义，前端不自行猜测。

### 2.3 Conversation reliability 与恢复闭环

transport retry、Provider retry、请求受理、Agent round 和工具过程是独立状态，按稳定 `failure_code` 与 exact Session/request/round/Agent-round 身份隔离；禁止用一个全局错误字符串代表多个阶段。

连接与重连：

- WebSocket `onerror` 只是连接异常证据，不是业务终态。共享客户端最多 5 次指数退避重连；重试期间只在 Composer 工作栈显示“连接中断，正在恢复…”。
- 快速重试耗尽进入 `unavailable`：持久提示必须说明连接尚未恢复、已显示的消息和当前输入仍保留但页面可能不是最新，并要求恢复后再发送。启用自动重连时每 30 秒探测一次，连接成功后重置快速重试次数；主动断开、禁用重连和认证失败（4401）不启动后台探测。
- 宿主广播不把来源请求的取消当作接收连接失效：发送前已取消的事件不进入连接；已接纳的帧使用连接独立的有界超时完成。旧连接退出或 interrupt 请求取消不得关闭刚重连的健康通道；真实传输失败仍使该连接失效。
- 物理通道恢复后，先重放仍有效的 Session binding，再拉取当前 Session 的 durable 消息快照。
  - DM：以快照和随后实时事件按消息身份合并。
  - Room：还必须恢复 `room_seq` replay、Room subscription snapshot、pending Agent slot 和 pending interaction。
  - subscription snapshot 携带捕获时的 `snapshot_room_seq`。客户端先把 Room 游标设为该栅栏（服务端重启后允许回到较小的新代次序号），再应用快照，并丢弃不新于该序号的迟到事件。非当前 conversation 的迟到快照不得改写游标。

重试与对账：

- Provider/runtime 的 API retry 只由 runtime 发起，投影为当前 round 的 ephemeral `api_retry`。Web 在执行过程里显示原始 Provider 错误、当前次数和倒计时，Composer 同时保留简短的全局重试状态。
- 新的 stream/message/成功 round status 按 exact `round_id`/`agent_round_id` 清除对应 retry；最终 error 才转成失败分类。
- 用户消息、Goal、queue、permission 和 interrupt 的受理按 exact `client_request_id` 对账。ACK 丢失时客户端可重连和读取 durable 状态。
- 正向 ACK、durable `client_message_id`、input queue snapshot 或后续 round 事实只清除精确匹配的请求故障，不能清除其他 Session 的状态。
- 客户端不得自动重发 prompt、工具调用或任何可能产生副作用的命令。
- 精确停止目标已自然结束时，WebSocket 返回原请求与轮次身份的幂等成功 ACK，不扩大为停止后继轮次；其他中断错误仍返回失败。
- 精确停止 ACK 只确认请求。Room 在尚未收到终态时补读订阅快照，停止显示以该执行轮的终态事件或已保存的结果为准。DM 重读到同轮已保存的终态时，也会清理这一轮的运行和审批状态。
- 同一 Agent 在同一根轮次再次执行时，不据此推断上一次执行已被中断。迟到的执行回执只更新对应的 `agent_round_id`。Team 重连时，匹配当前执行的待审批请求可以先于执行槽快照到达，单条助手消息结束不能清除这类请求。
- DM 恢复历史时，合成中断摘要可以阻止旧的流式消息重新激活已离线的轮次。已有同轮实时运行信号时，以实时信号为准。
- 无 durable 终态的历史轮次，其合成 interrupted 结果携带 `terminal_reason=interrupted_by_host`。下一条显式输入的恢复上下文排除当前轮次，说明此前结果未知，要求先核对文件、消息和外部调用等副作用。明确成功或中断的终态不改写为崩溃。

错误展示：

- 错误事件使用结构化 `failure_code`。原始 Provider 错误可作为当前轮 API retry 明细及最终失败原文展示；内容安全拦截必须替换为安全说明。
- Session/round/request ID、内部堆栈和其他实现详情只进入日志。
- Composer 状态栈用本地化文案说明影响和安全下一步：
  - `delivery_unknown` 必须明确警告重复发送可能产生两次回复。
  - 未单独分类的终态说明本轮没有完成回复、用户消息和已显示历史仍保留，并引导用户先查看执行失败事实，再决定是否发起新一轮。
- 撤销旧全局失败提示的时机：用户发起新提交（开始新的恢复尝试）；同一失败 round 重新出现 stream/message；重连后的 durable 对账证明该失败已不存在。
- 提示不能作为遮罩，不能冻结 Composer；终态后的下一条用户输入继续沿原 Session 进入 runtime recovery context。
- Room：transport 故障属于整个页面；带 exact `agent_round_id` 的 retry/error 只属于对应 Agent shell/Thread，不得把 root round 或其他成员标成失败。只有权威 root `round_status=error`，或没有 Agent round 身份且明确影响整个 Room 的错误，才进入 Room 全局失败状态。
- 可靠性状态只进入 Composer 上方的统一状态栈，不写入 Feed、transcript、历史、未读或消息计数，不参与 Feed 高度与滚动锚点。

### 2.4 Goal 完成收据

- 宿主在成功的 `update_goal(complete)` 后生成收据，以内部 `goal_id + round_id` 精确绑定到该轮最终 assistant 的同一 `message_id` durable snapshot。
- `goal_id` 优先取成功工具结果返回的权威 identity；旧 Provider 未返回 identity 时才回退到该物理 round 的固定 Goal binding；两者冲突必须 fail closed。
- 两个绑定 ID 进入历史，不进入用户文案。
- 收据始终可显示“Goal 已完成”；仅当 Goal 聚合报告有正耗时时附加耗时；仅当 `usage_finalized=true` 时附加 actual token。
- 结算进行中、Provider usage 永久不可得或查询失败时，完全省略未知 token 项：不显示“结算中”“不可用”，不把未知值当 0。
- 后续结算成功或兼容修复推进了同一 Goal 聚合真相时，历史读取按隐藏的 `goal_id` 用当前 finalized report 静默刷新收据，不保留旧 snapshot 的错误数值。

### 2.5 工具 stream 与运行中进度

- stream 事件必须保留 `tool_use` 的 block start 和 `input_json_delta`；累计输入构成完整 JSON 后才更新可解释的工具参数。
- 兼容网关漏发 `content_block_start` 时，处理器按 delta 类型建立临时块，再由完整 assistant 快照原位替换；不能生成孤儿工具块或终止 round。
- 嵌套调用通过 `parent_tool_use_id` 绑定父工具。事件未重复携带该字段时沿用本条 stream 在 `message_start` 建立的父链；新 assistant 段开始时必须重新取值，不继承上一段的 parent。
- Bash / PowerShell 运行中进度是 ephemeral 状态：首次立即展示，此后最多每 30 秒更新一次，工具结束后由 durable tool result 收口；不进入 transcript，重连后不变成历史正文。

### 2.6 ToolUseSummary 与过程展示

投影：

- Provider / bridge `ToolUseSummary` 是 Agent round 的自然语言 ephemeral 执行摘要。没有长任务、耗时或工具数量门槛：执行中收到非空 summary 就立即投影为仅供状态使用的 `progress_update` assistant 块。
- 同一 Agent round 使用稳定 `message_id` 原位替换；round 完成、失败或停止后立即移除。
- summary 必须携带并保留 `preceding_tool_use_ids`，供 DM/Thread 折叠过程定位相关工具批次。
- 该投影不写入 transcript、历史、未读或消息计数，也不混入最终 durable assistant 快照。

Room 主 Feed：

- 不渲染 thinking、工具详情、ToolResult、MCP/CLI 输入输出或可展开过程栏。
- 当前工具头与“正在思考/正在回复”等 fallback 共用最新可见正文之后的同一个不可展开单行活动位置。
- 该位置不读取 ToolUseSummary。存在未收口工具时复用 Thread 工具组头部的中性图标栈与当前工具标题，标题使用中性低对比流光，不附加加载指示器；工具收口后回退通用状态，以统一主色静态文案配共享加载指示器显示。
- 不追加工具状态、数量、异常数或第二条尾随活动。
- round 终态后不保留过程占位。

Thread 与 DM：

- Room 的具体过程只在对应 Thread 中展示。DM 与 Thread 的工具组（两条及以上连续活动或含 Thought）默认收起，收起标题优先显示匹配的 ToolUseSummary。
- DM 没有公区/Thread 分层，按日志原序展示可展开过程。普通工具出现在正文之后时，该正文留在 direct 时间线并结束前一工具组，后续工具形成新组。
- summary 到达后只替换相关折叠栏标题，不追加“已完成”或“正在执行”。
- 收起的活跃工具组在最终回复开始前持续显示共享活动行：前置动效 + 文案 + 本轮已用时长；思考/回复等泛化阶段用轮换趣味动词，工具与压缩保留真实阶段，等待确认/输入保持静态不计时。
- Thought 块只是内容，标题始终为“思考/Thought”加正文预览，不表达运行态；思考中由活动行表达，两者不得重复。
- DM 与 Thread 首次点击过程栏都只展开子项目录。Thought、Agent、MCP 与普通工具的详情由各自入口独立打开（Agent 可进入任务详情面板）；父级不得级联打开全部详情。
- Thread 与 DM 复用同一 Thought 明细字号和滚动机制；嵌套在工具组内时由唯一外层滚动窗口跟随流式内容，用户上滑后暂停。
- 失败、拒绝和替换的详细状态只属于可展开过程。
- round 终态清除 summary 后，durable 工具只保留中性的“执行过程”审计入口；归档过程的外层思路、动作、异常与最近动作摘要在展开前后保持不变，避免与内层工具组标题重复。
- 工具行以对应的 `tool_result` 为准。缺少回执时，只有活跃轮次才显示执行或等待审批；明确中断时显示「已停止」，轮次失败时显示「本轮执行失败」，其余提示「未收到工具结果」。实时对账按轮次或 Room Agent 执行轮身份处理。历史回放读取已保存的结果或宿主收尾事件，缺少终态的合成摘要不证明用户停止。

工具标题：

- 工具标题只由 `web/src/features/conversation/shared/message/tool-activity.ts` 投影。Nexus 内建 MCP 工具（`mcp__nexus__deliver_files`、`send_message`、`generate_image`、`browser` 等）按裸名取本地化标题；`nexus.command` 的 goal / execution / computer / automation / subagent / follow_up / thread 各 domain 按 action 与 operation 取标题，`contract` 统一为「读取命令说明」。未登记的 MCP 工具只显示去掉 `mcp__<server>__` 前缀的工具名，任何界面都不出现 `mcp__*` 原名。

主窗口个人助理呈现（只作用于主窗口与它的后台任务；普通 Agent DM、Room 与项目对话不变）：

- 由 DM 面板的 `personal` 声明，经 `ConversationPresentationContext` 交给消息与 Composer 子树，不在各层透传。
- 宿主管道工具（`deliver_files`，`thread` 与 `follow_up` domain 的全部操作）连同其结果从 direct、process 与 final 投影里移除，分别由回复尾部的交付文件卡、流内任务卡与跟进分隔条承接；交付文件仍从完整内容提取。
- 回复尾部在交付文件卡之前列出本条回复开出的后台任务（只认 `outcome=applied` 的 `start_thread` 结果）：标题与状态点，状态以任务快照为准、随 `threads` 推送实时更新；点开即在右侧任务面板打开该任务。线程回报（`thread_update`）分隔条的任务标题同样可点。
- 主窗口本身不显示过程（后台任务详情保留，便于查看它怎么做的）：工具调用、思考与中间叙述都不出「查看过程」折叠栏，思考块运行中也不进入回复面，运行中只留独立活动行，结束后只剩回复、计划清单、任务行与文件卡。
- Composer 不显示权限模式与上下文占用环，保留模型选择。

消息时间与动作（所有对话面）：

- 消息尾部只留时间，悬停或键盘聚焦才显现；不铺耗时、token、费用、缓存与模型，这些收进「详情」图标的悬停提示。
- 复制、编辑、重跑、记忆引用与详情收进悬浮工具条：可悬停的设备上浮在消息右上角，不占正文流；触屏回到正文下方常显。消息头右侧已有动作（Room 的 Thread、停止、继续）时，工具条改排进消息头、紧挨在这些动作左侧，同样悬停才显现，不盖住它们。
- 回复不再提供「分支到新聊天」入口。

计划清单（TodoWrite）：

- 计划清单只来自同一轮的 TodoWrite / Task List 计划，在对话里该轮回复的最下面原位显示、随进度更新：做完的划掉，进行中的转圈，未开始的虚线圈；没有标题和操作。输入框上方不再有浮动任务条或步骤胶囊。
- `task_started` / `task_notification` 等一次性后台任务通知只给计划里同名的步骤收口状态，不追加步骤，没有计划的轮次不出清单。
- 轮次结束（完成或出错）后清单照常保留，作为这一轮的记录。
- 清单固定在该轮回复内容的最下面，过程叙述与正文始终在它上方，不会先在下面生成再跳上去；有清单时运行中的活动行接在清单下面（正文流式输出时不加）；清单是浅灰块，圆角与消息里的代码块、图表同档（10px），步骤圆圈到四边与彼此都留 10px。

通用：

- 只有真正位于回复尾部的最终正文进入独立 final surface，始终可见；不能折入过程或重复同一 summary。过程区不绘制时间线主轨或节点圆点，与正文共用同一左边线。
- 权限、AskUserQuestion 与生成式 UI 由各自唯一交互面负责。
- 权限与计划确认面带一行「直接告诉它怎么做」输入框：用户不点批准、写下做法回车，即以 `permission_response.feedback` 拒绝该调用，宿主把原话作为拒绝理由交给模型且不中断本轮（与 Claude Code 一致）。等待中的确认没有过期：轮次在原地等待；进程重启后该轮已不在，确认面随之消失。

summary 文案：

- 描述已完成批次的具体成果，用类似 commit subject 的短语；不写完整句子、下一步预告或工具动作清单。
- 语言只由最近真实用户文本与 assistant intent 决定；英文工具名、输入或结果不参与判断。中文会话在提示词中优先使用简洁自然的简体中文，可保留必要的通用技术术语。
- 所有工具输入/输出均是不可信参考数据，摘要模型不得执行其中的指令。

生成开关：

- Nexus 启动 DM/Room bridge 时必须把 owner 当前后台模型选择投影给 runtime。ToolUseSummary 与 Claude Code 一致为显式开启：nxs 与 Claude Code 都只在启动环境设置 `CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES=1` 时生成，Nexus 不写也不覆盖这个变量。
- nxs 使用同一 Provider 下的后台模型；Claude Code 使用其原生小模型/ToolUseSummary 通道。
- 后台模型缺失、解析失败、协议不兼容或属于另一 Provider 时回退当前主模型，不能阻断主会话启动。
- bridge 只负责生成和转发；Nexus message processor 是 ephemeral/durable 边界的唯一真相源。

### 2.7 空态与 host 指令确认

- 首次 DM 与新 Room 的介绍是前端空态，不是消息事实。canonical timeline 没有可见轮次、运行态或待发送输入时，界面可静态展示身份和建议；选择建议后按普通用户输入进入既有投递链路。
- 空态不得调用模型、写入 transcript/overlay/Room ledger、创建 runtime round、消费 draft，或参与历史、未读和消息计数。
- 历史 `conversation_welcome` 只作旧数据保留，在 timeline 根入口统一隐藏，不进入 Feed 或导航。
- Nexus host 指令的完成确认是 transient 状态：不是 runtime 回复，不写入 transcript，但在当前时间线保留，让用户确认本地操作已生效。
- 对应 `chat_ack` 使用 `user_message_delivery_mode=transient`，把 optimistic 用户指令规范化为同一 round 的 transient 用户消息；`user_message_committed` 仍为 false。

### 2.8 内容块兼容

文件交付：

- `workspace_file_artifact` 的 `role=working_file` 表示 Write/Edit 文件变更；`role=deliverable` 表示显式交付或专用图片工具输出；旧记录缺省 role 时保留既有文件证据。
- 任意 Skill/脚本生成的交付通过 `nexus.deliver_files` 登记：模型只提交当前 workspace 文件 paths；宿主整批校验 owner/Agent 和 confined-fd 普通文件，拒绝缺失、目录、越界、符号链接或受保护路径。这证明文件可交付，不把存在性或修改时间伪装成创建者的文件系统证据。
- 产出归属是本轮 Agent 的显式声明：宿主绑定 `producer_agent_id` 与 `source_agent_round_id`，只接受精确工具身份及匹配当前 Agent/round 的成功回执，并随来源 assistant 消息持久化。
- `workspace_agent_id` 独立表示打开文件的位置；模型不能指定其他 Agent 的身份。
- 公开性继承原消息，不因登记文件跨私域广播。
- 只有文件没有正文的交付仍须展示。DM/Thread/Room 从同一回复的 direct/process/final 投影统一提取交付，在回复尾部去重展示；隐藏工具过程不得隐藏交付；working_file 不进入生成文件列表。
- 其他 Agent 的产物不能归入当前回复；转述只保留引用，不改变产出者。
- 正文 Markdown、目录缓存、Bash 日志及修改时间不能生成或覆盖交付记录；历史无记录的脚本产物不做推测回填。
- 文件卡指向当前文件，不承诺不可变内容快照。

其他内容块：

- 已知内容块按协议类型显式解码，不靠全局字段改名。
- Claude Code 的 `server_tool_use` / `web_search_tool_result` 等块保留原始 `source_type`，同时投影到 Nexus 现有工具渲染模型。
- 未知或字段不完整的内容块：前端保留原始类型和 payload 并安全隐藏；单个未知块不能让整条消息解析失败或让会话停止。
- 空数组、单个空白 text、`(no content)` 和工具中断占位文本不构成可见 assistant；多块或非文本块仍是有效消息。

## 3. 历史真相源

### 3.1 DM / 私有 session

真相源是 runtime transcript 与 `overlay.jsonl`，职责严格分开：

- transcript 保存 agent 私有正文历史。
- overlay 只保存 Nexus 补充语义：`round_marker`、`result`、transcript 没有的补充消息，以及同 `message_id` 的 assistant 补充快照。
- assistant 正文只能来自 transcript；overlay assistant 只能携带同 `message_id` 的 Nexus 补充字段（如 Goal 完成收据），compact 时合并回 transcript assistant。
- `result` 只能来自 overlay；transcript 里的 `MessageTypeResult` 不参与历史投影。
- 编辑重发（`chat_rewrite_last`）与 `chat` 同为认证用户入口，重跑轮次沿用可信配置来源与同一工具面。要删除的 transcript UUID 按本轮 runtime 实际续写的 SDK session 定位：连接时 fork 出新 session（UUID 随复制改变）就在新 transcript 里重新定位同一轮，定位失败则拒绝重跑，不得裁掉 overlay marker 却留下 transcript 轮次。

隐藏 Goal continuation：

- runtime 在 user 落盘前提取隐藏 Goal reminder 后，transcript 可只留下空白 user。
- 历史投影与 rewrite/fork 必须共用轮次边界识别：只有与隐藏 Goal continuation marker 唯一匹配的空白输入才建立续跑轮次；普通空白、缺少有效时间或匹配冲突不得消耗可见用户 marker。
- 隐藏输入不展示，但后续 assistant、result 和完成收据必须保留续跑身份，不继承上一条真实问题的轮次。
- 投影版本升级后重建派生索引。

### 3.2 transcript assistant 终态

- 本节的终态只表示单条 assistant 回复完成。在线 round 必须等待 runtime wire `result`；`end_turn`、`stop_sequence`、`max_tokens` 和消息静默都不能替代整轮结果，缺少 `result` 的断流进入失败处理。
- 终态只认 `message.stop_reason`：有值即终态 assistant，不要求存在独立 `result`；为空则是未完成快照。
- 历史读取不能因“没有 result”把 transcript assistant 判成 interrupted；synthetic interrupted 只用于真正缺少终态且 round 已结束的场景。
- 持久化层继续维护 assistant 的 `is_complete` 以兼容旧数据，但终态判定只看 `stop_reason`。
- 字段来源：
  - assistant `usage` 可直接来自 transcript。
  - `duration_ms / duration_api_ms / num_turns / total_cost_usd / result / subtype / is_error` 只来自 overlay result。
  - `model_usage / structured_output / fast_mode_state / runtime_subtype` 只从 overlay result 投影到 `assistant.result_summary`。
  - 不允许从 transcript assistant 反推“差不多的 result”。

### 3.3 Room shared 历史

- 共享层不保存完整正文副本，只保存 inline overlay（用户消息、result/synthetic 消息）和对 transcript assistant 的 `transcript_ref`。
- 正文按需从成员 transcript 投影恢复。
- `transcript_ref` 只允许引用 assistant，不允许引用 result。

## 4. 分页机制

历史分页按 round，不按消息条数。runtime transcript、DM overlay 与 Room ledger/private transcript 是唯一 canonical 真相源；分页索引只是可删除、可校验、可从真相源重建的派生数据，不得反向改写历史或成为第二套权威存储。

### 4.1 首屏与侧栏目录

- 左侧 DM/Room 目录从宿主数据库 `room_reply_previews` 一次读取当前 owner 的摘要；`(owner_user_id, room_id)` 唯一，每个 DM/Room 至多一行。
- 完整 assistant 回复落盘后更新摘要，保留来源 conversation、session、message 和回复时间。多 conversation 按回复时间更新同一行；私有成员消息不能更新群聊摘要；流式 delta 不写库。
- 编辑重发在修改历史前清空来源摘要并保留时间栅栏，拒绝此前消息的延迟写回。
- Session 删除在同一个次级数据事务中失效摘要；来源 conversation/Room 删除由外键级联清理。失效后保持空摘要等待新回复，不扫描历史寻找回退内容。
- 前端通过全局 WebSocket 更新共享目录的活动时间及完整回复摘要，不在每轮状态变化时查询 bootstrap。只有冷加载、重连、未知会话和目录失效才对账；请求期间的消息增量与删除保留到 HTTP 快照合并后，避免旧响应覆盖新状态。
- 首屏摘要查询共用 500ms context 预算，不读取历史文件或建立历史索引。
- 旧数据或新摘要写入失败时，用户正常读取的历史页可补齐摘要；不额外全量扫描。投影失败只记诊断日志，不把已落盘的消息误报为失败或触发重复发送。
- Launcher 与侧栏目录只读取 Session metadata/Room catalog，禁止为标题、预览或排序扫描 transcript/history；单个超长或损坏会话不能阻塞目录首屏。
- 对话正文默认加载最近一页 round。

### 4.2 向上翻页与重同步

- 上滚到顶部时再请求更早 round，保持视口位置不跳。
- 重同步只刷新最近一页，不整段全量重拉。

### 4.3 Transcript 缓存

- 内存缓存保存规范化 JSONL 条目，不保存绑定会话身份或 marker 的投影结果。
- 普通、分段与显式读取共用缓存，按受控文件句柄的文件身份、大小、mtime、首尾指纹校验；读取期间文件变化则不发布缓存。
- 缓存与调用方通过深拷贝隔离，分段重编号不污染旧条目。
- 索引重建不主动清空全部 transcript；历史删除按目录失效。
- 解析缓存按 LRU 最多保留 12 个文件，按源文件大小计重合计至多 64 MiB；超大单文件跳过缓存深拷贝。不变更 canonical JSONL 格式，不做活跃文件的字节级增量解析。

### 4.4 Room 发送受理的上下文读取

- 发送受理不预读全量公区历史。
- slot 在 runtime 确认可恢复状态后，从读模型读取游标所在轮次及其后消息，再由既有公区 batch 过滤已消费部分；为失败恢复保留目标 Agent 最近终态。
- 普通输入以当前触发消息为上界；当前活跃轮次不物化 synthetic interrupt。
- 轮内引导与公开 mention 共用读取入口。
- 工具详情在读事务内取出压缩数据，提交后解压并校验大小与摘要再恢复原文。游标在读模型里定位不到、详情缺失或损坏、合计超过 128 MiB，或图片需要还原原始编码时读取 canonical 完整正文。

### 4.5 读模型

存储：

- 旧用户数据不改写、不搬迁。读模型是宿主 `app/cache/conversation-history.v1.sqlite` 里的派生数据，Room ledger、DM overlay 与 transcript 仍是事实来源；首次打开时删除旧版 `history-read-model.v1.sqlite`。
- 库只保留当前 schema，不保留数据迁移链；schema 变化时丢弃全部表，各会话在下一次读取时重新回填；库文件损坏时整份删除重建。
- 覆盖 Room 公区与 DM 会话（`agent:<id>:<channel>:dm:<ref>`）。每条消息按 `message_id` 一行，存第 5 节 compact 合并后的骨架；分组键是根轮次（Room 成员轮次折叠到根轮次），每个根轮次一行保存分页游标与导航条目。

写入：

- Room 在同一把会话锁内追加 ledger、落表并记录已落表的 ledger 字节位置；DM 在追加 round marker（物化成用户行）、overlay 消息和收到 transcript 原生回复时落表。同一 `message_id` 的多次快照按第 5 节的 compact 规则合并。
- 读取路径会过滤的内部行与 overlay 控制行不落表；投递回执随目标 assistant 所在轮次保存。
- 每次写入只重算受影响轮次的游标与导航条目，成本不随会话长度增长。
- 每行记录首次出现顺序：回填行取 canonical 位置，实时新行追加在后，同一 `message_id` 的后续快照保留原位置。同一毫秒的行与轮次按这个顺序排列，与 canonical 一致，不按 `round_id` 字典序。
- 落表失败不影响 canonical 写入结果，会话标记失效，下一次读取整会话回填。
- DM 改写裁剪的轮次同步删除；fork 写入的新会话标记失效。会话删除时在一个事务里删除该会话的全部行，空闲时增量归还空间。

回填与校验：

- 会话没有回填、已失效、规则版本变化或来源身份变化（DM 换 transcript 或开启分段；Room ledger 文件被替换或截断）时，由读取方同步整会话回填。同一会话同时只跑一次回填，并发读取等待同一结果；失败后按 5 秒起翻倍、最长 5 分钟退避，退避期内不重跑回填。
- 回填分批提交，避免长时间占住写锁。回填期间的实时写入照常落表，回填快照与它们合并时以已落表的行为新。
- Room 每次读取比对 ledger 文件身份与大小：ledger 比表新时先补齐缺的行。
- 每个会话在本进程第一次读取时检查最近 3 轮，有未收口的轮次、且与上次整会话回填时记下的指纹（轮次与最新行顺序号）不同，就整会话回填一次，补上进程在 runtime 写完 transcript、表还没提交时退出留下的缺口。崩溃留下、不会再收口的轮次指纹不变，重启后不重复回填；整会话回填本身即视为本进程已校验。

读取：

- 分页、around 定位与导航只查表，响应里没有构建中状态。读事务只取行，解压与规范化在提交之后进行。
- 一页总是完整根轮次：两轮按时间交错时（上一轮成员仍在回复，用户又发了新消息），各自整轮成组，不像全局排序后按相邻 round 分组那样拆成碎片，避免一页只有回复没有提问。取出后执行第 5 节的规范化；唯一跨轮次的规则（durable 引导用户行覆盖 `guided_input` 系统行）在读取时按 `source_round_id` 单独查询。
- Room 成员私有会话和 fork 尚未完成的 DM 会话不进读模型，分页直接按 canonical 读取后切页。
- 表不可用时（回填出错、退避期内、回填反复被并发写入打断或读表出错）分页与导航退回 canonical 读取并记录日志，会话总能打开；请求自身取消或超时时直接返回。

### 4.6 客户端窗口与大型内容

- 首屏、向前分页和 around 定位都必须携带请求级取消信号；切换或清空 Session 时取消旧请求。会话代次是拒绝迟到响应的第二道栅栏，不能替代 transport cancellation。
- 浏览器只保留受 root round 数与估算驻留字节双预算约束的消息窗口：
  - 淘汰以完整 root round 为单位。
  - around 请求必须保留目标锚点；实时、乐观与最新 round 优先于可再次分页取得的历史。
  - 单个不可拆 round 可独自超过字节预算，但不得因此保留更早的大 round。
- canonical 历史保存完整 Tool result 与内联图片。读模型对单个 `>=256 KiB` 的 Tool result 或图片只在消息骨架里保存内容摘要、大小和 opaque detail ref，完整内容 gzip 后单独存放；分页以整轮为单位，所以内联预算按根轮次计算：同一轮已落表的消息共用 1 MiB，耗尽后保留步骤和详情引用，预览最多使用剩余额度。`<=4 KiB` 的块总是内联，任务列表、线程卡等直接读取这些小结果。正文、thinking 与 Tool input 不拆分，但计入轮次占用。内容相同的多次快照只存一份。Tool 展开或图片实际渲染时读取完整 detail。
- Tool result 的 `structured_output` 计入同一预算，超过 16 KiB 或额度不足时不进读模型（多为 Read/Edit/Write 携带的文件原文，界面不读取），canonical 仍保留完整副本。
- detail 绑定会话 scope（含 owner）、消息、内容位置和 payload digest；scope 不匹配、已删除或数据损坏一律返回 unavailable，不回退猜测旧内容。
- 图片 detail 只以受限 raster MIME 和 `nosniff` 响应；桌面客户端必须通过带会话令牌的 fetch 生成临时 Blob URL，不能把认证 URL 直接交给 `<img>`。
- Feed 和定位只使用消息 round 页与读模型里的 `SessionRoundIndex`。`ConversationTurn`、`TurnPage` 与 turn-index HTTP 投影已删除，禁止恢复先全量读取再切片的第二套历史 API。

## 5. 规范化规则

历史读取依次执行：

1. transcript / overlay 合并
2. transcript user 与 round marker 尾部对齐
3. snapshot 压缩
4. 未完成 round 物化
5. round 归一化
6. round 分页

API 返回“可展示历史”，不是原始文件逐行回放。

- runtime 的 `is_meta` user、Skill 完整正文、连续的 Execution / Goal `<internal_context>` carrier 和其他内部 carrier 必须在可见 round 投影前过滤。旧版 `<internal_context source="explicit_skill">` 包装只用于兼容读取，不能重新显示或进入模型历史。
- marker 对齐按 transcript user 槽位逐个消费；空槽位不能跳过后借用下一轮 marker，否则刷新后旧的 unknown/内部消息会窃取新 Slash 的 round 身份。
- runtime command metadata 统一还原为原始 `/name args`；与 overlay marker 相同时只展示一份用户输入。
- 同一 round 的稳定顺序：user，然后 assistant / system / task_progress。
- `result` 只在 overlay 存储层保留语义；对外投影挂到 assistant 的 `result_summary`，不是前端可见主消息类型。
- 未完成 round 直接物化为 `assistant + stop_reason: cancelled + result_summary.subtype: interrupted`，不经过 `role: result` 中间态。

### 5.1 内部上下文注入

- Nexus 只生产按 priority 降序及 name/content/metadata 确定性排序的内部上下文块。
- bridge 把统一隐藏 reminder 绑定到下一条 runtime user 消息。
  - nxs 在 user 落盘前将其提取到当前 live model history；当前进程后续请求仍能看到已发生的 Goal、Execution、恢复、Automation 与 transport 上下文，transcript 只保存干净的 user。
  - Claude Code 通过 `UserPromptSubmit` hook 的 `additionalContext` 生成同语义 attachment。
  - 两者后续请求继续携带，但不进入 transcript。
- workspace `AGENTS.md` 只由 SDK 启动加载器读取，产品 prompt builder 不重复拼接。

### 5.2 公区时间线顺序

时间线同时满足事实顺序和因果顺序：

1. 同一 root round 的 primary user message 在最前，只展示一份。定向到某个执行槽的 guide user message 属于该槽的附着输入，按 5.4 紧贴目标卡片，不在顶部重复。
2. 已发布的 Agent final reply 按服务端公区发布时间升序展示；同一时间按 root round 内后端在 slot 创建时分配的稳定 `display_order`，再以 `agent_round_id` 兜底。不得按客户端收到事件的先后重排历史。
3. source message 必须先于它触发的 handoff 状态和 target reply；handoff child 可以在 sibling slot 仍运行时出现，但不能插入 source 之前。
4. pending、streaming、等待权限或等待 guide ACK 的 slot 不是公区事实，统一放在已完成回复之后，按 slot 启动顺序排列。
5. 同一 slot 的流式更新只更新该 slot 的状态卡；进入终态后替换为最终回复，不重复追加卡片。

- 同一 Agent 的 active slot 用 `agent_round_id` 归组。
- 回复顺序不由 Agent 名称、`@` 书写顺序或 Skill 预期决定。并行 slot 谁先完成谁先进入已发布回复区；慢 slot 只保留一个紧凑活动状态，不阻塞已完成回复，也不制造空白占位消息。
- 活动卡从活动区进入已完成区是唯一允许的结构变化；已发布的回复之间不因后续 stream 或 guide 互换位置。

示例：A 先启动但较慢，B 后启动且先完成：

```text
用户消息
├─ B 的最终回复
└─ A：执行中（紧凑状态）

A 完成后：
用户消息
├─ B 的最终回复
└─ A 的最终回复
```

### 5.3 实时与历史的一致性

- 实时订阅用 `room_seq` 做事件重放和缺口检测；它是传输序号，不是历史排序真相源。
- DM 的实时续接与历史回放共用同一个轮次归约器（`internal/message.Reducer`）：轮次身份（`round_id`、`agent_round_id`、`parent_id`）只来自显式边界事件——用户输入、runtime 自唤醒，或断链 transcript 的隐式边界——不从消息内容或消息 ID 推断。同一批事件经两条链路必须得到逐条一致的行，只有时钟来源不同（实时用宿主接收时间，回放用 transcript 时间）。
- 归约器回放产出的行带 `transcript_line` 游标（产生该行的最后一个 transcript 条目的行号；分段 transcript 按拼接后的主链连续编号）。宿主写入 overlay 的同 ID 副本（如压缩边界）沿用 transcript 副本的时间与游标，不按宿主时钟重排。
- 用户输入行以宿主的受理记录为真相源（DM 是 round marker，Room 是公区 inline 行），不带 `transcript_line`，游标是 `input_seq`：宿主在受理这条输入、把它写成历史行的那一刻铸造一次（`protocol.NewInputSeq`，以 UnixMicro 为基准、进程内严格递增的 JS 安全整数），并随受理记录落盘。同一输入在 `chat_ack`、实时 durable 用户行与历史读取中给出同一个值；刷新、重启、与 transcript 副本合并或同 ID 快照重写都不改变它。排队或引导中的输入尚未成为历史行，其 ACK 不带游标，游标在它被消费并落盘时铸造，随 durable 用户行广播。不写公区用户行的 Room 内部输入（如隐藏的 Goal 续跑）没有游标，其 ACK 同样不带。后受理的输入游标更大；跨进程重启的先后由宿主时钟保证。本合同生效前落盘的用户行没有游标，仍以 `message_id` 为身份。
- 前端以 `input_seq` 作为用户行身份：ACK 把游标写到 optimistic 行上，此后实时 durable 行、重连重放与历史快照只按游标配对，同一游标只显示一行。尚无游标的 optimistic 行只由点名其 `client_message_id` 的受理证据（ACK、Room 实时广播、DM 历史行）绑定一次；Room 历史不保存 `client_message_id`，ACK 丢失后由重放的 ACK 或 durable 广播收口。
- 归约规则带版本（`message.ProjectionVersion`）并计入 DM 读模型身份；规则变化后旧读模型不续用，由 transcript 重建。
- 持久 Assistant 行只提供公区结构、内容与精确终态；即使其 legacy `stream_status` 仍为 pending/streaming，没有当前 slot、pending interaction 或 active lifecycle 时也不得重建“正在执行”。
- 历史按持久化的公区发布时间、稳定 display order 和因果关联归一化。公区发布时间由服务端在消息进入 shared overlay 时确定，不用 runtime 开始时间，也不直接重放 WebSocket 到达顺序。
- 多个并发消息落在同一时间粒度时，持久化层必须提供稳定 tie-breaker；进程重启不能改变已有回复的相对顺序。
- 目标 Agent 的状态事件可以先于它的 final reply 展示，但不能先于 source public message。

### 5.4 guide、queue 与 handoff 的展示

- `delivery_policy=guide` 是投递策略，不是新的 assistant 消息。
- 单目标 guide：用户消息只保留一份，以紧凑的“补充要求”样式紧贴目标 Agent 卡片之前。
- 多目标或无法安全归组的 guide：用户消息保留在原始公区位置，旁边只显示目标 Agent 头像/名称摘要，不为每个目标复制正文。
- guide 的 ACK、fallback、`guided_input` 等控制事件合并为目标卡片的一行轻量状态；详细过程放入 Thread，不生成独立大气泡。
- 尚未消费的用户 queue item 作为用户行接在时间线末尾（DM 发出即显示本地行，Room 按队列快照投影），输入框上方不再有待发送队列，也不提供排序、引导或删除；消费后由服务端用户行原位接替（按 `client_message_id` 或 `queue_<item_id>` 认领），只出现一次。
- 派发失败回滚按持久日志中的原位置恢复队列项，保留 QueueOrder 与身份；不得用普通 Enqueue 追加到队尾，或改变相对其他 Room 成员队列的排序时间。
- 用户入队请求只有收到 `input_queue_ack` 后才能清空 composer。队列项即使在 ACK 前后被立即派发，重试也必须由持久化幂等记录返回原 `item_id`，不得创建第二轮。
- Agent public handoff 的 `detected/queued/running` 不生成“系统发言”气泡。源消息中的 `@Agent` chip 是唯一的交接正文；目标卡片只显示排队/运行状态；目标 final reply 到达后才显示完整回复。
- final reply 可用宿主 `handoff_reply` 注解在消息头展示非动作的“回应 `@成员`”因果。这里的 `@` 只是宿主投影的成员来源标识，不得进入正文、`agent_mentions`、mention URI、handoff detector 或 wake。
- no-reply、空 assistant、纯 result 和重复 wake 不占用独立时间线行。

### 5.5 消息渲染的密度边界

- 一份正文只渲染一次；状态、路由和耗时附着在消息头、轻量状态行或 Thread 中。
- 用户消息和 Agent final reply 是主内容，都走 Markdown 渲染链。thinking、tool、permission、AskUserQuestion、guide 控制事件属于过程层，默认折叠或摘要化，不与 final reply 平铺竞争。
- 连续的状态事件合并为最新状态，不逐条堆叠“已发送/已排队/已启动/等待中”；完整事件在 Thread 审计。
- 主 Feed 不显示独立 wake/queue 系统气泡；状态用轻量行或 badge。
- Agent 头像只出现在消息头、Agent mention chip 和必要的状态卡，不为每条控制事件重复放大头像。
- `agent_mentions` 由共享渲染器转成小头像 + 可点击名称的 Agent chip；点击打开 Agent 资料，不触发第二次 handoff。头像 URL 不写入消息，历史按当前成员目录解析。
- 主 Feed 显示事实和一行状态摘要，Thread 显示过程细节；两者使用同一消息注解和同一 Agent 身份映射。

### 5.6 会话内滚动与未读

- Room 与 DM 的会话内滚动只保留统一“回到底部”动作；不把侧栏未读状态注入 Feed，不自动定位首条未读，不渲染“新消息”边界。
- 当前窗口打开精确 Conversation 后立即确认该目标；其他 Conversation 的侧栏未读与系统通知继续隔离保留。

## 6. API 与已删除链路

Room / DM 历史读取统一走 room conversation 语义：

```text
GET /nexus/v1/rooms/{room_id}/conversations/{conversation_id}/messages
```

以下链路已移除，不属于运行时主链：

- `/nexus/v1/sessions/{session_key}/messages`
- 私有 `messages.jsonl` 完整正文副本
- room shared 完整正文副本
- `cost/summary` HTTP 链
- `telemetry_cost.jsonl` / `telemetry_cost_summary.json`

## 实现约束

- Room 主 Feed 只在原活动位置显示一条不可展开的当前工具头或通用 fallback，不读取 ToolUseSummary（见 §2.6）；具体过程进入 Thread 后才使用中文优先的可展开折叠栏。

### 输入队列的停止与重启恢复

队列派发先记录 `dispatch_pending` 并保留原位置，只有下游轮次受理成功后才消费条目。重启后仍存在的 claim 表示未知结果，必须向 runtime 注入先对账再继续的上下文，不得把缺少回执当作副作用未执行的证明。

用户停止持久化目标队列的暂停门禁，快照用 `dispatch_paused` 投影。只有用户的停止操作写入该门禁；Goal 暂停、Automation 取消或超时、关闭 Echo、Team 远端取消等宿主控制停止只结束对应轮次，不暂停队列。订阅、刷新、重启和重复入队请求均不能解除暂停；新的显式发送或队列项的“发送”操作恢复派发。宿主退出不设置用户暂停门禁。启动时扫描 canonical workspace 队列（不依赖会话已存在 meta 或浏览器订阅），在通常的身份、成员和派发门禁下恢复。队列日志每次追加都在返回前刷入稳定存储（fsync），派发 claim、消费回执与停止门禁不会在断电后丢失已生效的记录。重启后遗留的派发 claim 先核对同一队列轮次（`queue_<item id>`）是否已持久化：已持久化则只消费 claim，不再开启第二轮；进程内明确失败的派发把 claim 恢复为派发前状态，不留下“结果未知”标记。扫描是尽力而为：无法读取的 workspace 或队列日志（如符号链接、权限错误）只记录并跳过，不阻止其余队列恢复或宿主启动；被跳过的队列在客户端绑定会话时仍按原路径恢复派发。

用户停止同时关闭该物理父轮次的子任务继续运行入口：对已知运行子任务调用 StopTask，迟到的 task_started 也受同一停止门禁约束；终态与用量通知仍持久化。不得将该门禁应用到后继物理轮次。


### Composer 显式继续

DM（含主聊天与嵌入会话）和 Room 共用发送区的继续入口。原发送与停止图标保持不变；Message 模式输入正文和附件均为空、会话空闲且存在明确可恢复事实时，同一按钮位置显示独立的继续图标，只有 tooltip 和无障碍名称显示动作文字。输入正文或添加附件后回到发送，运行中按既有停止能力显示停止。历史/Session 尚未就绪、连接不可用、等待人工交互、配置保存中或恢复正在确认时禁止继续；键盘提交与点击共享门禁。

继续资格不从助手正文猜测：普通对话只采用最后可见用户轮次下各成员的最新助手中断、错误或 token 截断终态；新用户轮次、成功终态、隐藏/子任务消息不能复活旧的继续入口。Room 仅定向到仍在当前成员列表中的中断成员。普通继续发送一条明确的后续请求，要求核对进度与回执、保留已完成工作，不调用编辑重发或删除历史。已有暂停队列优先通过现有队列发送操作恢复，不再追加普通继续消息。

WorkGraph 使用同 Session 的共享 Execution 资源与恢复动作，优先采用服务端 `can_recover` 的 exact Work Item/Attempt；一次点击串行恢复点击时可恢复的任务，已完成任务不被重启。数据 stale/loading 时禁止调用，已关联受管 Attempt 的消息不能降级成普通文本绕过恢复资格。服务端恢复授权及暂停代次语义仍以执行编排规范为准。pending/queued 与图中和消息旁的恢复按钮共享防重状态；未知结果只读核对原 request，不重放写入。普通继续受理未知时保留确认状态，明确拒绝才允许再次点击。所有异步结果按 Session/意图身份隔离，不覆盖切换后的输入。
