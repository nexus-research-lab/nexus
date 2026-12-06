# 主智能体规范

主智能体是每个 owner 的默认控制面 Agent，不是全局唯一的系统账号。

## 1. 身份与归属

- 身份真相源是当前 owner 下激活的 `is_main` Agent 记录；服务端初始化时保证该记录及其 workspace 可用。
- `is_main` 只能由服务端持久化记录和可信运行时上下文产生。
- 系统 owner 可沿用部署配置的默认 Agent ID；其他 owner 使用稳定的 owner-scoped Agent ID。业务代码不得依赖具体字符串。

## 2. Workspace 与运行时

主智能体与普通 Agent 使用同一套 owner 隔离布局：

```text
<users_root>/<owner_segment>/workspace/<agent_id>/
```

- 主智能体保留宿主控制面身份，但只能操作当前 owner scope，不获得跨 owner 的隐式管理权限。
- Project 协调者是例外的运行环境：cwd 为项目工作目录，长期记忆落在项目状态目录，写入根收窄到工作目录与项目记忆目录（见 [project-spec](project-spec.md) §7）。没有会话级覆盖的主智能体会话不变。
- 普通 Agent 不因与主智能体共享 provider、模型或 Skill 而获得控制面权限。

## 3. 入口与 Room 边界

- 默认入口使用标准 Agent DM session，不新增专用会话协议；其运行时、历史和恢复规则与其他 Agent DM 一致。
- 主智能体 DM 是 owner 唯一的主窗口对话：服务端拒绝为其新建或分支 conversation（HTTP 409），`EnsureDirectRoom` 始终返回同一条；早期遗留的其他 conversation 只保留数据、不再作为入口。
- 侧栏固定的主智能体直接进入该主窗口；Header 和窄窗不提供会话标签、历史、新建或分支入口。
- 主窗口的用户输入统一追加到该 Session 的 inbox（`agent_inbox_events`，按 `seq` 有序，按 `client_message_id` 幂等），WebSocket `chat` 与 `input_queue` enqueue 等价：
  - 空闲时立即起一轮；积压的 pending 输入合并成一轮（正文以空行拼接、附件按序合并），斜杠命令独占一轮，不同真人身份的输入不合并。
  - 运行中把斜杠命令之前的全部 pending 输入交给当前轮。runtime 协商了 `running_input_v1`（默认 nxs）时逐条作为运行中输入发送（`input_id` 即 event ID），runtime 在下一次模型请求前回执 `system/input_consumed` 才标记 consumed，模型收尾时到达的输入也会让同一轮多请求一次；未协商时（Claude Code）在 PostToolUse 安全点注入，runtime 确认 applied 后才标记 consumed。consumed 的输入作为 durable 用户消息写入当前轮。轮次结束前未确认的输入退回 pending，本轮结束后立即开下一轮；用户主动停止的轮次结束后不自动开跑。运行中投递与轮末退回共用该会话的派发锁（按会话串行，不同会话互不阻塞），不会遗留 delivering。
  - 只有 pending 输入可以撤回；已取走注入或已开跑的输入拒绝撤回。主窗口不提供排队/引导选择与重排。
  - 前端发出即在对话里显示本地用户行（空闲首条与运行中追加都一样），服务端用户行带同一 `client_message_id` 到达时原位收口；尚未被取走的 pending 输入（含刷新后）与其他会话一样作为用户行接在对话末尾，被取走后回复接在它下方。
  - 状态只经条件更新迁移（pending → delivering → consumed，pending → withdrawn，宿主事件另有 → cancelled），不依赖内存登记；进程启动时 delivering 退回 pending。
  - 事件可带 `available_at`：未到点的事件对取走、合并与注入都不可见。dm service 的 inbox 定时器（duework）在启动时立即 reconcile，之后按全部 inbox 最近的 `available_at` 唤醒到点且有 pending 的主窗口；写入或取消未来事件后主动通知。
  - 宿主也可代写事件进入同一 inbox：目标为 main 的定时任务到点时写入 `scheduled_task` 事件（payload 带 job/run/任务名，按「任务 + 计划时刻」或 run 去重）。宿主事件空闲时独占一轮、不与用户原话合并，运行中与用户输入一样交给当前轮；它沿用主窗口会话的权限，不进入待发送列表、不可撤回。
  - 模型看到带来源包装的指令（`<scheduled-task name=…>`，注明不是用户此刻输入）；时间线把该行（`metadata.input_kind=scheduled_task`，`is_synthetic`）渲染为「定时任务 · 名称」分隔条，而非用户气泡，也不计为用户输入。
  - **跟进（follow_up）**：主智能体在主窗口轮次里经 `nexus.command` 的 `follow_up` domain 给未来的自己留一次性跟进——`list_follow_ups`（inspect）、`schedule_follow_up`（`after_minutes` 或 RFC3339 `at` 二选一，加必填 `note`）、`cancel_follow_up`（`follow_up_id`）。
    - 只对可信主智能体主窗口 round 开放，目标会话由宿主 Actor 固定；到点时间 5 分钟到 7 天，每个主窗口至多 10 条待触发；同一 `request_id` 的重试只留一条。用户要的提醒与周期工作仍是定时任务。
    - 跟进是 `follow_up` 宿主事件，到点后与定时任务同路：空闲独占一轮，运行中交给当前轮；模型看到 `<follow-up id=… set_at=…>` 包装的备注，时间线以「跟进 · 备注摘要」分隔条呈现（`metadata.input_kind=follow_up`）。
    - 存在待触发跟进时，宿主把 `<pending_follow_ups>` 作为上下文告知注入（变化时追加，compact 后重新告知），模型据此避免重复设定。
  - **宿主 run（空闲独占的定时任务 / 跟进轮）**：以延迟提交轮执行，工具与权限照常可用，但过程不推送也不进入可见历史；时间线只显示触发分隔条与运行态，停止按钮照常生效。
    - 模型可以沉默：整条输出 trim 后为空或恰为 `<nexus_no_reply/>`（`dm.HostNoReplyMarker`，与 Echo 共用）即不提醒。
    - 收口只留一条记录：有回复 → 作为 overlay assistant 提交（照常触发未读与系统通知）；沉默 / 失败 / 中断 → 同轮写入 `role=system`、`metadata.subtype=host_run_outcome`、`metadata.outcome=quiet|failed|stopped` 的 overlay 记录，前端并进分隔条显示「无需提醒 / 未完成 / 已停止」，不产生通知。
    - transcript 保留（`KeepTranscript`），模型下一轮仍记得这次 run 做过什么；历史投影按 round purpose `host_run` 隐藏其过程。
    - `host_run_outcome` 本身即该轮终态：历史不再为其补 interrupted，恢复上下文只把 `failed` 视为失败。
    - 宿主 run（含 Echo 轮）期间用户输入既不作为运行中输入发送、也不在安全点注入，等它收口后起新一轮；Echo 仍会被用户输入取消。注入进用户轮次或与用户消息同批的宿主事件照常可见。
    - 不加节奏限制（冷却、日上限、连续轮次上限）。
  - **Echo**：主动跟进只在主窗口生效，是宿主写入的 `echo` 事件，规则见 [echo-spec](echo-spec.md)。它只在主窗口空闲时起隐藏的无工具轮，从不交给运行中的轮次；任何用户输入都会取消待定的 echo 事件。
  - **宿主恢复与 IM 回执**：WorkGraph 交给主窗口的恢复输入（执行恢复、显式工作恢复、定时工作、评审派发、续跑）与外部 IM 回执同样写入该 inbox（`host_recovery` / `im_reply` 事件，入队键哈希后去重），主窗口不使用 JSONL 输入队列。
    - 恢复事件独占一轮隐藏的内部轮，round ID 由 event ID 派生，重启后已落盘的轮不重放；起轮前复核目标，已陈旧即记为 consumed、不起轮。同一 execution、同一目标与同一工作/评审绑定的待处理恢复合并为一条，被合并的入队只留一行 consumed 记录供按键查找。
    - 用户停止当前轮即暂停闸门（`agent_inbox_gates`，每次停止或恢复代数加一）：暂停期间恢复事件不自动派发，用户输入、定时任务、跟进与 IM 回执不受影响；用户再开口即恢复（未暂停时不推进代数）。带显式目标的恢复只在入队时的代数下越过暂停；续跑计划读到的代数已被取代则拒绝入队。
    - IM 回执空闲时独占一轮可见轮，先记 consumed 再起轮（至多一次）；起轮失败或入队已存在却不再待处理时交给人处理（`needs_attention`）。
  - 其他 Agent 的 DM 与 Room 仍走原输入队列，不受影响。
- **常驻会话**：主窗口与 Project 协调者（主智能体在项目对话 `agent:<main>:ws:dm:<conversation_id>` 里运行）共用上面的 inbox 规则，差别只在 `dm.residentTarget` 判定：
  - 种类表声明只属于主窗口的事件（Echo、IM 回执），协调者不派发；协调者的 IM 回执交给人处理。
  - 定时任务：主窗口接收 `main` 目标任务；协调者接收绑定到其 session key 的 `bound` 任务，同一任务只留最新一条待处理。跟进写进设定它的那个常驻会话。
  - 协调者另受项目生命周期闸门约束（暂停暂不派发宿主事件、归档只读、目录失效不起 run），每轮带项目头部上下文；细节见 [project-spec](project-spec.md) §8、§9。
  - 协调者对话不建 Room、不进会话目录，不影响「主窗口唯一」：`EnsureDirectRoom` 与主窗口入口照旧。
  - 主窗口与协调者都能开**线程**（界面称「后台任务」），线程是第三类常驻会话，见下一条与 [project-spec](project-spec.md) §11。
- **主窗口后台任务（线程）**：主窗口是前台，长一点、要多步完成的事交给后台线程，主聊保持空闲、能随时插话。
  - 线程归属用 `ThreadScope` 区分：`main`（`project_id` 为空）或 `project`。同一张 `threads` 表、同一套生命周期、并发（默认 3，同一作用域的开线程与排队补位串行，启动失败撤回或退回排队）、日上限（24 小时 20 条）、`quote_user` 原话附带、`thread_update` 回报（按 thread_id + round_id 去重）与 `message_coordinator` 捎话，由 `internal/service/thread` 统一持有；项目只提供宿主事实（协调者会话、生命周期、并发设置）。
  - 主窗口线程的会话目的为 `main_thread`，session key 为 `agent:<main>:ws:dm:<tconv_…>`，与主窗口共用主智能体 workspace 与个人记忆，不建 Room、不进会话目录；追加 `prompt_main_thread.md`。线程自身未显式设置权限模式时继承其所属主窗口（或项目协调者）会话的权限模式，并随协调者交来的每条输入（起轮与运行中插入同一份）带外 `metadata.cited_user_messages` 把宿主抄录的用户原话交给 nxs `auto` 审核器，时间线也据此把它显示为「转发自主窗口」的用户气泡。主窗口的「协调者」就是主窗口会话本身（经 `EnsureDirectRoom` 解析），线程回报写进主窗口 inbox，作为可沉默的宿主 run 处理。
  - 主窗口提示词（`prompt_main_window.md`）把自己当前台：快问快答当场做，长任务或多步工作用一级工具 `start_thread`（转交用户要求时带 `quote_user`）并只用一句话确认；线程带来结果、阻塞或问题时一两句话转告；不向用户提线程、inbox、轮次等内部机制。开头一条压过一切的规则：写代码、产出整份文件或页面、深度调研、多步工具活一律开线程，旧对话里在主聊直接干或后台跑的写法不要照搬，用户说「再试一次」也一样。
  - 底座提示词：主窗口与项目协调者均不复用 nxs 内置的编码型底座，统一换成前厅底座 `prompt_main_window_base.md`（经 nxs `baseSystemPrompt` 只替换静态底座，长期记忆、环境等动态段照常追加）；只有后台线程（主窗口线程与项目线程）沿用内置编码底座。共享底色在 `prompt_main_agent.md`（有看法、不谄媚、说人话不注水、被认真问到是否 AI 时如实回答），活泼打趣与轻量 emoji 只留在 `prompt_main_window.md`；主智能体工作区加载 `USER.md` 与 `SOUL.md`，后者是用户自调的性格。主智能体固定跑 nxs，不跟全局 runtime 选择切到 Claude；前厅（主窗口与项目协调者）未显式覆盖思考强度时默认 `low`（偏即时回复、不长考），后台线程保持模型默认。
  - 工具边界：主窗口与项目协调者同为前厅，只留查、搜、小改与开/续线程，`Write`、`Agent` 与浏览器操作（`mcp__nexus__browser`）不进前厅工具面（后台线程里照常可用，前厅查网页用 WebSearch / WebFetch）；`nexus.command` 在前厅只开放 computer、automation、follow_up、thread，后台线程另开 subagent，四类主智能体常驻对话一律去掉 Goal、Execution 及对应编排提示词（已绑定旧 Goal 的续跑轮次保留两者以便收尾）；开/续线程是一级工具 `start_thread` / `message_thread`，与 `nexus.command` 同样免审批、进托管白名单；这两个工具与 `nexus.command` 的 domain 收窄按会话拓扑挂载（主智能体在自己的常驻会话里），用户输入、宿主事件（线程回报、定时任务、恢复）与编辑重跑看到同一份 schema，可信与否只在调用时鉴权：未通过用户认证的 `agent` / `agent_untrusted` 轮次调用时拒绝；前厅里 `Bash` / `PowerShell` 带 `run_in_background` 时由 PreToolUse 拒绝并提示改用 `start_thread` / `message_thread`，前台调用不受影响。
  - 接口：`GET /main/threads` 列出、`POST /main/threads`（`{task, title?}`，用户直接开的任务，界面目前不提供入口，`created_by=user`，标题缺省取任务第一行前 40 字，任务正文作为用户原话 `<cited author="user">` 交给线程）、`POST /main/threads/{thread_id}/close`（`outcome` 为 `done` / `stopped`）；错误 code 为 `thread.*`。变化时广播 `resource_changed{resource: "threads", scope: "main"}`。
- **个人助理呈现（前端）**：主窗口、项目对话（协调者）与两者的后台任务用个人助理呈现，普通 Agent DM 与 Room 保持开发态。
  - 前厅（主窗口与项目协调者）不显示思考过程与系统事件（自动审核、长期记忆、状态更新、重试等）；主智能体的全部常驻对话（含项目线程与主窗口后台任务）都不显示系统事件，后台任务详情保留执行过程。
  - 宿主管道工具（`deliver_files`、`thread` 与 `follow_up` domain）不显示工具行，分别由回复尾部的交付文件卡、流内任务卡（`↳ ● 标题 状态`，读本对话所属作用域——主窗口或项目——的任务快照，点开右侧任务详情）与跟进分隔条承接；线程回报分隔条的任务标题同样可点。
  - 输入框不放上下文占用环，保留权限模式与模型选择（消息尾部只留时间、动作浮在右上角，各对话面一致）。
  - 顶栏有「后台任务」入口，侧栏固定的 Nexus 行也读同一快照：有任务等你回复亮品牌蓝点，有任务在跑亮成功绿点；Nexus 行与主窗口自身活动合并时等你优先。工作台打开时 Header 让出入口，由工作台顶栏的同一入口（没开「任务」标签时）或「任务」标签图标上的圆点接替。右侧工作台的「任务」标签按今天 / 昨天 / 更早列出任务（状态图标、标题、时间，下一行是状态与最近回复首句；等你回复用品牌蓝，在跑用转动的成功绿），任务只由 Nexus 开出、面板不新建；点开即在面板里与该任务对话、审批、预览交付文件、标为完成或停止；打开的任务已不存在时回到列表。
  - 右侧工作台另有「产出」与「定时」标签：「产出」列出主窗口与它的后台任务用 `deliver_files` 交付过的文件，最近的在上（同一路径只留最近一次，最多 200 条），每行是纸张缩略图（图片原图、文档开头几行、其余文件类型图标）与标题（Markdown 标题、网页 `<title>`，否则去掉扩展名的文件名），第二行是「类型 · 时间」，来自后台任务的悬停提示任务标题；点一行在「文件」标签打开预览。交付在 `deliver_files` 校验通过时记入 `file_deliveries`（owner、agent、session key、round、path），读取时只保留主窗口会话与主窗口线程会话的记录。接口 `GET /main/deliverables`，错误 code 为 `delivery.*`；记入新交付时广播 `resource_changed{resource: "deliverables", scope: "main"}`。「定时」标签与项目工作台共用，只读列出绑定到当前主窗口会话的定时任务并提供跳转管理入口。
- 主窗口是长期单会话，上下文压缩与其他 Agent DM 共用 runtime 机制，宿主不另设压缩流程：
  - runtime 在每次模型请求前按自身窗口与阈值自动压缩（Nexus 通过 `NEXUS_AUTOCOMPACT_PCT_OVERRIDE` 设为 70%），不更换会话 key、不打断当前轮；手动 `/compact` 作为斜杠命令独占一轮，走同一路径。
  - 长期记忆由 runtime 在每轮结束后提取，受用户「自动记忆」偏好约束；宿主不在压缩前另起落盘轮，避免绕过该偏好。
  - 压缩边界之后宿主清空已告知记录，下一轮重新告知 connector 等宿主事实。
  - 时间线只显示一条「已整理较早的对话」标记，有摘要时可展开：实时取边界自带的 `summary`（nxs），历史取 transcript 中紧随边界的 `isCompactSummary` 条目（两种 runtime 一致），该条目本身不展示、不成为用户轮次。
- `/nexus/v1/runtime/options` 返回当前 owner 的 `default_agent_id`、头像和默认模型偏好；前端只消费该结果，不维护第二份默认 ID。
- 主智能体不能作为多人 Room 的普通成员，也不充当其成员模板。

## 4. 平台能力

- 默认加载普通基础 Skill，并额外加载 `nexus-manager`。
- 需要主智能体权限的 MCP、配置、通道或 Connector 授权能力，必须同时校验当前 owner、Agent 记录、会话类型和可信 `is_main` 上下文，不能只检查工具是否出现在 runtime 中。
- 职责：默认入口对话；当前 owner 范围内的 Nexus 配置与组织动作；需要可信控制面身份的平台能力。
- 不负责代替专业 Agent 执行具体协作。

## 5. 禁止项

- 通过 `"nexus"`、`"main"`、名称或头像判断主智能体。
- 由前端、模型参数、Agent 名称或展示文案设置 `is_main` 或把普通 Agent 提升为主智能体。
- 使用部署级默认 Agent ID 代替当前 owner 的主智能体查询。
- 把主智能体控制面能力公开成所有 Agent 都可调用的普通能力。
