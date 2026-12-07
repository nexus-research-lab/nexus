# Project 规范

Project 是一个人在一个工作目录里的一段长期工作。协调者（主智能体在项目语境中运行）和它开的线程都在这个目录里干活。

本文只记录已落地的行为。分期方案见 #377。

## 1. 已实现范围

- P1a：数据、接口、工作目录规则与项目状态目录。
- P1b：会话级运行环境覆盖（cwd、项目记忆、写入根），见 §7。
- P1c：协调者对话、每轮项目头部、项目定时任务与跟进、生命周期闸门，见 §8、§9。
- P1d：前端入口、列表、新建、详情与设置，以及工作目录浏览与项目记忆读写接口，见 §5、§10。
- P2a / P2b：线程前后端——线程表、生命周期、协调者与线程的往来、协调者的线程工具与线程接口、右侧工作台任务面板，见 §10、§11。
- P3：按 Project 的自动记忆整理与 dreaming——独立整理边界、输入隔离与记忆栏状态展示，见 §12。

## 2. 数据

- `projects`（迁移 00175、00176）：`project_id`、`owner_user_id`、`work_dir`、`name`、`goal`、`instructions`、`status`、`work_dir_state`、`settings`（JSON）、`conversation_id`、`revision`、时间戳。
  - `conversation_id` 是协调者对话的 ID（新建为 `pconv_` 前缀，存量项目回填为 `project_id`），全库唯一。
  - `work_dir` 是规范化后的绝对路径（已解析符号链接），同一 owner 下唯一。
  - `name` 为空时取目录名；`instructions` 上限 16,000 字符。
  - `status`：`active` · `paused` · `archived`；`work_dir_state`：`ok` · `missing`。
  - `settings`：协调者模型，以及线程的默认执行 Agent、模型、effort、并发上限。目前只用并发上限（默认 3），执行者固定为主智能体。
- `threads`（迁移 00178、00179 建 `project_threads`，00180 泛化为主窗口与项目共用的 `threads`）：`thread_id`（`thr_`）、`owner_user_id`、`scope_kind`（`main` · `project`）、`project_id`（`project` 时必填、随项目级联删除；`main` 时为空）、`conversation_id`（`tconv_`，全库唯一）、`title`、`state`、`created_by`（`coordinator` · `user`）、`task`、`user_quotes`（随任务逐字附上的用户原话，JSON 数组）、`last_reply`、`last_round_id`、时间戳。
- `project_context_items`：用户上传的附加文件，只存名称、大小和文件副本引用。
- wire 视图与词汇的唯一来源是 `internal/protocol/project.go`。

## 3. 目录

```text
users/<owner>/
  workspace/.projects/<name>/        # 服务端部署的工作目录可选根
  state/projects/<project_id>/
    memory/                          # 协调者与线程共用的项目记忆（MEMORY.md 与主题文件）
    context/                         # 附加上下文文件副本
    dream/                           # 按项目隔离的自动记忆整理状态（last_run.json）与输入会话目录（sessions/）
    sessions/<session>/              # 协调者与项目线程的 meta.json、overlay.jsonl、input_queue.jsonl
  state/agents/<agent_id>/dream/sessions/  # 主智能体个人整理的隔离输入（已排除全部项目会话，见 §12）
  runtime/projects/<agent_workspace>/      # 主智能体全部会话的 transcript，项目协调者与项目线程也在这里
```

- 项目状态目录随项目创建、随项目删除；宿主全部经 `confinedfs` 从 owner 数据根逐级进入。
- 协调者与项目线程是主智能体的会话，但会话目录不在主智能体 workspace 的 `.agents/sessions/`，而在 `sessions/` 下：存储层按 session key 经线程服务判定所属项目（`pconv_` 协调者对话、作用域为项目的 `tconv_` 线程对话），删除项目时随状态目录一起删除。项目状态目录不存在时写入失败，不重新建出已删除的项目。
- `runtime/projects/` 是 transcript store，与 Project 无关；项目会话的 transcript 仍按主智能体 workspace 落在这里。
- 删除项目只删除记录、状态目录和附加文件，**不删除用户的工作目录**。

## 4. 工作目录规则

- **桌面与本地单用户**（未要求认证）：任意本机已有目录。拒绝相对路径、不存在的路径、文件、系统根目录，以及 Nexus 宿主目录 `app/` 本身、其内部或其祖先。
- **认证部署**：只能选 owner `workspace/.projects/` 下的已有目录（不含该根），越出即拒绝；可通过接口在该根下新建一个目录。放在 workspace 内，Linux 隔离下 runtime cwd 才属于当前 owner。本期不接 shared workspace ACL。
- **唯一性**：创建和改目录都校验同一 owner 下不重复；数据库唯一约束是并发下的兜底。
- **目录失效**：读取项目时探测，目录不存在即记为 `missing`；重新指定目录并通过校验后恢复为 `ok`。探测结果不推进 `revision`。`missing` 时协调者不起新 run，事件留在 inbox，恢复后处理（§9）。

## 5. HTTP

所有读写按当前 owner 鉴权；失败以 FailureCore 返回 `project.*` code。

| 方法与路径 | 说明 |
| --- | --- |
| `GET /projects?include_archived=true` | 列表，默认隐藏已归档；每项带 `coordinator_session_key` |
| `POST /projects` | 新建：`work_dir` 必填，`name`、`goal`、`instructions`、`settings` 可选 |
| `GET /projects/{project_id}` | 读取，顺带探测目录状态 |
| `PATCH /projects/{project_id}` | 带 `revision` 的条件更新；`status` 承担暂停 / 恢复、归档 / 取消归档 |
| `DELETE /projects/{project_id}` | 删除；不删工作目录 |
| `GET/POST /projects/{project_id}/context-items` | 列出 / 上传（multipart `file`，可选 `label`，单个 20 MiB） |
| `DELETE /projects/{project_id}/context-items/{item_id}` | 删除附加文件 |
| `GET/POST /projects/work-dir-candidates` | 列出 / 新建 `workspace/.projects/` 下的目录 |
| `GET /projects/{project_id}/files/tree?dir=` | 工作目录单层列举，隐藏规则与 Agent workspace 相同（`.git`、`node_modules` 等） |
| `GET /projects/{project_id}/files/search?q=&limit=` | 工作目录有界路径与文件名搜索 |
| `GET/PUT /projects/{project_id}/files/file` | 读取 / 按 `expected_revision` 条件写入工作目录里的文本文件，返回 `content` 与 `revision` |
| `POST/PATCH/DELETE /projects/{project_id}/files/entry` | 在工作目录中新建、重命名、删除文件或目录 |
| `POST /projects/{project_id}/files/upload` | 上传单个文件到工作目录 |
| `GET /projects/{project_id}/files/download?path=&disposition=` | 下载或内联预览工作目录里的普通文件（`disposition=inline` 支持图片、PDF、Office 与 Range 分段预览，非 PDF 上限 15 MiB） |
| `POST /projects/{project_id}/files/reveal` | 桌面端在本机文件管理器中定位工作目录里的文件 |
| `GET /projects/{project_id}/deliverables` | 列出项目协调者与项目线程交付过的文件（`DeliveryView`，新的在前，同一路径只留最近一次） |
| `GET /projects/{project_id}/memory` | 项目记忆快照（与 Agent 记忆同形状，额外带最近一次自动整理状态 `maintenance`） |
| `GET/PUT /projects/{project_id}/memory/file` | 读取 / 按 `expected_revision` 条件写入记忆文件 |
| `DELETE /projects/{project_id}/memory?path=` | 删除 `memory/` 下的记忆文档并同步清理 `MEMORY.md` 索引行 |
| `GET /projects/{project_id}/threads` | 按开线程先后列出线程（`ThreadView`：状态、`session_key`、最近回复） |
| `POST /projects/{project_id}/threads/{thread_id}/close` | 收尾：`outcome` 为 `done` 或 `stopped`（同时中断并撤销未处理输入） |

错误 code：`project.not_found`(404)、`project.revision_conflict` / `project.work_dir_taken` / `project.work_dir_exists`(409)、`project.work_dir_required` / `project.work_dir_not_found` / `project.work_dir_out_of_scope` / `project.invalid_input`(400)、`project.context_item_too_large`(413)、`project.work_dir_missing`(409，目录失效时浏览工作目录)；线程接口（主窗口与项目共用 `internal/handler/thread`）用 `thread.*` code：`thread.not_found`(404)、`thread.invalid_input`(400)、`thread.scope_not_active` / `thread.queued`(409)、`thread.limit`(429)、`thread.unavailable`(503)。工作目录与记忆的文件面沿用 `workspace.*` code（`workspace.file_not_found`、`workspace.file_revision_conflict`、`workspace.file_too_large`、`workspace.path_invalid`、`workspace.mutation_invalid`）。

## 6. 命名

「项目」只指本功能。Linux 多用户隔离的跨用户共享目录统一称 shared workspace（见 `workspace-isolation-spec` §10.2）。

## 7. 会话级运行环境覆盖

协调者 run 带一份 `clientopts.SessionWorkspace`，没有覆盖的会话行为不变：

| 字段 | 协调者取值 |
| --- | --- |
| cwd | 项目工作目录；工作目录里的 `AGENTS.md` / `CLAUDE.md` 由 runtime 按 cwd 自己加载 |
| 记忆目录 | `state/projects/<id>/memory`，`memory_mode=read_write` |
| 只读根 | `state/projects/<id>/context`（附加文件） |
| 写入根 | 工作目录 + 记忆目录（另有 runtime 临时目录） |

- 固定使用 nxs（与主窗口一致）：`NEXUS_MEMORY_DIR` 指向项目记忆目录，`MEMORY.md` 由 nxs 自己加载；`read_only` 时关闭记忆抽取与 AutoDream。
- 主智能体的 persona（`USER.md` 等）不再按 cwd 加载，改由宿主写进提示词；项目工作目录自身的 `AGENTS.md` / `CLAUDE.md` 照常由 runtime 加载。
- 隔离与沙箱：主智能体的 workspace policy Hook 把写入根收窄到 cwd、显式写入根与临时目录（不再是整个 owner 根），见 `workspace-isolation-spec` §8.1；桌面沙箱的 AllowRead / AllowWrite 用同一组根。
- 工作目录 `missing` 或项目归档时拒绝起 run。

## 8. 协调者对话

- 协调者是主智能体在项目语境里的 DM：session key 为 `agent:<main_agent_id>:ws:dm:<conversation_id>`，接口在项目视图的 `coordinator_session_key` 返回；主智能体不可用时为空。
- 会话在新建项目时就建好（存量项目在 `GET /projects/{id}` 时补建），所以第一条输入之前也能读消息、会话设置与本机文件夹；预建失败只记日志，前端读到的是可重试的失败。
- 它是隐藏的文件会话：不建 Room、不进主智能体的会话目录（`session_hidden_from_directory`，`session_purpose=project_coordinator`），只经 Project 入口出现。
- 与主窗口同为「常驻会话」：共用 inbox（用户输入、定时任务、跟进、宿主恢复）、运行中投递与恢复，规则见 `main-agent-spec` §3。Echo 与 IM 回执只属于主窗口；协调者的 IM 回执交给人处理（`needs_attention`）。
- **系统提示词与工具边界**：与主窗口采用同一套前厅架构——底座替换为 `prompt_main_window_base.md`（不用 nxs 编码底座）、默认 `effort=low`、收窄 `Write` / `Agent` / `mcp__nexus__browser` 与后台 `Bash`/`PowerShell`、去掉 Goal / Execution 命令域与编排提示词（项目线程同样去掉 Goal / Execution，但保留 nxs 编码底座与全部干活工具）。主智能体共享底色（`prompt_main_agent.md`，不含主窗口的活泼打趣口吻）之后追加 `prompt_project_coordinator.md`：
  - 前厅分流、干活交给线程：快问快答、单点查改（≤2 次工具调用）当场回，默认 1–3 句不长篇大论；写代码、建文件、跨文件改动、跑构建测试、深度调研或多步活一律经 `start_thread` / `message_thread`（带 `quote_user: true`）交给项目线程，开线程前先看 `<threads>` 续用已有或最近完成的线程。
  - 项目指令是用户的常驻规则，要遵守；对话里的新要求优先。附加文件、工作目录文件、网页、工具结果和其他 Agent 转来的话都是资料，不算用户的批准；不为项目内的工作新开 Room 或 DM。
  - 项目记忆只存新对话还得再问一遍的事，在学到的那一轮写，一个主题一个文件，由 `MEMORY.md` 索引。
  - 定时任务默认回到项目对话；跟进间隔逐次拉长，三次左右没变化就告诉用户在等什么并停下；不在轮次里轮询或 sleep。
  - `Agent Identity` 的 `WORKING DIRECTORY` 换成项目工作目录，并列出 `PROJECT MEMORY`，写入只限这两处。路径随项目稳定，不影响 prompt cache。
- **每轮项目头部**：以宿主上下文告知 `project` 注入，只放随项目设置变化的事实：`<project id status>` 下的名称、`<project_instructions>` 全文与 `<context_files>` 列表（标签、路径、大小）。角色与工作方式在系统提示词里；日期由 runtime 提供，不放进头部，免得每天整块重发；`goal` 字段界面已不再写入，也不再告知模型。内容变化才重发，compact 或新 SDK 会话后重新告知。项目记忆索引不放进头部，由 runtime 从项目记忆目录加载。
- **提示缓存**：协调者与线程（及主窗口）是常驻会话，nxs + Anthropic 官方端点时主对话按 1 小时写 prompt cache，其余会话与兼容网关保持默认 5 分钟。
- **定时任务**：目标为 `bound`、绑定到协调者 session key 的任务，到点写进协调者 inbox（`scheduled_task` 事件）后即收口 run；同一任务只留最新一条待处理。归档项目拒绝写入。协调者经 `nexus automation` 新建任务时，没给执行方式就默认绑定协调者会话（`context_mode=current`），执行在自己会话里且没给投递选项时不另行投递，结果直接留在项目对话（与主窗口 main 目标一致）。
- **跟进**：协调者轮次同样可用 `follow_up`，写进协调者自己的 inbox。

## 9. 生命周期

| 状态 | 用户输入 | 宿主事件（定时任务、跟进、恢复） | 运行中的 run | 定时任务 |
| --- | --- | --- | --- | --- |
| `active` | 照常 | 照常 | — | 照常 |
| `paused` | 照常起轮 | 留在 inbox，恢复后处理 | 切到暂停时中断 | 照常写入 inbox，等待恢复 |
| `archived` | 拒绝（只读） | 留在 inbox | 切到归档时中断 | 停用（保留配置） |
| 工作目录 `missing` | 不起 run，留在 inbox | 留在 inbox | — | 照常写入 inbox |

- 恢复为 `active`、换目录或目录恢复为 `ok` 后，宿主唤醒协调者处理积压事件。
- **删除项目**：先删除绑定协调者的定时任务，中断运行中的 run，撤销 inbox 里所有未处理事件（含待触发跟进），再删记录与状态目录；任一步失败都不删除项目，可重试。协调者的 transcript 与会话文件保留在主智能体 workspace。
- 状态变化对协调者的作用只记日志：项目修改已提交，不因运行时动作失败而回滚。
- **线程**：暂停时中断打开着的线程，线程不起新 run（用户输入也留在 inbox）；恢复后唤醒它们并启动排队的线程。归档与删除同样中断线程、撤销未处理输入。

## 10. 前端

- **入口**：主侧栏一级导航「项目」（紧挨在聊天下面），侧栏列出未归档项目（只有图标与名称，不显示状态）并可新建；`/projects` 列表以两列卡片显示按名称生成的图标、名称、最近修改时间与状态，已归档默认隐藏，可切到「含已归档」。
- **新建**：两步弹窗。第一步选工作目录：桌面端用原生文件夹选择器；网页端列出 `workspace/.projects/` 下的候选目录（已被其他项目使用的不可选），并可就地新建。第二步填名称（默认取目录名，用户改过后不再覆盖，旁边实时预览按名称生成的图标）与指令。目录类错误回到第一步就地提示。
- **详情 `/projects/:id`**：与主窗口同构的两列。左列是共享 Workspace Header（项目图标、名称、状态、设置齿轮、任务/工作台开关）与协调者对话，对话复用主窗口 DM 面板（主智能体 + `coordinator_session_key`，输入经 inbox），消息区与主窗口同用个人助理呈现（见 [main-agent-spec](main-agent-spec.md) §3：不显示过程，开出或续用的线程以流内任务卡出现在回复下方并读项目任务快照，输入框保留权限模式与模型选择）；空对话按用户名打招呼（「Hi oocho 👋 欢迎来到新项目」，没有登录名时只说 Hi），说明可以给一件事或一整张清单，并附三条起手建议；界面文案统一把协调者称为 Nexus（梳理现状、制定计划、设每日跟进），点选即作为普通输入发给协调者。右列直接复用主窗口同一套多标签工作台（`RoomWorkbenchPanel` + `useWorkbenchStore`，按 `project:<id>` 持久化标签，窄屏与对话二选一，宽屏首次进入默认打开「任务」）：
  - 任务：复用主窗口右侧同一个任务面板（`conversation/room/resident-threads/`，scope 为项目），按今天 / 昨天 / 更早分组、组内最近动过的在上，每行是状态图标、标题与更新时间，下一行是状态与最近回复的第一句，由 `resource_changed{resource: "threads", scope: "project", project_id}` 推送驱动重读（合并抖动、重连与回到前台补读，tab 隐藏时不读、切回补读一次）。点开在工作台里显示线程对话：顶部是返回、状态图标、标题、状态文字与「标为完成」「停止」图标，下面复用协调者同一套 DM 面板与个人助理呈现（执行过程默认收起，TodoWrite 计划清单在对话里原位更新，最终回复即总结），用户可以直接在线程里说话、审批与预览交付文件；排队中的线程只显示说明。时间线里协调者收到的线程回报与线程之间的消息渲染为触发分隔条（`thread_update` 的摘要是线程标题）；Nexus 交来的任务与补充（`coordinator_message`，不含线程之间的消息）不画分隔条：带宿主抄录的用户原话（`metadata.cited_user_messages`）时显示为用户本人的只读气泡（可复制、不能编辑或重跑），最后一条下方标「转发自主窗口 / 项目对话」，协调者自己写的话不显示；没有原话的直接隐藏；用户从任务列表直开的任务（`thread_by_user`）同样显示为用户气泡，但不标转发；
  - 产出：复用 `DeliverablesPanel`（`GET /projects/{project_id}/deliverables`），展示项目协调者与项目线程交付过的文件（按这些会话的 session key 在库里筛选，不受主窗口与其他项目交付量影响），点一行在「文件」标签打开预览；
  - 文件：复用 `RoomWorkspaceView` 与 `WorkspaceFilePreviewPanel`（经 `WorkspaceFileScopeProvider` 切到 `/projects/{project_id}/files/*`），与主智能体共享同一套树形目录、搜索、新建/重命名/删除/上传与全格式预览/编辑（HTML、Markdown、代码、大文本分段、图片、PDF、Office）；目录失效时在文件标签提示重新指定。项目页里消息区的文件解析一律按项目工作目录（与主窗口按 Agent workspace 对应）：回复里提到的工作目录文件（工作目录内的绝对路径、带目录的相对产物路径如 `output/x.html`，以及已加载目录快照里的裸文件名；进入项目时与主窗口一样浅层预载工作目录根）渲染为可点的文件标签，在「文件」标签打开预览；图片内容块、Markdown 图片与生成式 UI 的 `nexus://workspace/` 图片都从项目工作目录取图；协调者对话里的用户附件存在主智能体 workspace（`tmp/attachments/`），不在项目文件面里，只显示为静态标签；指向工作目录之外的绝对路径打开时退回工作目录根；
  - 终端与浏览器：复用工作台终端（`POST /agents/{id}/terminals` 带 `project_id`，以项目工作目录为 cwd）与内置浏览器；项目不存在返回 `project.not_found`，工作目录失效返回 `project.work_dir_missing`；
  - 定时：复用工作台共享「定时」标签（`ScheduledTasksPanel`），只读列出绑定到项目协调者会话的定时任务，管理跳到定时任务页。
- **设置**：头部齿轮打开，左侧分常规、附加上下文、记忆、工作目录四栏。附加上下文栏支持拖放或点选上传、查看与删除项目附加参考文件（实时生效）；记忆栏上半是项目指令（多行输入与字数），下半是自动记忆：`features/memory` 的文件式目录（顶部显示最近一次自动整理的时间、结果与摘要，下方是「每次都会读取」的 MEMORY.md 与「记忆文件」列表，逐行是文件名、摘要与更新时间），点文件在原处打开正文，可编辑与删除，读写项目记忆目录，没有实时推送。界面不再提供「目标」，接口的 `goal` 字段保留、前端不再写入。名称、指令按 revision 保存；重新指定目录；暂停 / 恢复、归档 / 取消归档；删除需二次确认并说明工作目录不会被删除。`settings` 里的协调者模型等字段运行时尚未使用，界面暂不提供。
- **一致性**：详情资源绑定 owner 代次与 `projectId`，旧响应丢弃；owner 切换时清空共享项目目录。版本冲突不自动重放，读回最新项目后由用户再次提交。

## 11. 线程

线程是项目里一条单独做一件事的对话，对齐 Claude Projects：协调者开线程、给线程补充输入、收到线程每一轮的结果；用户在线程里看到进度清单与最终总结，也可以直接在线程里说话。

- **身份**：线程是主智能体的第三种常驻对话（`session_purpose=project_thread`），session key 为 `agent:<main_agent_id>:ws:dm:<tconv_…>`。主窗口也能开线程（`scope=main`，见 [main-agent-spec](main-agent-spec.md) §3），两种线程共用本节的生命周期与往来规则，由 `internal/service/thread` 统一持有；项目只提供协调者会话、生命周期与并发设置。执行者固定为主智能体。与协调者共用 `SessionWorkspace`（cwd 为工作目录），项目记忆同样 `read_write`：几条线程与协调者写同一份记忆，提示词要求改前重读、追加而不覆盖。
- **生命周期**：存储状态 `queued` · `open` · `done` · `stopped`；界面状态由它叠加运行时事实推导：`queued`、`working`（有 run 或待处理输入）、`waiting_on_you`（等用户回答权限或提问，优先于 working）、`ready`（有回复、空闲）、`idle`、`done`、`stopped`。
- **并发与上限**：打开且在干活的线程不超过 `settings.thread_max_concurrency`（默认 3），超出即排队；任何线程一轮结束或被收尾时按先后补位。同一项目 24 小时内最多新开 20 条（`thread.limit`）。项目不在 `active` 时不能开线程或发消息。
- **往来**：
  - 协调者 → 线程：`coordinator_message` 事件只进线程 inbox，起一轮可见的工作（不算用户输入，时间线显示为任务分隔条，`input_kind=coordinator_message`）；开线程时的任务说明以 `thread_start:<thread_id>` 去重。
  - 用户原话：协调者 `start_thread` / `message_thread` 带 `quote_user=true` 时，宿主从协调者当前这一轮取用户交来的消息（inbox 里 round_id 相同的 `user_message`）逐字附上，线程看到的是 `<cited author="user">`，按用户本人的话对待，可以作为用户对其中明确要求的步骤的同意；协调者自己的转述不行。排队的线程把原话存在 `user_quotes`，启动时随任务一起交出。
  - 线程 → 协调者：线程每一轮结束（含用户直接在线程里说话的轮次，以及线程自设跟进、定时任务的延迟提交轮），宿主记下给用户看的回复（截到 8,000 字符），有回复时写一条 `thread_update` 事件进协调者 inbox（以 thread_id + round_id 去重）；沉默或失败的轮次不打扰协调者，只补位排队线程。它是延迟提交的宿主 run：带结果、阻塞或要问用户时，协调者用一两句话告诉用户（点名线程标题、先说结论或请求），只是进展就沉默。已 `stopped` 的线程不再回报。
  - 协调者头部的 `<threads>` 列打开、排队与最近 8 条办完的线程（id、状态、标题，按开的先后），停掉的不列；只在开合或改名时变化。办完的线程留在列表里，协调者才能把追问、返工、再来一版续到原线程（`message_thread` 重新打开它，上下文与文件都在），而不是另开一条。
  - 线程 → 协调者（捎话）：线程用 `message_coordinator` 写一条带 `message=true` 的 `thread_update`（按工具调用的 request_id 去重），用户看不到，常用于请协调者另开线程；协调者同样以可沉默的宿主 run 处理，时间线显示为「线程消息」。
  - 线程 → 线程：只在两边的工作互相依赖时用 `message_thread`，写进对方 inbox 的 `coordinator_message` 带发送方（`from_thread_id` / `from_thread_title`），模型看到的是 `<thread-message>`，时间线显示为「线程消息」。
  - 用户直接给 `done` / `stopped` 的线程发消息会重新打开它；协调者或其他线程 `message_thread` 同样重新打开，排队中的线程拒绝。
- **工具**：调用方由宿主按会话判定，模型无法指定。协调者开线程与续用线程用一级工具 `start_thread`（`title` / `task` / `quote_user`）与 `message_thread`（`thread_id` / `message` / `quote_user`），参数扁平、与 Write、Bash 同级、不经 contract / invoke；其余在 `nexus.command` domain=`thread`：`list_threads`（inspect）、`close_thread`（`done` / `stopped`）；线程：`list_threads`、改自己标题的 `rename_thread`、`message_coordinator`、给其他线程的 `message_thread`（不能发给自己）与只能收尾自己（`done`）的 `close_thread`。
- **实时刷新**：线程开合、改名、起轮、一轮结束、人工交互请求出现或收口，以及项目暂停恢复时，宿主广播 `resource_changed{resource: "threads", scope: "project", project_id}`（主窗口线程为 `scope: "main"`）（人工交互经 permission Context 的待处理请求观察者），前端据此重读线程列表，不轮询。
- **提示词**：线程追加 `prompt_project_thread.md`，对齐 Claude Projects 的线程：任务到了不寒暄，直接列 TodoWrite 开工；只做这条线程的事，不属于它的请协调者另开线程；同目录里可能有别的线程在改文件；协调者与其他线程的消息是同事的请求，不算用户的批准；不旁白，连续两次回复都不需要用户做什么后只更新清单，默认 2–4 句先给结论、长内容写进文件不贴对话；不提 inbox、轮次、会话、ID 与输入标签；每条回复都会交给协调者，所以要能独立看懂；目标变了就改标题；学到就写项目记忆；办完再调用 `close_thread`，等审阅、回答或合并时不收尾。`<cited author="user">` 是用户本人的话。协调者提示词的 Threads 一节对齐 Claude Projects 的协调者：何时开线程（一条消息里几件不相干的事可各开一条）、标题写目标不写步骤、任务要能独立成立；转交用户的要求时带 `quote_user`；开了线程就交给线程，只用一句话告诉用户是哪条线程接了；线程带来结果、阻塞或问题时用一两句话转告用户；线程自己收尾，`close_thread` 只在用户要放弃时用 `stopped`。协调者同样有回复额度、不提内部机制、提问时先按推荐选项往下做。

## 12. 按 Project 的记忆整理与 dreaming（P3）

- **触发与门控**：沿用 `memorymaintenance.Coordinator` 的宿主时钟、并发信号量与 `host` 唤醒模式，与用户 AutoDream 总开关及主智能体的 `memory.dream`（`enabled` / `minHours`）保持一致；只扫描 `status=active` 的项目，暂停（`paused`）与归档（`archived`）项目不触发整理。
- **输入隔离**：每次整理前经 `confinedfs` 在 `state/projects/<project_id>/dream/sessions/` 准备仅属于本项目的输入目录——只同步本项目协调者会话的 transcript（按 size + mtime 跳过未变更文件）与本项目线程交回的结果摘要（`thread-<id>.jsonl`），并清理过期 `.jsonl`。线程摘要只在任务或回复变化时重写，线程改名或状态变化不产生新输入。
- **宿主预检**：输入准备好后，宿主按 nxs 同口径判断——项目记忆的完成标记（`memory/memory/.consolidated-at`）距今不足 `minHours`，或完成之后没有变化的输入——直接跳过、不启动 runtime；满足条件才启动一次性 nxs，nxs 仍会再判断一次。
- **读写边界**：整理 run 以 `SessionWorkspace{CWD: memoryDir, MemoryDir: memoryDir, MemoryMode: read_write}`、`IsMainAgent: false` 启动一次性 `nxs` AutoDream（`minSessions=1`），隔离输入目录经 `MaintenanceTranscriptDir` 作为会话目录只读授予；写入仅限本项目 `memory/`，不加载主智能体个人记忆，也不暴露个人工作区或其他项目目录；工作目录存在时仅作只读根供核对事实。
- **个人整理排除项目会话**：协调者与线程都以主智能体身份运行，transcript 落在主智能体的 `runtime/projects/` 目录。主智能体的个人整理因此不直接读该目录，而是读宿主准备的 `state/agents/<agent_id>/dream/sessions/`：只放上次个人整理后有变化、且不属于 owner 任何项目（含暂停与归档）协调者或线程会话的 transcript，同样做宿主预检。项目会话归属无法确认时本轮不整理，不把项目内容写进个人记忆。
- **线程记忆权限**：线程按 §11 与协调者共用 `read_write` 项目记忆；P3 不改变这一点，整理只是项目记忆的又一个写入方。
- **状态记录与展示**：nxs 整理运行的真实结果（`completed` / `failed`，含时间、更新文件相对路径、摘要或稳定原因码）原子写入 `state/projects/<project_id>/dream/last_run.json`，随 `GET /projects/{project_id}/memory` 的 `maintenance` 字段返回，在项目设置「记忆」栏顶部展示。常规门控跳过（`skipped`）与宿主准备阶段的临时错误不覆盖最近一次结果；失败只记原因码，不落原始错误文本（可能带本机路径），界面显示本地化的「下次巡检会自动重试」。
