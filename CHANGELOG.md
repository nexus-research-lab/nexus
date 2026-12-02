# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- 智能体现在可以使用桌面 App 工作台里的内置浏览器：`browser` 工具新增 `target` 参数，`workbench`（默认，桌面 App）驱动工作台内置浏览器，`extension` 驱动用户自己的 Chrome 扩展。智能体导航时会在当前聊天的工作台打开一个专属浏览器标签，用户能实时看到它在操作的页面；切到别的标签或收起工作台后页面继续保活，关闭标签才回收。支持导航、前进后退、页面状态、真实点击与键盘输入、滚动、等待、正文提取、执行脚本、控制台和视口截图；需要登录态、下载上传、网络调试或完整 CDP 时改用 `extension`。所选浏览器不可用时直接报错并让智能体先询问用户，绝不悄悄换到另一个浏览器。工具描述实时标出两个浏览器是否已连接。

### Changed

- 浏览器工具改为代码模式：`browser` 只剩 `code`、`target`、`timeout_ms` 三个参数，智能体写 JavaScript 驱动浏览器，不再从几十个固定动作里挑。代码在每个浏览器会话一个的持久运行时里执行，变量跨调用保留，一次调用可以连续导航、点击、输入并用循环和条件处理结果；`state()` 列出可见元素的 `[id]`（新出现的元素带 `*`），点击和输入按 id 进行，目标被弹层挡住或已离开页面时直接报错而不是点到别处；每个动作输出一行结果，动作之后会自动附上最新页面状态，长页面用 `text()` 取全文。页面读取脚本运行在与网页隔离的脚本世界里，不会和网页自己的 JS 互相干扰。点击、按键和文字输入全部改为真实输入：工作台浏览器在 macOS 用原生鼠标/键盘事件（窗格隐藏时也有效，点击后不抢走主界面焦点），在 Windows 用 WebView2 的 CDP 输入；Chrome 扩展继续用 CDP 输入。扩展专属能力（标签页管理、交付标签、下载上传、PDF、网络、控制台、对话框、剪贴板等）通过 `chrome(action, params)` 调用，工作台浏览器提供 `logs()` 与 `close()`。Chrome 扩展升级到 0.9.0（宿主协议 7，新增隔离脚本世界执行），工作台浏览器宿主协议升级到 2；旧版扩展需要在扩展管理页重新加载。原先的动作 schema、AX 快照与 `batch` 合并调用已移除。
- Chrome 有多个配置（profile）时，每个配置里的 Nexus Browser 扩展都能同时连上 Nexus，不再互相挤掉、反复断开重连，也不会因为另一个配置重连而清空当前会话的标签页。智能体默认使用你最近在用的那个配置，已打开或接管的标签页固定在所在配置；需要指定时可在对话里说明，智能体用 `chrome('use_profile', …)` 切换、`chrome('profiles')` 查看。扩展弹窗「高级设置」可以给配置起名（如「工作」「个人」），设置页在连接多个配置时列出全部名称并标出最近在用的那个。扩展同时清理掉代码模式之后不再使用的快照、正文提取、元素等待、selector 点击与表单操作等旧代码（`background.js` 约减 560 行），真实输入收口为坐标级的点击、悬停、拖拽、文本插入与按键；拖拽和悬停可配合新增的 `point(id)` 按元素编号取坐标。
- 桌面更新提示精简：标题直接写「Nexus x.y.z 已发布」，正文只留当前版本一行和更新内容，按钮只剩「更新 / 稍后」（无法应用内更新时为「前往下载 / 稍后」）；下载完成后提示「重启 Nexus 即可完成更新」。选「稍后」不再丢弃已校验的更新包，点一下侧栏的更新条即可直接安装。失败提示也缩成一句话。侧栏目录底部新增与头像同行的更新条：底面是一小片与品牌栏同源的天空（跟随当前天空变体，贴底露出云团），左侧「新版本 x.y.z」，右侧玻璃胶囊「更新」，下载好后变为「x.y.z 已就绪 · 重启」；关闭天空时为中性卡片。头像上的小点和账号菜单里的更新项随之移除。
- 桌面/Web 聊天界面的阅读列收窄：消息正文最大宽度从约 820px 降到约 708px，输入框从约 832px 降到 720px，两者左缘仍对齐、居中显示，超宽屏不再拉出过长的行；窄窗与手机布局不变。
- Composer 发送按钮去掉方形底，改为黑色回车箭头（空输入时变灰），停止改为黑色实心方块。
- 打开工作台或子线程时不再按窗口宽度 ≤1440px 一刀切收起左侧栏：先按左侧栏保持展开计算聊天栏剩余宽度，只有低于 440px 才收起。
- 工作台终端「发送到聊天」「发送最近输出」不再把整段 ```text 代码块塞进输入框：改为输入框顶部的单行引用条（回复图标 + 引号摘要，超出省略，可点 × 移除），发送时才以代码块附在正文之后，可只发引用；按钮图标同步换成空心回复箭头。
- macOS 桌面 App 右上角的工作台开关往右挪，中心对准窗口圆角的圆心，与左上角红绿灯对称；会话顶栏和工作台顶栏的右上角按钮都按同一位置对齐。
- 桌面内置浏览器工具栏去掉含义不清的垃圾桶按钮（清除隔离站点数据）：macOS 本就不保留站点数据，破坏性动作不再常驻工具栏。工具栏按钮的悬停提示原本向下弹出，会被盖在网页内容上方的原生浏览器视图挡住；现在提示落进原生视图区域时自动改为向上弹出，其他靠近内置浏览器的提示同样适用。
- 输入框聚焦不再出现蓝色描边或光晕：地址栏、搜索框、对话输入框、弹窗输入、源码编辑与问答卡的自定义回答聚焦时保持原样，只靠光标表示焦点；按钮、链接、选择器和勾选框的键盘焦点环不变。新增静态检查，防止样式里再给文本输入加聚焦激活态。
- 精简智能体默认提示词，让智能体少说多做：主智能体与普通 Agent 基础提示新增「Working Style」（直接动手、结果先行、不寒暄、不复述请求、不预告步骤、不复盘工具输出、不在结尾追问“还需要什么”，长任务只在有实质进展/阻塞/需决策时发言）；去掉“像真人一样有情绪、幽默”等鼓励铺陈的人设措辞，情绪态只影响语气且不得拉长回复；新用户 `USER.md` 初始化模板改为有任务先干活、仅在用户只打招呼时一次性询问资料；普通 Agent 的 `AGENTS.md` 默认模板补一条简洁回复要求。主智能体提示进一步按前台主控结构重排为「身份与语气 / 前台规则 / 确认策略 / 输出」：像朋友发消息一样简短口语、不说客服话术；不向用户暴露子代理、触发器、工具名、原始 ID 与报错堆栈，失败用一句人话说明；结果未返回前不脑补；只读和轻量操作直接按默认值办，破坏性或外发操作先展示目标和内容并等明确同意。两份提示整体压缩（主智能体 5.6KB→3.9KB，普通 Agent 3.2KB→2.1KB），身份、交付、路由、配置与安全等功能约束不变。
- 工作台终端支持让智能体感知输出（仅桌面 App）：在单一 `nexus` MCP 下新增严格只读的 `read_terminal` 工具（与终端 HTTP/WS 路由共用 `DesktopHostAllowed` 本机桌面宿主门禁，绑定不可变 owner 与当前 Agent 身份，开启隔离/桌面沙箱时 fail closed，服务端自动剥离 ANSI/OSC/CSI K/回车进度条与退格控制序列并按行数与字节预算截取尾部纯文本）；前端终端工具条在未手动框选文本时额外提供「发送最近输出」一键按钮，直接从 `xterm.js` 活动缓冲区提取末尾可读内容附入聊天输入框。
- 进一步精简 runtime 子进程环境变量并升级 `nexus-agent-sdk-bridge`（含 `SetEffort` 与连接生命周期/参数加固）：将 `NEXUS_RUNTIME_USER_ID` 与 `NEXUS_RUNTIME_PROVIDER` 改为宿主进程内上下文传递（透传前防御性剥离）；`NEXUS_RUNTIME_SCOPE_MODE` 仅在主智能体授权 `nexusctl` 时下发；按当前操作系统与 runtime 类型仅投影必需目录变量（Unix `nxs` 仅保留 `HOME` / `TMPDIR` / `NEXUS_CONFIG_DIR`，Windows 保留 `HOME` / `USERPROFILE` / `APPDATA` / `LOCALAPPDATA` / `TEMP` / `TMP` / `NEXUS_CONFIG_DIR` 并移除 `HOMEDRIVE` / `HOMEPATH` 以防 Git for Windows 回落宿主 `.gitconfig`，`CLAUDE_CONFIG_DIR` 仅下发给 Claude），可由 `HOME`/`CWD` 推导的 `XDG_*`、`WORKSPACE_PATH`、`NEXUS_MEMORY_DIR`、旧版 `CACHE_FILE_DIR`/`LOG_PATH`/`NEXUS_NXS_RUNTIME_CACHE_DIR` 以及冗余的 `ANTHROPIC_MODEL`/`OPENAI_MODEL`/`NEXUS_OPENAI_PROTOCOL`（改为 `NEXUS_API_PROVIDER=responses`）全部交由 `Options.UnsetEnv` 清理；典型 Unix `nxs` 会话 `Options.Env` 收敛至 7 项（Windows 11 项）。
- 输入框里的 Slash 指令（如 `/browser`）和 @ 提及不再包一层底色描边框，改为随正文排版的主色文字，指令前导 `/` 稍淡；消息里的指令和 @ 智能体也同样去掉底框，只保留头像、主色名称和原位状态。
- 升级 `nexus-agent-sdk-bridge` 并收口 runtime 启动环境变量：保持默认继承策略（对齐 Claude Agent SDK，保留用户开发工具链如 `JAVA_HOME`、`GOPATH`、`NVM_DIR`、`DISPLAY` 等），将原 ~86 项宿主凭据与内部隔离空值占位（`KEY=""`）以及未配置的视觉/WebSearch/CLI 键全部改为经 `Options.UnsetEnv` 真正移除并拦截 `ExtraEnv` 覆写；将 `nxs` 非敏感行为参数（模型能力与上下文窗口、后台/子智能体模型、自动压缩阈值、提示词缓存、自动记忆/AutoDream 开关与唤醒模式、工作区指令文件、ToolSearch、宿主子智能体控制、非敏感 WebSearch 配置与单会话诊断）统一迁移至 `initialize.runtime_config`（`runtime_config_v1`），同时将其与 `UnsetEnv`/`EnvInheritance` 纳入进程策略指纹确保热复用时准确替换。
- 智能体提问卡改版并收紧：问题本身作为卡片标题，和智能体头像放在同一行；多题改为右上角「← 2/4 →」翻页，并新增收起和跳过（×）按钮，收起后只留一行；底部只剩「或者直接输入回答」和「下一题/继续协作」。选项行距和字母标记缩小，卡片可用高度放宽，常见的四个带说明的选项不用滚动。
- 后端日志与 runtime 启动环境长期治理：`nexus-server` 启动后注册 `slog.SetDefault` 统一收口全局日志到 `logx`；`logx` 为默认复合值增加 1024 rune 截断护栏并在 `internal/infra/logx/doc.go` 固化长期日志规范；精简 DM/Room runtime `INFO` 启动摘要（不再每次重复展开 90+ `runtime_env_keys`，详表移入 `Debug`，热连接复用降为 `Debug`）；移除 8 处 `INFO` 日志中的用户输入明文 `content_preview`；修复 Room 单字母日志键与 DM round 结束丢失 `request_id` 的问题；将 WebSocket 收发、只读 `nexus.command`、Browser 命令阶段、在线团队分片确认与后台协调器启动/空闲回收等高频噪声降为 `Debug`；workspace 策略审计模式告警由 `Error` 降为 `Warn`。同步清理 Claude 侧 `NEXUS_VISION_*` 泄漏、nxs 不再注入 Claude 专用的 `ANTHROPIC_DEFAULT_*`，并移除无效的 `NEXUS_AGENT_RUNTIME*` / `NEXUS_ROOM_ID` / `NEXUS_ROOM_AGENT_ID` 环境变量。
- Provider 初始化向导的界面状态改由单一状态机管理：原先 27 个分散状态合并为一个可单测的状态转移表（打开重置、目录读取与恢复记录接续、编辑、失败和完成），并新增 11 条状态机测试；界面行为与恢复规则不变。
- 定时任务的 8 个写命令（运行、启停、权限决策与续跑、删除与确认停止、释放运行占用、重新投递）改走同一个命令模板：同任务互斥、切换账号后丢弃迟到结果、结果未知时禁止盲目重复提交等保护只维护一份，并新增覆盖这些行为的测试；界面行为不变。
- SQLite 主库（`nexus.db`）默认启用 `WAL` 日志模式，并保持 `synchronous=FULL`（每次提交落盘，断电后已提交的数据不会回滚）：Windows 下连续写事务约快 4.5 倍、点查约快 6.5 倍、冷启动迁移约快 1.8 倍。需要更快写入且能接受断电回滚最近提交时，可在 `DATABASE_URL` 中传入 `_pragma=synchronous(NORMAL)`；恢复原 `DELETE` 日志模式需传入 `_pragma=journal_mode(DELETE)`。
- 前端依赖门禁补齐盲区：共享层不再依赖历史 `lib/`、`config/` 与手写协议类型（存量 19 处清零，纯工具迁入 `shared/`，引导 Tour 迁入 `features/onboarding/tour`），新增生产模块循环依赖检查并拆除现有两处文件环。
- 工作图前端按职责拆分：2,467 行的布局文件拆为编排入口加 8 个阶段模块（常量、路径原语、归属、主层排序、子图端口、寻路、普通边、控制边），函数体逐字不变；2,080 行的画布拆出白板视口交互 Hook（缩放、平移、键盘/滚轮/捏合手势）、节点/边检查器和共享文案，画布组件从 1,277 行降到约 770 行。界面行为不变，并补充视口缩放与空格拖拽的交互测试。
- 单聊 Todo 不再先由聊天面板上报到页面状态、再穿过 6 层组件传回同一面板：面板直接使用自己从消息派生的 Todo，切换会话时不再短暂显示上一会话的待办；群聊不再向页面上报无人读取的 Todo；嵌入式工作图编辑器的面板模型改为一次投影，不再在返回后原地改写。
- 权限确认与智能体提问不再替换输入框：确认卡改为叠在输入框上方，输入框、待发送队列和停止按钮一直可用，卡住或出错时仍能输入、排队或停止。确认卡出现时不再抢走正在输入的焦点，答完后焦点回到输入框。
- 前端移除从未生效的消息内权限确认链路：工具块里的允许/拒绝按钮、范围选择与沿消息、Thread、Room/DM 投影逐层透传的权限响应回调全部删除（净减 500 多行），权限确认只保留 Composer 一处入口；消息内待确认工具仍显示静态等待提示，界面行为不变。
- 定时任务写命令与 Composer Session 设置的纯反馈/投影函数移出 Hook 文件（`scheduled-task-command-feedback.ts`、`composer-session-settings-model.ts`），函数体逐字不变，行为不变。
- Provider 初始化向导前端按职责拆分：2,177 行的弹窗文件拆出 6 个场景视图（`provider-setup-scenes.tsx`）与纯流程/写前恢复记录辅助（`provider-setup-flow.ts`），函数体逐字不变，界面与恢复行为不变。
- 单聊与群聊的消息流改用同一套列表外壳：虚拟滚动、阅读位置保持、轮次跳转与底部锚点只维护一份，两边滚动行为保持一致。
- 前端收拢重复的异步读取防过期逻辑：固定 Connector 与自定义 MCP 的工具目录、记忆页与子智能体面板的作用域状态、WorkGraph 历史目录与历史详情各自改用同一份读取边界；子智能体面板的实时刷新改用共享的事件刷新协调器，同一时刻最多一次读取，读取期间的新变化会再补读一次。
- 常规设置与主动跟进的保存/对账改用同一套请求栅栏（单飞、最新请求与账号切换失效），并补齐两者的保存、冲突、结果未知与账号切换行为测试；界面行为不变。
- 工作台新增内置浏览器（Browser）：采用双引擎设计——桌面端通过 `DesktopBridge` 驱动与主窗口会话/cookie 严格隔离的原生子窗格（macOS 独立非持久 `WKWebsiteDataStore.nonPersistent()` 的子 `WKWebView` + Windows 独立 `WebView2/workbench-browser` 目录的子 `WebView2CompositionControl`，支持 `ResizeObserver` 视口矩形同步、React 弹窗遮挡自动隐藏及隔离站点数据清除），Web 端或旧版桌面宿主平滑回落到带独立导航栈的安全 `<iframe>` 预览（仅允许 `http://`/`https://`，与 Nexus 同源的地址以不透明源加载以免读取登录态，内置常用 `localhost` 快捷入口、后退/前进/刷新、复制链接与系统浏览器打开）。
- 工作台新增交互式终端（Terminal），只在桌面 App 提供：网页端不显示终端入口与 `⌘J` 快捷键、不恢复以前保存的终端标签，后端只在本机桌面宿主条件同时成立时（`NEXUS_APP_MODE=desktop`、监听 loopback、带桌面会话 token）挂载终端接口，公网或容器部署误设 `NEXUS_APP_MODE=desktop` 也不会暴露终端（在服务器上开 Shell 既不安全，体验也不如本机）。后端新增绑定 Agent 工作区与 owner 隔离的 PTY 终端服务（Unix `creack/pty` 按进程组回收、Windows ConPTY + Job Object 回收、256 KiB 环形缓冲用于折叠恢复与重连回放、单 owner 上限 6 个；workspace 隔离为 `audit`/`enforce` 或开启桌面沙箱时显式返回 `terminal.sandbox_unavailable`，终端环境只继承白名单变量）及 `/agents/{agent_id}/terminals`、`/ws/terminals/{terminal_id}` 二进制流接口；前端按需懒加载 `@xterm/xterm`（适配浅色/暗色/雨天三主题、输出搜索、点击本地链接直开工作台浏览器、选中输出一键发往聊天输入框，收起工作台保活、刷新页面或切换 Room 后重新挂接原 PTY、断线自动重连、关闭标签自动回收 PTY 进程）。
- 工作区文件浏览器全栈性能重构与源码编辑器升级：后端新增按目录懒加载（`/workspace/tree`）、有界剪枝搜索（`/workspace/search`）与批量存在性检查（`/workspace/stat`），搜索与监听的递归遍历跳过依赖和产物目录（`vendor`/`target`/`.venv`/`Pods`/`.gradle` 等，仍可手动展开浏览），并重写工作区实时监听器（订阅建连不再持有全局锁全仓扫描或将整仓正文预读入内存，改为异步有界监听 + 200ms 增量节流 + `dir_changed` 父目录增量刷新）；前端改用按目录缓存与 `@tanstack/react-virtual` 扁平虚拟树、单实例上提菜单、防抖快速筛选、owner-scoped 20 文件 / 8 MiB 正文 LRU 缓存，并将源码预览与编辑升级为按语言分片懒加载的 CodeMirror 6（支持视口虚拟化、行号、语法高亮与 `Mod+F` 搜索）。
- 聊天窗口右侧改造为多标签工作台并移除聊天内「Agent 简介」：工作台是与聊天并排、顶到窗口顶部的整高列，标签栏与会话顶栏同处一行，右上角固定一个工作台开关；标签栏的「+」直接弹出 文件 / 终端（仅桌面 App）/ 浏览器 菜单，空工作台提供 Omnibox（搜工作区文件或输入地址）与快捷键启动列表（`⌘\` / `⇧⌘F` / `⌘J` / `⇧⌘B`）、展开至 72% 宽幅以及收起保活；点击单聊头像或移动菜单入口跳转至联系人详情页，工作区文件浏览器同步开放 `AGENTS.md` 查看与编辑。工作图标签不再单独占一行标题栏：标题与历史切换、状态和「保存为草图」并入画布工具栏同一行。主侧栏的收起/展开按钮改用与工作台开关对称的无箭头面板图标。
- 首页侧栏会话摘要改为纯文本，不再在首页加载后后台下载 Markdown 与公式渲染分块（约 438 KB）；配对页不再整份加载中文能力文案；在网络较慢时点击「新建智能体」，按钮会立即显示加载状态，头像素材到达后自动打开弹窗。
- 前端收拢重复的浏览器与交互原语：四个锚定浮层（头像选择、定时任务目标、配对会话、保存详情）共用同一 Tab 退出逻辑；下载、复制、输入法判断、日期/数字的语言区域与一次性重载哨兵都改用唯一的共享入口；组织邀请与工作图删除的防重复提交改用共享命令锁；常规设置与主动跟进的保存恢复提示共用同一视图。
- 网页首屏加载更快：应用启动不再下载全部中英文翻译（只预载当前语言，切换语言时再下载另一份），组合头像素材、侧栏摘要与设置预览用的 Markdown/公式渲染器、聊天页右侧的工作图/工作区/简介/子智能体面板和消息里工作图对照画布都改为首次用到时再加载。打开首页需要的脚本从约 2.7 MB（gzip 约 800 KB）降到约 0.9 MB（gzip 约 300 KB），聊天页从约 3.7 MB（gzip 约 1.1 MB）降到约 2.1 MB（gzip 约 660 KB）。组合头像加载完成前保持空白头像框，不先闪现姓名缩写。
- 前端清理零生产引用的代码与资源：移除只在开发用组件画廊中出现的 Lottie 播放器（连带 `@lottiefiles/dotlottie-react` 依赖与 3 个 `.lottie` 文件）、Hero 文字动效与目录虚线创建按钮，未被引用的吉祥物与贴纸图片（约 1.1 MB），10 个无人使用的 CSS 类与 20 个 CSS 变量；合并重复的公式块样式（保留当前生效的 0.125em 上下留白），并修正失效的构建、lint 与文档配置。
- 智能体提问的多选题里，连续勾选的选项不再糊成一整块：行间留 2px 缝；已选中的行悬停时保持选中底色。
- 智能体提问再收紧：顶行只留智能体头像和名字，步骤条挪到同一行右侧；去掉底部状态提示，「或者直接输入回答」移到按钮行左侧；选项行距与字母标记缩小。修复悬停已勾选的多选项时勾选框变灰。
- 侧栏头像上的会话状态圆点再缩小到 6px。
- 智能体提问（AskUserQuestion）改版：多个问题一次只显示一题，顶部步骤条标出已答的题，单选题选完自动进入下一题，可以退回上一题；选项改用 A/B/C 字母标记，说明换到第二行，行间加分隔线；「(推荐)」后缀显示成推荐标记；「自己输入回答」平时收成一行入口，点开才出现输入框。
- 侧栏头像与首页「正在进行」行尾的会话状态圆点缩小一号（头像上 10px → 8px，行尾 8px → 6px）；工作中改为绿色，等你回复（本轮已完成）保持品牌蓝。

### Fixed

- 修复桌面 App 长时间开着时收不到新版本提示的问题：后台 4 小时复查以前发现新版本只在头像上亮一个小点、从不弹窗，现在自动检查发现新版本都会提示，同一版本点「稍后」后 24 小时内不再打扰。检查失败（开机时网络未就绪、GitHub API 匿名限流等）不再要等满 4 小时，改为 2/5/15/30/60 分钟退避重试；API 不可用时改读发布流程上传的 `nexus-release.json` 快照（新增发布步骤）。睡眠唤醒后也会及时补检查。macOS 与 Windows 同步。
- 修复工作台标签切换、面板收起或窗口转入后台时，隐藏保活的 HTML 文件预览 `<iframe>` 与内置浏览器回退 `<iframe>` 仍在后台持续运行 `requestAnimationFrame`/动画导致 WebKit GPU 占用偏高的问题：新增 `SurfaceVisibilityProvider` 联动面板可见态与 `document.visibilityState`，隐藏时自动卸载 `<iframe>`、重新可见时从内存状态即时恢复。
- 修复对话底部栏在回合运行期间切换会话权限模式（如从「请求批准」切到「帮我批准」）后仅落盘未热同步到正在运行的 runtime、导致当前回合仍持续弹人工确认框的问题：`PUT /sessions/{session_key}/runtime-settings` 现会在权限模式变更时通过 `SetPermissionModeForSession` 即时同步至存活中的 DM / Room runtime（清空覆盖时同步回落到 Agent 默认模式，跨桌面沙箱边界时按已有策略安全收口旧 runtime）。
- 修复符号链接 / Windows NTFS Junction 在 `PUT /workspace/file`、`POST /workspace/entry` 与文件上传路径上返回 HTTP 500 而非 `400` 的问题（统一将 `confinedfs` 路径越界/符号链接错误与非普通文件目标映射为 400）；修复 CodeMirror 源码预览/编辑器的 sticky 行号栏透明底导致大文件长行横向滚动时正文穿透重叠在行号上的显示瑕疵。
- 修复 macOS 及通用桌面工作台（终端 / 浏览器 / 文件）稳定性与性能问题：终端后端将订阅推送改为 512 KiB 字节上限的批量合并队列，消除高频突发输出（如 `seq 1 5000`）触发 WebSocket `1013` 断连重连，关闭标签页前快照并回收会话内脱离进程组的后台任务（含 `nohup`），同步修复 macOS 默认 `/bin/zsh` 单测与补齐 Nerd Font Devicons Git 分支字形（`U+E725`）；工作台浏览器在 macOS 导航失败后保留真实失败 URL、清理数据后自动刷新并为错误横幅增加关闭按钮，非活动持久化标签页改为首次可见时再懒创建原生 `WKWebView` 且不再抹除原标题、隐藏标签页暂停 `MutationObserver` 监听，并修复桌面端 `vite` 资源路径使嵌套路由下按 `Cmd+R` 不再白屏；文件编辑器在编辑态按 `Cmd+F` 或操作 `.cm-search` 搜索栏时不再误触发失焦退出编辑，只读预览态开放 `tabindex="0"` 与容器级 `Cmd+F` 搜索，≥ 64 KiB 大体积纯文本改走 CodeMirror 视口虚拟化，同时关闭文件树虚拟滚动的 `useFlushSync` 消除 React 19 生命周期控制台报错。
- 修复 Windows 与桌面工作台（终端 / 浏览器 / 文件）多项阻塞与体验问题：修复 Windows ConPTY 环境变量块传给 `syscall.StringToUTF16` 触发 NUL panic（改用 `unicode/utf16` 逐项编码）及漏设 `STARTF_USESTDHANDLES` 导致 PowerShell 无交互输出；修复 Windows `BrowserPaneManager` 切到第 2 个浏览器标签时向 `WebView2CompositionControl` 写入 `0×0` 且用 `Visibility.Hidden` 导致 `Direct3D11CaptureFramePool.Recreate(0, 0)` 崩溃（改为 `Visibility.Collapsed` 且绝不置 0 宽高）；修复文件树在 React 19 批处理下进入虚拟滚动后点击未加载目录无法触发 `/workspace/tree`、空目录/仅含隐藏文件目录仍显示展开箭头、首开重复发两次 `/workspace/tree` 以及大目录 2,000 项截断无提示的问题；修复 Windows 下重命名/删除含 `fsnotify` 已监听子目录的文件夹报 HTTP 500（操作前先卸载该子树监听、完成后自动重挂）及直接访问符号链接/NTFS Junction 返回 HTTP 500 而非 `400` 的问题；修复原生浏览器遮挡新手引导与拖拽工作台分隔线丢失鼠标事件的问题，并为浅色主题终端调整 ANSI `white`/`brightWhite` 对比度及 `Ctrl+Shift+B` 空白浏览器标签自动聚焦地址栏。
- 修复工作台终端符号字体在 macOS `WKWebView` 中因 JS `new FontFace` 含空格家族名及粗体字重未匹配而仍显示缺字方块的问题：改为随终端懒加载分块引入标准 CSS `@font-face`（单标识符 `NexusNerdSymbols`，显式声明 400/700 字重与 `unicode-range`）并以私用区探测字符触发加载；同步将「发送最近输出」按钮图标更换为 `TextQuote`，并在提取终端输出发往聊天框时剥离私用区（PUA）提示符图标避免输入框出现乱码符号。
- 工作台终端不再因 `--font-mono` 中前置的 `monospace` 泛型截断回退链及缺少 Nerd Font 符号字体而把 Powerlevel10k / Starship / Oh My Zsh 等提示符图标渲染成缺字方块：现由 `terminal-font.ts` 拆解主等宽字体并将泛型移至末尾，按需在终端挂载时通过 `FontFace` 懒加载精简后的终端专用 MIT 符号子集 `SymbolsNerdFontMono-Terminal.woff2`（约 170 KB，覆盖 Powerlevel10k / Starship / eza / lsd / Powerline / Seti-UI / Octicons / OS 图标，不影响首屏），同时通过桌面桥接自动识别本机已安装的 Nerd Font / Powerline 字体并补齐系统符号、Emoji 与 CJK 回退，就绪后自动刷新终端字形缓存。
- Windows 桌面端在网页界面切换为英文后，原生标题栏菜单、托盘菜单与原生弹窗不再保持硬编码中文；现根据网页语言实时切换并持久化，首次启动未记录偏好时跟随系统界面语言。
- macOS 桌面端应用图标（`AppIcon.icns`）在 Dock 和 Finder 里不再比系统原生图标大一圈：导出脚本与生成的 `.icns` 现按 Apple macOS HIG 规范将主体居中内缩至 824×824/1024 安全区并附带柔和底阴影，同时保持母版 `AppIconSource.png` 满幅供 Windows `.ico` 与官网复用。
- Windows 桌面端切换到深色或雨天主题时，原生标题栏、应用菜单弹窗、`NexusDialogWindow` 对话框（如「关于」）与托盘右键菜单不再停留在浅色白底，而是跟随当前 Web 视觉主题同步更新并在启动时恢复。
- Windows 桌面正常使用期间不再频繁误报「系统内存紧张，请等待内存释放后重试」与内部 `context deadline exceeded`：内存准入改为直接遵守保留配置（默认 512 MiB，去掉隐藏的 15%/2 GiB 下限），Windows 单独按较小提交底线（上限 256 MiB）判断系统自动扩展分页文件余量，复用已连接的常驻会话续聊不再被内存准入阻塞，展示给用户的提示也收口掉内部超时细节。
- 收敛 Windows 桌面端与本地 sidecar 的常驻内存占用：Windows 窗口隐藏/最小化时切换 `CoreWebView2.MemoryUsageTargetLevel` 为 `Low` 并恢复系统遮挡回收能力；雨天主题装饰画布限制 DPR 上限（1.5）并在隐藏时释放离屏显存，并移除全屏弹窗遮罩、高不透明浮层/提示条与入场动画上非必要的 `backdrop-filter` / `filter: blur` 模糊层；桌面端 `nexus-server` 默认设置 128 MiB Go 内存软上限（尊重显式 `GOMEMLIMIT`），同时下调 SQLite 默认页缓存（主库 64 MiB → 16 MiB，历史库上限 8 MiB 并启用空闲连接回收）。
- 输入队列重试的幂等消息身份不再在被丢弃的渲染中被清空：切换会话的过渡渲染若被挂起，原会话中尚未确认的排队输入重试仍复用同一消息身份，不会重复入队。
- 网页端在后台与前台间频繁切换时更省资源：切回窗口重新校验登录状态改为后台进行，15 秒内不重复请求，身份未变时界面不再整体刷新；页面隐藏时雨天/晴天主题动画暂停，雨滴改为分批绘制（每帧描边约 340 次降到 12 次）；调整聊天字号不再重渲染所有使用主题的组件；工作图资源与继续/重试动作在没有新数据时保持不变，不再连带输入框和消息流重渲染。
- 生成式界面（show_widget）中的工作区图片：卸载后才返回的图片不再创建无人回收的 Blob URL；同一路径在不同智能体之间不再错用对方的图片；同一组件的并发刷新只读取一次图片。
- 工作区实时文件事件不再保留一份无人读取的最近 24 条事件列表（每条都复制一份完整正文），流式写大文件时内存与复制开销随之下降。
- 通过 HTTP 局域网地址访问网页端时，在线团队建房/邀请/成员与消息、侧栏建房与删除、定时任务创建、修改密码与工作图恢复等操作会因浏览器不提供 `crypto.randomUUID` 直接报错；现在统一使用带降级的本地 UUID 生成。
- 长对话流式输出时界面卡顿：每帧都会重渲染全部历史轮次，并对整条累积消息做平方级的 Markdown 预处理（6 万字符的消息单次约 33 秒）。现在历史轮次在流式期间保持不动，预处理改为线性（同样长度约 20 毫秒）。
- 多智能体群聊首次打开时，工作区文件列表请求会成倍重复发送（4 个成员发出 10 次）；现在每个成员只请求一次。
- 首次切到尚未加载的页面时，整个侧栏会被全屏加载圈替换；现在只有右侧内容区显示加载圈。
- 切换到有后台缓存的会话时，恢复浏览器暂存快照后的会话对账只读到快照里的消息，漏掉了刚恢复的缓存消息；现在对账使用两者合并后的结果。
- 群聊内部的物理会话切换时，新会话绑定会带上上一个会话的消息水位，可能让服务端跳过新会话的早期事件；现在先清零水位再绑定。
- 完成新手引导时，开发模式（StrictMode）下完成记录会被重复写入；完成状态现在只在关闭引导时提交一次。
- 关闭群聊/对话标签页时，若后台智能体进程尚在收尾退出，接口在 3 秒等待超时后误报 500 错误：现在改为并发关闭各成员运行态，标签页关闭在立起退出栅栏后允许后台继续收尾不再报 500，删除群聊/对话时仍同步等待旧进程退出后再清理文件。
- macOS 桌面端窗口顶部两角与上边缘仍然“显示缩放光标、按下却拖动窗口”：上一版读取的应用光标被网页视图一直设为箭头，读不到系统显示的缩放光标，判断永远落到拖窗。现在按屏幕上实际显示的光标判断，显示缩放就缩放、显示箭头就拖窗；已在 macOS 27 上逐点实测两侧角落与上、左、右边缘。
- 智能体运行中输入框底部的权限模式和模型（含思考强度）选择器是灰的，必须等本轮结束才能改。现在运行中也能切换，新设置从下一轮请求开始生效；Connector 与本机目录仍在运行中锁定。
- 切换单聊会话时，顶栏左上角会短暂闪现智能体头像再消失。现在顶栏头像要等确认该会话已有消息才出现，加载中和空会话都不显示。
- macOS 桌面端窗口顶部左右两角与上边缘：鼠标显示缩放光标时按下拖动会移动窗口而不是缩放。现在边缘与角落的系统缩放区域交还给 AppKit，光标与行为一致。
- macOS 桌面端窗口顶部往下几个像素的一条窄带既不能拖动窗口也不能缩放：上一版按固定宽度把边缘让给系统缩放，但系统实际缩放带更窄。现在边缘候选带内按当前光标判断，显示缩放光标才缩放，显示箭头就拖窗。
- 设置里「模型供应商」的页标题比其他设置页低 20px：该页外层的 overflow-hidden 让吸顶页头以本层内边距为基准。改用 overflow-clip 后与其他页对齐。
- 聊天页右侧详情面板（简介、工作区、工作图、子智能体、Thread）在展开主侧栏后拖不动：面板上下限按视口宽度算，侧栏挤窄聊天区后上下限塌成同一个值，分隔条被禁用。上下限现在与面板宽度一样按分栏容器计算，窄窗口也能在约 40%–56% 之间拖动。
- 右侧详情面板拖到最窄后再往回拖，面板要先空走一段（1100 宽窗口约 80px）才开始变宽：拖动按 30% 下限记宽度，而面板实际最小只能到约 40%，多记的部分看不见。拖动现在和键盘一样按面板实际可达的宽度记录，回拖立即生效。
- 窗口宽度在 560–1023px 之间时，右侧面板（含在线群聊）和工作区文件列表的分隔条被隐藏：面板照常显示，但悬停没有缩放光标，也拖不动。分隔条现在只要面板并排显示就出现；Thread 面板在窄于 1024px 时仍与分隔条一起隐藏。
- 拖动侧栏或右侧面板分隔线时，鼠标一离开分隔条、越过按钮或输入框，缩放光标就变回普通指针。现在悬停热区与拖动期间整页统一显示左右缩放光标，松开后恢复。
### Added

- 后台子智能体运行期间，子任务卡片会显示它当前在做什么。Nexus 启动 runtime 时打开 `agentProgressSummaries`。每次摘要结束 30 秒后，runtime 会沿用该子智能体自己的上下文 fork 一次，生成一句三到五个词的动作描述（例如 “Running auth module tests”），通过 `task_progress` 推送到卡片；fork 复用子智能体的 prompt cache，不调用工具。nxs 需要包含同名改动的版本才会生效。

### Changed

- 单聊空会话不再同时在顶栏和页面中央显示同一个智能体头像：空会话只保留中央大头像；发出第一条消息后，头像从中央缩小飞入顶栏（Nexus 主智能体停在顶栏正中，其他智能体停在左上角）。系统开启「减少动态效果」时直接出现，不播放动画。
- 侧栏底部的「用户名 + 设置齿轮」底栏改为导航轨左下角的单个头像按钮：点击从头像右侧弹出账号菜单，头部显示头像与名称，下面依次是个人资料、设置、（有新版本时）更新、引导中心与退出。目录列表因此多出一行可用高度。左侧导航轨同时去掉「聊天 / 联系人 / 能力」文字，只保留图标，名称改为悬停提示。亮/暗色主题均适配。

- 自动整理记忆（AutoDream）的最短间隔从 24 小时改为 1 小时：Nexus 为每个 Agent 写入默认 `memory.dream.minHours: 1`，已显式设置的值不覆盖。是否整理仍需自上次整理以来至少 5 个会话有更新，宿主每 10 分钟检查一次。

### Removed

- AutoDream 宿主预检只读取 `memory.dream.enabled`，删除对旧键 `memory.dreamEnabled` 与 `autoDreamEnabled` 的兜底：nxs 加载设置时已拒绝这些键，兜底分支永远不会生效。
- 启动时一次性清理状态根里的残留：旧版 SDK 每次会话摘要都会多生成一个 `…-session-memory` 孤立 project 目录，这些目录会被删除；同时删除 `app/memory` 空目录与 `app/MEMORY.md`、从未写入过的 `app/debug`、零字节的 `app/data/nexus.sqlite`、根级旧 `runtime/arg-files`，以及非 Linux 上的空 `shared-workspaces`。清理失败不阻断启动，下次启动重试。
- 删除 2026 年 10 月之前的启动迁移：旧状态根与 workspace 布局重排、v0.1.30 迁移缺口修复、旧 `app/rooms` 迁移、桌面 Provider scope 补偿、历史空白 Session 收口，以及旧记忆目录与已退役内置 Skill 清理。仍停在 2026 年 10 月之前版本的安装，须先升级到 10 月之后的发布版，再升级到本版本。这些迁移留下的完成标记会在启动时删除，`provider_scope_recovery` 表也一并删除。
- 桌面端（macOS / Windows）不再创建 `app/debug`，日志导出包与诊断信息中也去掉了这一项。

### Changed

- 工具摘要（工具组折叠标题与执行中进度文案）改为与 Claude Code 一致的显式开启：只在启动环境设置 `CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES=1` 时生成。此前 Nexus 总是强制写 `0`，用户设置 `1` 也不生效；未配置主模型时又反过来走了 nxs 的默认开启。
- `nexusctl` / `nexuscfg` 的 shim 目录从 `app/.agents/bin` 改为 `app/bin`，避免与 Agent 工作区的 `.agents/` 约定混淆；非 Windows 平台不再写 `.cmd` 文件。旧目录在启动时删除，shim 每次启动自动重建。
- Computer Use 的本地状态（已安装版本、启用状态、进程 token、截图产物）从 `app/data/computer-use` 迁到 `app/computer-use`，不再由数据库文件位置推导。启动时整体迁移，已安装的 CUA 无需重装。此前使用 Postgres 等非文件数据库时，这些状态会落到进程工作目录下的错误路径。

### Changed

- 侧栏「你的 AI 队友」引导卡和列表行的选中底色同宽，卡片里的头像与按钮分别和行内头像、时间左右对齐；联系人侧栏不再列出 Nexus（它固定在聊天列表顶部，和联系人页一致），没有自建 Agent 时显示这张卡（「新建 Agent」和「管理联系人」），替代原来的空态说明。
- 长时间运行的工作图读取更快：读取节点的连线和产出文件时不再按 200 个一批拼接查询，改为一次查询；本机 SQLite 默认页缓存从 2 MB 提高到 64 MB。实测 1 万条运行历史时单次读取从约 330 ms 降到约 110 ms，5 万条时从约 1.45 s 降到约 0.6 s，返回内容不变。
- 工作图在长时间运行后不再拖慢界面：当前/历史工作图读取只返回画布需要的结构和状态，节点的结果、错误、运行记录和收起的工具历史改为点开节点时再读取，同一份结果在服务端缓存并合并推送，运行中不再每个工具调用都重新拉取整张图。实测 1 万条运行历史时单次读取从约 1 MB / 350 ms 降到约 170 KB，重复读取约 0.5 ms，并启用 gzip 压缩。工作图搜索改为只匹配节点名称、负责人和任务目标等结构信息。
- 深色主题改成中性石墨色：画布、侧栏、输入框、卡片和文字去掉原来偏藏青的色调，统一成不带色偏的深灰（品牌蓝强调色不变），并去掉深色画布上的三角网格纹理（雨夜主题保留）。深色侧栏也和浅色同一套分区：导航轨和目录栏用相邻的实色灰阶，交界只留一根细线，去掉原来叠出好几层的投影；雨夜主题的侧栏同样改成两档实色灰蓝加一根细线（浅色与晴天本来就是这一套）。
- 侧栏聊天列表和首页「正在进行」里的状态徽标改成一个色点（侧栏压在头像右上角，首页排在行尾）：等你回复是品牌蓝，工作中是蓝灰；鼠标悬停仍能看到文字。

- 第二批界面减负：对话顶栏的「工作图」「子智能体」图标只在当前对话真的有工作图或子任务时才出现（消息里的入口不变）；首页示例卡去掉图标外的彩色方块，输入框提示去掉「Enter 发送」。智能体管理把「新建智能体」从目录里的虚线卡片移到页头搜索旁的按钮，智能体少于 8 个时不再显示标签/Provider/权限筛选和卡片/列表切换，卡片只保留「聊天」，「发起群聊」在详情页。能力侧栏去掉搜索框和图标外框；技能与连接器去掉「全部分类」下拉（分类仍按分区标题展示）和分区标题下的横线；定时任务页去掉建议区的说明和「创建自定义任务」（用页头「新建任务」）；频道页去掉「全部频道」下拉，未接入的频道不再写「未绑定」，接入文档链接移进配置弹窗的「连接说明」；工作图卡片去掉「内置模板」只留节点数；技能页把「检查更新」「来源」收进「⋯」菜单。设置里情绪系统和桌面沙箱的说明去掉「默认关闭」，阅读排版的字号/行距只在超出范围时提示范围，预览去掉「预览」标签，恢复按钮旁不再配说明；个人页的「每日 Token」图表默认收起，本机单用户不再显示「所有者」徽标。
- 继续给界面减负：群聊只开着一个会话时不再显示和群名重复的标签，原位置只留一个「固定到侧边栏」图标；主智能体对话的空态只保留头像和标题，起手建议统一放在首页；其他对话的空态建议改成单行按钮，群聊空态去掉了顶部的图标框；输入框底栏去掉「Powered by Nexus / Claude」；联系人卡片的权限和 Provider 只在不同于默认值时才显示；设置页每一行前的淡紫色图标方块，以及「运行引擎」「网页搜索」「新建 Agent 默认权限」下面只是复述标题的说明都去掉了；联系人、能力和设置页标题下的横线也去掉了。
- 侧栏晴空里上方的两缕小云现在会从左到右慢慢飘过品牌栏，循环往复；开启「减弱动态效果」时停在固定位置。
- 侧栏左上角的天空背景去掉了极光和星座连线，白天（9 点到 18 点）换成晴空：蓝天、右上角的暖白日光和缓慢漂移的白云。现在的顺序是早上晨曦、白天晴空、傍晚带云的夜空、深夜流星。
- 「设置 → 外观」新增「侧栏天空」：可以跟随时间自动切换，也可以固定为晨曦、晴空、夜空或流星中的一种，或者直接关闭。每个选项都带缩略预览，选择后立即生效，「一键恢复默认设置」会回到跟随时间。
- 去掉一批多余的手动操作，改为自动更新：频道目录、IM 配对、Agent 记忆目录、Agent 私域记录和定时任务运行历史不再有「刷新」按钮，内容变化后由服务端推送自动刷新，切回窗口或断线重连后也会补一次；定时任务目录的「刷新」、智能体联络页顶部的刷新图标同样去掉。Goal 状态条平时不再显示刷新，只在状态未知或需要核对写入结果时出现。保存 AGENTS.md 和停用技能不再弹二次确认，点了就生效。读取失败时的「重试」以及删除、断开、清除 Goal 等不可逆操作的确认都保留。
- 去掉一批只是重复界面上已经能看到的内容、帮不上判断的数字：智能体和成员目录的「显示 x/y」，智能体卡片的「工具 N · 技能 N」，Agent 技能页「已启用」后的数量，Provider「模型」旁的数量，MCP 工具数，待发送队列条数，私域记录标题旁的线程数，频道账号「N 个」，节点运行历史「N 次运行」，社区技能搜索结果数，群成员弹窗页签里的「人员 (N)」「Agent (N)」，Connector「N 项权限范围」，工作图节点的「存在 N 条精确重试关系」，以及个人用量里的会话数和消息数。消息的「执行过程」折叠标题不再列「N 段思路 · N 次动作 · N 次引导」，只显示最近一步动作，有异常时在前面加上异常数；输入框字数只在接近或超过上限时才显示。
- 桌面端启动更快：随产品发布的平台技能库内容没变时，启动不再整库重新复制（实测约 0.5 秒）。侧栏聊天目录读取会话列表时复用未变化的会话信息，目录刷新更快。设置与聊天里同时发起的相同模型列表请求合并为一次，登录状态的几项检查改为同时进行。
- 输入框的权限菜单只列模式名称：去掉每个模式下面的说明文字和「重置为默认设置」，单聊里选回默认模式即恢复继承；工作区预览空态只保留标题，去掉下方说明。另外去掉了一批复述界面本身的说明：工作区、记忆、定时任务运行历史的空态说明，房间找不到时两张卡片的说明，设置里主题、语言、运行诊断的说明，以及思考强度「自动」后面的「由模型决定」。
- 主智能体（Nexus）对话的顶栏视图入口改为和普通对话一样靠右、只显示图标，并只保留工作区和简介，去掉工作图和子智能体。
- 侧栏和列表的标题、辅助说明从 14px 调回 13px，读起来不再偏大；能力侧栏去掉技能、工作图、连接器等条目右侧的数量，只保留图标和名称。
- 界面收成更安静的一套规则：字号只剩 12、14、16、20 四档（原来 10/11/13/24/36px 的位置分别并入最近的一档），字重只剩常规和半粗两档；全局只保留品牌蓝一种强调色，原来的青色强调、侧栏和首页里黄色的「待你回复」徽标、绿色的「已启用」徽标都改用品牌蓝，上下文用量图改成蓝色深浅加灰色。侧栏星空、ASCII 字标、头像和聊天消息保持不变。
- 还没有自建 Agent 时，侧栏聊天列表下方显示「你的 AI 队友」两行引导卡，可直接新建 Agent 或创建群聊；建过 Agent 后自动隐藏。侧栏目录左右留白统一为 16px，搜索框、列表、引导卡与顶部折叠、新建、底部设置图标对齐同一右边线。
- 侧栏聊天与联系人列表的行之间加了一条从文字列起笔、不贯穿头像的淡分隔线，悬停和选中的行两侧自动收起。
- 首页改为启动台：ASCII 字标缩小上移，首页不再浮一张画布卡，直接用工作台纯色底，并去掉字标后的蓝色光晕，时钟缩小淡化收到右上角；字标下方以输入框左边缘为基线左对齐，依次为问候、与聊天页同一套的输入框（直接发给主智能体，聚焦时不显示蓝色描边）、新用户的提示词分类、一行「接下来」定时任务条，以及无边框的「正在进行」会话列表（每行只有头像、最新一句和状态色点；只列等你回复、执行中的会话，不重复侧栏的会话列表）。新用户没有会话时，输入框下方居中一排提示词分类（协作讨论、定时自动化、代码、写作整理、随便看看）；点开一个分类会展开它的提示词列表，鼠标停在某条上时输入框里先预览全文，点一下才填进去，按 Esc 或 X 收起。
- 侧栏左上角品牌栏换上随时间变化的天空背景：凌晨是星座连线，早上是晨曦，白天是带云的夜空，傍晚是极光，深夜有流星划过；下沿以柔和云光渐隐融入侧栏，浅色与深色主题均适配。系统开启「减弱动态效果」时所有动效保持静止。
- macOS 电脑操控新增独立权限向导。点「允许」后可将应用拖入系统权限列表；拖入成功或系统弹出确认时提示条收起，返回向导自动复查。
- 设置页的电脑操控和浏览器改为统一的插件详情式页面：顶部是图标、名称和开关或安装按钮，下方依次为示例任务横幅、能力说明、分组设置（电脑操控逐项列出系统权限的用途与状态，浏览器为安装连接与 CDP 开关），以及状态、版本等信息；出错时提供与失败步骤对应的重试操作。
- Nexus 主智能体改为单一主窗口：与 Nexus 的私聊不再提供会话标签、历史、新建对话和从某轮分支，侧栏置顶的 Nexus 始终打开这一条对话。之前已有的其他 Nexus 对话保留数据但不再显示入口。其他智能体的私聊和群聊不受影响。
- 与 Nexus 主窗口对话时可以随时继续发消息：空闲时立即开始处理，回复过程中发出的消息会在 Nexus 下一步思考前直接交给它（包括回复即将结束时；使用 Claude Code 运行时则在下一个工具调用结束后），并显示在当前回复里；没来得及交给 Nexus 的消息在本次回复结束后合并成下一轮立即处理。尚未处理的消息可以撤回，主窗口不再提供排队/引导切换和拖动排序。其他智能体私聊和群聊的待发送队列不变。
- 对话过长自动整理上下文后，时间线标记改为「已整理较早的对话」，旁边仍显示节省的 token；有整理摘要时点击即可展开查看，翻看历史记录时同样可以展开。
- 智能体请求确认操作时，确认面下方多了一行输入框：不想批准时可以直接写下希望它怎么做，回车后这次操作被拒绝，智能体会按你的说法在当前回复里接着做，不用再等它停下来重新发消息。确认面出现时输入框自动获得焦点，可以直接打字。
- 选择「在主窗口执行」的定时任务到点后直接出现在 Nexus 主窗口对话里：时间线显示一条「定时任务 · 任务名」分隔条，随后是 Nexus 的处理过程和结果。主窗口空闲时立即开始；正在回复时会在 Nexus 下一步思考前接着处理，不打断当前回复。这类任务沿用主窗口的权限设置，不再单独弹出任务审批；运行记录在交给主窗口后即显示成功。升级时仍在排队的旧主会话任务会被取消，可手动重新运行。
- Nexus 主窗口里，Nexus 可以给自己设「跟进」：比如等部署跑完、等你的回复或兑现「稍后告诉你」时，它会约一个 5 分钟到 7 天之后的时间，到点后自己回到这段对话接着做，时间线显示一条「跟进 · 备注」分隔条。每个主窗口最多同时挂 10 条跟进，Nexus 也可以查看和取消。你要的提醒和周期任务仍然走定时任务。
- Nexus 主窗口里到点执行的定时任务和跟进改为安静执行：过程不再刷屏，时间线只显示分隔条和运行状态（可随时停止）；结束后要么留下一条回复，要么在分隔条上标注「无需提醒」「未完成」或「已停止」。没什么值得说的时候 Nexus 可以选择不提醒你，只有真正的回复才会发通知。执行期间你发的消息会在它结束后立即处理。
- 桌面端的聊天完成通知改用系统原生通知：macOS 走通知中心（首次会请求通知权限），Windows 显示在系统通知区域；点击通知会唤回窗口并打开对应对话。网页端仍使用浏览器通知，点击同样会打开对应对话。
- 主动跟进（Echo）只在 Nexus 主窗口生效，其他智能体的私聊不再主动跟进。去掉了每天次数上限和同一对话的冷却：每次主动跟进都对应你的一轮新对话，只要你再开口，等待中的那次跟进就会取消。关闭开关后立即生效，不再需要额外的「完成停用」步骤。
- 聊天页顶部的工作图、子智能体、工作区和简介入口只显示图标，鼠标悬停时显示名称；成员入口只保留头像，不再显示「成员」文字，悬停显示成员人数。

### Removed

- 移除提问「已超时」状态：等待确认或回答的请求不再有过期概念，确认面会一直保留到你回应或本轮结束。
- 移除独立的 Launcher 启动页。登录、初始化、加入组织后以及桌面端冷启动都直接进入 `/app` 工作台，侧栏 NEXUS 字标也链接到工作台；macOS 全局快捷键与「窗口 › 显示主窗口」只唤起主窗口、不改写当前页面。浏览器扩展「在 Nexus 中询问」和旧 `nexus://launcher` 深链目前只唤起工作台，暂不携带页面草稿。后端移除仅供启动页使用的 `/launcher/query`、`/launcher/suggestions` 接口和 `nexusctl launcher` 命令；侧栏目录继续使用 `/launcher/bootstrap`。
- 移除周期 Heartbeat：智能体不再按固定间隔自检，也不再读取工作区的 `HEARTBEAT.md`；智能体的自动化命令不再提供 heartbeat 查询、配置与唤醒。原「下一次 Heartbeat 时执行」的任务改为到点立即执行。已保存的 Heartbeat 配置在升级时清除。
- 移除启动时对早期数据库迁移编号冲突的自动修复。若数据库来自 0.3.0 之前的开发构建且从未用 0.3.0 启动过，请先升级到 0.3.0 并启动一次，再升级到新版本。

### Fixed

- 打开或切回 Room 时消息不再上下跳动：此前每次加载更早消息或切换加载提示，已显示的每条消息正文都会被整段卸载重建，桌面端（WebKit）会先画出一帧滚动位置被压缩的画面再跳回底部；现在正文保持原样，只有新加载的消息进入列表。首次打开时的「正在加载对话」提示也不再先居中、再跳到顶部并多出一行说明，两段等待共用同一个居中提示。
- 在 Room 之间切换不再闪白：回到打开过的 Room 时，顶栏、输入框和会话标签直接用上次的内容显示并在后台刷新，不再整页退回「正在加载对话」再重建；第一次打开的 Room 仍先显示加载提示。
- 向上加载更早消息时，每一页不再被重复请求两次。
- 同时和多个智能体私聊时，一个对话开始回复不再让其他对话正在进行的工具调用和消息派发卡住几秒。
- Nexus 主窗口里按下停止后再发消息，工作图交给 Nexus 的后续工作会照常自动接续；此前停止过一次，这类工作就一直停着，直到重启。主窗口里的工作恢复、续跑和来自微信等 IM 的回复现在与你的消息、定时任务排在同一条处理顺序里，不会再和你的消息抢着开跑。
- Nexus 主窗口的一轮回复出错或被中断后，期间发来的消息和到点的定时任务不再卡住，会紧接着开始处理。

- 修复执行过程标题被误标为「执行失败」并整段标红：过程中某个工具报错、模型随后换了做法继续执行时，标题此前仍显示「执行过程 · 执行失败 · 1 个异常」，容易误以为整轮失败。现在只有停在最后一步且没有后续动作的失败才标红；已被后续动作接上的失败只显示「执行过程 · 1 个异常」，展开后仍可查看出错的调用。

## [0.3.0] - 2026-11-24

### 升级提示

- 手动维护 nxs 设置的用户请在升级前将模型配置移至 `runtime.*`、记忆配置移至 `memory.*`，并将 `runtime.env` 移至顶层 `env`。旧键会导致设置加载失败，错误信息会指出应使用的键。

### Added

- 上下文占用详情改为类似 Claude Code `/context` 的分类明细：标题旁显示模型，下方是“已用百分比 + 已用/上限”、按类别着色的分段占用条，以及系统提示词、系统工具、MCP 工具、记忆文件、技能、消息、自动压缩预留和剩余空间各自的 token 与占比；按需加载的工具单独列在分隔线下，不计入占比。中文界面的用量单位统一写作 “tokens”，不再译作“标记”。
- 上下文压缩后的记录会显示这次压缩省了多少，例如“已压缩上下文 · 节省 104.4K tokens（120K → 15.6K）”，不再只写“Conversation compacted”。默认内核 nxs 会给出压缩前后的 token 数；只给出压缩前 token 数的内核显示“压缩前 X tokens”。
- 生成中的活动行改为类似 Claude Code 的动态显示：前置动效 + 每隔几秒轮换的趣味动词（如「琢磨中」「Mulling」）+ 本轮已用时长（如 `12s`、`1m 5s`）；工具执行、压缩上下文仍显示真实阶段，等待确认/输入保持静态，模型给出的即时旁白优先展示。
- 支持智能体在后台任务完成后自动继续：例如后台命令跑完后，Claude Code 内核会自己接着执行下一步。这段输出现在作为独立的新轮次展示，开头是一条轻量提示（如“后台任务完成，继续执行”，附任务摘要和时间），不再并入上一轮被折叠，也不再显示原始 `<task-notification>` 标签。新轮次可以正常停止、确认权限、显示结束状态，不会再因为无人响应而卡住，直到被回收。刷新后历史展示与实时一致，旧会话里的这类记录同样按新样式显示。Room 成员同样支持：公区成员的续跑显示在共享时间线，私聊/定向回复中的续跑保持私密。默认内核 nxs 也支持后台任务完成后自动继续。续跑开始的瞬间如果恰好有新消息发出，这条消息会排到续跑之后，不再抢走续跑的输出；运行时进程在交接期间被替换时，静默放弃续跑，不报错。

### Fixed

- 修复 Room 历史在投影规则升级后仍沿用旧读模型：Room 成员回复与私聊共用同一套历史投影规则，但此前只有私聊会在规则变化时重建历史索引，Room 可能继续显示按旧规则拼出的轮次与顺序。现在两者一起按规则版本重建，已有 Room 首次打开时自动重建一次。
- 助手回复正文不再比文件卡片、过程行和底部信息往右多缩进一点，所有内容对齐到同一左边线。
- 助手回复底部的耗时、Token、费用和模型信息改为鼠标悬浮（或键盘聚焦）时才显示，平时不打扰阅读，显示时正文不会移动；触屏设备上仍然常显。
- 思考、工具详情里的代码块改为跟随详情正文的字号：此前代码固定按正文大小显示，比周围文字大一号、内边距也偏大，显得突兀；现在字号、行高和内边距随详情一起收紧，正文里的代码块不变。
- 修复展开的思考、工具详情在生成过程中不再自动滚到最新内容：内容一次增长较多时（例如代码块结束、转回正文），跟随会被误判为用户已离开底部而停止，之后一直停在原位。现在只有你主动向上滚动才会暂停跟随，滚回底部后继续跟随。
- 修复部分历史回复底部不显示耗时、Token、费用和模型：11 月 19 日之后的运行时只追加会话记录，回复块落盘时不再带结束原因，历史读取又只挂了结果摘要、没有同步标记回复已结束，前端因此把这些已完成的轮次当成仍在生成，隐藏了底部统计和复制、分支等操作。现在历史与实时使用同一个结果落点，已结束的轮次都会显示底部统计，同一轮里的思考和工具调用片段也一并标记为已结束，不再被当作生成中常驻在长会话的消息窗口里；已有会话首次打开时自动重建一次历史索引。
- 简化私聊执行过程的样式：思考、工具和过程段左侧的竖线与圆点去掉了，过程行与正文、最终回复对齐到同一左边线，不再缩进（Room Thread 原本就没有）。私聊历史里连续的子智能体任务卡片也改为和实时显示一样并排排列。
- 修复生成可视化组件等内容时状态行跑到上方的问题：回复下方已经出现组件或文字时，动态状态行统一显示在整条回复的最底部，不再停留在上面的执行过程组下。
- 修复智能体思考时出现两行“正在思考”：思考块的标题始终只显示“思考”和内容预览，不再变色闪烁；是否仍在思考统一由下方的动态状态行表达。
- 收紧消息末尾与输入框之间的空白：最后一轮消息下方不再保留约 17px 的轮次间距（间距改挂在后一轮顶部，轮与轮之间不变）；会话没有设置 Goal 时，空的 Goal 位置不再额外占用约 12px；消息区底部留白从 20px 降到 8px，输入框上缘的渐隐遮罩同步从 44px 缩到 24px，最后一行文字仍完整显示在遮罩之上。回到底部按钮和任务条的位置不变；私聊和 Room 一致。
- 修复成员提交任务结果时偶发丢失交付：智能体用工具提交结果、同时在回复末尾声明同一结果时，声明可能被判为“责任已失效”（stale_binding）而永久拒绝；提交过程在两步之间中断时也会如此。现在任务尝试的完成与交付记录一次写入，相同的结果只会被确认一次。
- 修复滚到会话最底部时正文先多滚一截、再下滑约 56px：回到底部按钮现在悬浮在消息上方、不再在消息区尾部占位，它出现和消失都不会移动内容，到底后也不留空白；私聊、Room、联络聊天和在线 Room 一致。
- 修复长会话刷新后与实时显示不一致：实时输出与刷新后的历史现在由同一套规则生成，多段回复、上下文压缩提示、后台任务完成后的自动续跑和子任务在刷新后保持原有的轮次归属与顺序。此前刷新后，上下文压缩提示可能被排到会话末尾，历史中的回复也缺少所属 Agent 轮次。升级后已有会话的历史会在首次打开时自动重建一次。
- 修复长任务触发上下文自动压缩后会话历史消失、错乱：历史读取沿压缩边界续接压缩前的记录，不再只显示最近一次压缩之后的内容；压缩摘要不再被当成用户输入占用轮次，后续轮次的用户消息与回复不再错位。旧会话打开时自动重建历史索引。
- 修复同一条回复中出现多段文字时，历史刷新后只保留最后一段（例如先提示打开 127.0.0.1 确认、随后继续输出，前面的提示会消失）：历史合并与实时输出改用同一套内容块合并规则。
- 长会话发消息更快：每轮发送前准备恢复上下文（上一轮失败原因、定时任务投递结果）时，只读最近 8 轮历史，不再完整读取并处理整个会话；耗时不再随会话变长而增加。
- 长会话每轮结束后刷新历史更快：DM 历史只重新整理最后一两轮和新增的轮次，并只改写读模型尾部，之前的轮次原样保留；2000 轮的会话每轮刷新从约 100ms 降到约 40ms，内存分配减半。旧轮次补到结果、文件被替换等无法确认只影响尾部的情况，仍自动完整重建。
- 应用重启后长会话的第一轮不再完整重建历史：DM 历史的处理位置（transcript 读到哪一行、哪个字节）随读模型一起保存，重启后只读取并整理新增的内容；2000 轮（约 20 MB）的会话重启后第一轮刷新从约 200ms 降到约 20ms，内存分配从约 250 MB 降到约 15 MB。transcript 达到数十 MB 的超长会话也不再每轮完整重建（5000 轮、约 50 MB 的会话每轮刷新从约 350ms / 470 MB 降到约 40ms / 36 MB），超过 64 MB 的会话同样保持分页索引。文件被替换、截断、改写，或新内容牵涉更早的轮次时，仍自动完整重建。
- 带大段工具输出（读大文件、长命令输出）的会话收消息和回放历史更快：升级 Bridge 后，解码工具结果不再把整段输出重新编码成 JSON 再解析回来，一条 256 KiB 的工具结果解码从约 0.5ms 降到约 1µs，几乎不再额外分配内存。消息投影、运行图摘要与 trace 直接读取已解码的结果。
- 超长会话（会话记录 32MB 以上）无法只更新尾部、需要完整重建历史时更快：当前活跃会话的解析缓存不再因自身体积刚写入就被淘汰，也不再深拷贝整份已解析的会话记录；5000 轮的会话追加一轮后完整读取从约 260–530ms / 436MB 降到约 88ms / 80MB。
- 长会话每轮刷新历史、打开轮次导航时不再重读整份 Nexus 侧记录（轮次标记、结果与补充消息）：只解析上次读取之后新追加的行。8000 轮的会话这一步从约 23ms / 30MB 降到约 0.3ms / 0.9MB，耗时不再随会话变长而增加；5000 轮的会话每轮刷新从约 45ms / 36MB 降到约 27ms / 19MB。记录被替换、截断、改写，或最后一行还没写完时，仍自动整份重读。
- 长会话每轮刷新历史不再重写整份轮次导航：轮次导航分块保存，每轮刷新只写入新增或内容有变化的那一块。8000 轮的会话每轮刷新从约 40ms / 25MB 降到约 27ms / 16MB，5000 轮从约 29ms / 15MB 降到约 21ms / 11MB。升级后已有会话的历史会在首次打开时自动重建一次。
- 长会话每轮刷新历史的耗时不再随轮数增长：DM 历史的处理位置不再随每轮保存、读取并重新比对此前全部轮次的用户输入，只保留还没确定归属的少数几轮；轮次标记也只处理最后一两轮和新增的部分。追加一轮后刷新，500 轮约 5.6ms → 4.5ms，5000 轮约 18ms / 11MB → 5.2ms / 2MB，8000 轮约 28ms / 17MB → 5.1ms / 2.3MB。升级后已有会话的历史读模型会在首次打开时自动重建一次。
- 长 Room 里成员每回复一次后刷新历史更快：此前每次刷新都要重读成员的整份会话记录、重新核对全部已发布的回复，现在只读取并核对新增的内容，应用重启后同样如此。成员回复一条后刷新，400 轮约 17ms / 9MB → 9ms / 2MB，1600 轮约 43ms / 31MB → 11ms / 4MB；重启后的第一次刷新，1600 轮约 100ms / 151MB → 16ms / 8MB。成员的会话记录或它的轮次标记被替换、截断、改写，或已发布的回复内容有变化时，仍自动完整重建。完整重建时要多保存一份核对用的标识，1600 轮约 241ms → 268ms，之后的第一次回复刷新就能补回。升级后已有私聊与 Room 的历史会在首次打开时自动重建一次。
- 修复长会话向上滚动加载历史时视口跳回刚加载内容的开头、无法连贯往上读：滚动过程中，视口上方新加载的轮次撑开高度时同步补偿滚动位置，补偿叠加在当前实时位置上，不会吞掉正在进行的滚动距离。DM 与 Room 均生效。
- 超长会话上下滚动更稳：浏览器只保留一段连续的历史窗口，向上或向下读到窗口边缘时按阅读方向续接、并从另一端释放，不再出现零散已加载片段之间的占位空档；滚动位置的所有调整（跟随最新、阅读定位、历史续接、轮次跳转、虚拟列表测高）统一由一个入口写入，快速连续上滑、触控板惯性滚动、边读边输出和跳转轮次时不再互相抢位置造成跳动。
- 修复超长会话里通过右侧轮次导航跳转过的轮次会从导航中消失：跳到较早的轮次后再回到最新或继续滚动，浏览器释放该轮正文时，导航不再把它当成没有内容的轮次一并移除，刻度保留、可以再次跳回；只有确认没有可见内容的内部续跑轮次才不显示。DM 与 Room 均生效。
- 修复会话记录正在写入的瞬间读取轮次导航偶发失败：一行记录还没写完时，轮次导航读取现在返回已写完的轮次，不再整次报错；这一行写完后下次读取即可看到。
- 修复英文界面下能力库仍显示中文：频道（标题、说明、绑定状态、仅私聊标记、统计项与连接弹窗里的提示、字段名和占位文字）、连接器（目录、详情页的能力列表与能力说明弹窗）以及 5 个内置 Skill 的标题或说明现在随界面语言显示英文，切换语言后立即刷新；中文界面保持原样，自定义 MCP 与用户导入的 Skill 仍显示原文。

## [0.2.10] - 2026-11-18

### Fixed

- 长群聊流式回复时，任务进程只重算正在输出的智能体，轮次导航不再在每次更新时重建滚动监听、强制同步布局，进一步减少卡顿。
- 修复 Windows 桌面端经远程桌面连接或切回本机后窗口持续白屏、重载和清缓存都无效、只能重启恢复的问题：标题栏和托盘的重载、清缓存改为重建 WebView 控件；显示设置变化或远程会话连上、切回本地控制台后，窗口可见时自动重建一次（窗口隐藏时等恢复显示再重建），并记录会话类型与工作区尺寸供诊断。
- 长群聊和私聊在流式回复时复用历史正文的高度估算、消息内存估算和会话身份解析，减少界面卡顿。
- 新增 IM 配对时可按渠道选择已知联系人或群聊并管理已有配对；首次联系提供获取对象的提示，个人微信仅显示私聊。
- 限制多个会话与子智能体同时启动造成的资源挤兑：共享 runtime 默认按物理内存保留 4–12 个会话、同时受理 8 个子智能体；会话名额用满时回收空闲会话，内存紧张时每个请求最多回收一个空闲会话并有界等待，macOS 只在 critical 内存压力时暂缓，内存读数不可用时不阻塞新任务，同一会话排队与全局等待共用 30 秒预算，回滚可在满队列执行。续跑消息投递前预留名额，按任务代次释放。同步 DM 准备响应取消，已持久受理的任务可在连接断开后继续。
- 智能体轮次只在收到 runtime `result` 后结束；模型回复结束后继续用工具或续写时保持运行，缺少结果的断流不再误报成功。
- 加快长 DM 会话每轮结束后的历史刷新并减少内存占用：transcript 纯追加时只解析新增内容，投影从上一个用户轮次的检查点继续，读模型只重写变化的分组；2000 轮（约 20 MB transcript）每轮刷新从约 910 ms / 360 MB 分配降到约 130 ms / 55 MB，重新打开从约 910 ms 降到约 330 ms；应用重启后首次打开有新内容的长会话从约 540 ms / 330 MB 降到约 370 ms / 270 MB（大 transcript 按换行分块并行解析，工具输入与结果不再做一次 JSON 往返）；重启后第一轮对话结束时，历史在模型回复期间已于后台预热，刷新显示从约 290 ms 降到约 100 ms。
- 修复运行时退出后长期提示 `runtime session is closing`：Bridge 区分执行失败与资源清理失败，已确认清理完成的非零退出不再阻塞后续任务，真实清理失败仍保留关闭保护。

## [0.2.9] - 2026-11-11

- Desktop updates can reconstruct the new app from the installed directory on Windows and macOS. Unchanged files are reused locally, changed files are verified after patching, and missing or unusable deltas fall back to the full release package.
- Speed up local Rooms with long member transcripts. History indexing checkpoints public replies across restarts, updates the latest rounds on append, and loads excess tool output on expansion. Opening the round navigator no longer replays all member transcripts when the index is unavailable.

- Show who is online in online rooms: members and Agents whose host is connected get a presence dot in the member dialog and room header, and Agents receive the same presence snapshot with each task. Requires nexus-relay with member presence.
- Let online-room Agents read the room's shared files: each task syncs shared files (bounded, cached by file ID) into the room conversation and lists them with their local paths; files that cannot be synced are listed as not synced instead of failing the task.
- Keep the reading position stable in online rooms while delivery cards, attachments or earlier history change the feed height.
- Smooth streaming replies in DM and Room: finished Markdown blocks no longer remount when they close, parallel Agents commit in the same display frame instead of each slowing to 30/N Hz, unchanged rounds and Agent cards skip re-rendering during streaming, and multi-Agent rooms switch to the virtual feed by user turns instead of Agent replies.

## [0.2.8] - 2026-11-04

- Allow macOS Intel hosts to install the pinned CUA v0.2.0 x86_64 archive. The runtime archive passed Intel build, source tests, signing, notarization and diagnostic smoke; interactive native acceptance remains unverified.

- Detect previously installed Computer Use components that differ from the pinned runtime. Offer an explicit update action and update legacy installations before enabling, preserving the previous enablement state on component updates.

## [0.2.7] - 2026-11-04

- Pin Bridge v0.2.7 and bundled nxs v0.2.7 across desktop platforms, including the Windows MXC helper and matching SDK validation revision.

- Pin the Computer Use SDK and runtime to v0.2.0 with matching macOS and Windows release archive digests.

- Retry paused, interrupted and failed WorkGraph tasks from their nodes. Redo submitted tasks with a confirmed downstream impact preview, preserving history and waiting for fresh upstream acceptance before redispatch.

- Raise chat density: DM replies drop the repeated agent avatar/name row, Room identities use a 24px inline avatar, user message actions float below the bubble on hover-capable desktops instead of reserving an invisible row, round and footer spacing are tightened, the default reading line height moves from 1.7 to 1.6, and narrow columns respect the personal line-height preference. A short question and answer now takes about 134px instead of 229px.

- Refresh chat and agent directories after standalone CLI changes using committed directory revisions and WebSocket invalidation, with reconciliation when subscriptions connect. In-process changes already notified are not repeated, room-only changes no longer reload the Agent list, versioned invalidations skip directories already loaded, and PostgreSQL advances the revision once per transaction at commit.

- Add a shared icon-only continuation action to empty DM/Room composers, including paused queues and exact recoverable WorkGraph tasks; preserve existing send/stop icons and prevent duplicate or unknown-outcome replay.

- Continue interrupted WorkGraph tasks with their original agent from the stopped reply or graph, preserving accepted work and durable dispatch across restart.

- Install only the SDK-pinned nexus-cua release and archive digests instead of `releases/latest`, accept the nexus-cua `nexus.cua.release.v1` pipeline manifest, and reject a sidecar whose `runtime_version` differs from the pin.

- Deliver Windows screenshots across equivalent native path spellings using directory-confined reads.

- Expose Windows Computer Use settings, recognize native executables, verify Windows release packages, and retain bundled-runtime enablement across restarts.

- Build Windows CUA previews with separate data, registry and instance identities, verify the pinned CUA payload, and start the sidecar without a focus-stealing console window.

- Hand Windows foreground eligibility from the native Nexus host to its owned CUA child over a private, bounded pipe. Validate the backend caller and child process identity; retain runtime authority checks and native foreground readback.

- Filter Computer Use app discovery by name or application id to avoid catalog pagination, and clarify recovery after stale observations or an app starting concurrently.

- Expose discovery window state in Computer Use observations, distinguish Stage Manager thumbnails from minimized windows, and bound recovery of unknown mutation results.

- Preserve Computer Use recovery fields in model-visible error text and explain both required options for background-window metadata recovery.
- Fix Computer Use screenshot responses getting stuck at the bridge's default 1 MiB message limit: use a bounded 32 MiB budget and close failed runtime streams before waiting for process exit.
- Remember the exact selected Computer Use window, include screenshots by default, normalize common key spellings, and correct the read-operation request ID guidance.
- Preserve macOS CUA authority during input between actions with a bounded idle wait and fresh observation; keep immediate cancellation and explicit reauthorization for takeover during native dispatch.
- Distinguish missing Computer Use observations from missing target authority, and guide bounded recovery of macOS Stage Manager windows without repeated target grants.
- Deliver Computer Use screenshots as native MCP image blocks instead of oversized JSON text, and remove post-action screenshots and AX trees from durable message projections.
- Scope macOS packaging smoke checks to the target bundle, including previews without a registered URL scheme.
- Integrate the pinned CUA v0.2.0-rc.5 SDK: return fresh post-action observations and images, expose same-application scene capture, preserve mutation evidence on read failure, and latch user takeover until a new target grant. Completed-action caches retain no screenshots or AX trees.
- Guide macOS Input Control setup through Input Monitoring as well as Accessibility.
- Allow isolated macOS preview bundles to retain their own default state root and exact CUA payload, include runtime license/provenance files, and scope lifecycle notifications by bundle identity.

- Revoke active Computer Use sessions before waiting for in-flight actions during round close, and close sessions returned after concurrent shutdown.

- C3: pin the reviewed CUA SDK revision and verify backend builds with GOWORK=off in the dedicated target and CI.

- C9: approve Computer Use target scope once per bounded session, reserve per-action approval for sensitive operations, expose restore/window/range/hold and launch operations, and derive input bounds from runtime capabilities.

- Protect the entire private app tree, including newly created directories; migrate readable Skill projections to skills-public and cover package-manager, agent and browser credentials.
- Clean disposable Windows workspace scratch only before runtime startup under desktop ownership, preserve migration safety across Windows path separators, and pin the Windows Rust toolchain.


### Added

- Add macOS `make preview`, `preview-run`, and `preview-package` with a separate app identity, persistent preview state root, and isolated package output; previews do not register the production URL scheme or check for production updates. Select a bounded fallback loopback port when the preferred port is occupied so isolated apps can coexist.

- WorkGraph 支持显式声明后续节点的负责人和审核人，依赖验收后由宿主一次派发到 DM/Room；保留暂停、Plan/Goal 版本及成员权限检查，不自动重试失败任务。
- WorkGraph 支持记录可恢复进展检查点，接管后保留产物和未知外部效果的核对线索；检查点不代表交付或验收。
- 命名 WorkGraph 支持类型化参数、默认值与约束；详情展示输入示例和按模板版本聚合的实际运行、失败及完成耗时样本，对话编辑可参考统计。

- WorkGraph 节点详情支持显式恢复：只受理当前失败根节点的协调检查，丢失回执先查询，保留其他暂停任务。
- 已绑定责任且 runtime 能力匹配的 WorkGraph 轮次可通过 Stop 结构化声明交付或审核；结果先持久接收，再按领域回执对账，支持工具竞态和重启恢复，不把运行结束当作验收。

- WorkGraph 命令增加独立的开始/结束诊断和离线汇总入口，可统计输入失败、重复请求观察及宿主耗时；正文不进入诊断，缺失结果保留未知，不改变业务回执或恢复行为。

- Windows 桌面沙箱：受限 nxs 会话由随包签名的 Rust `nxs-mxc.exe`（固定版本 Microsoft mxc-sdk 的 MXC ProcessContainer）执行，用户无需安装 Rust 或 MXC。需要 Windows 11 24H2（build 26100.9278）或更新版本并以普通用户运行；组件缺失、系统 API 不可用或以管理员权限运行时受限会话直接拒绝，不回退为无沙箱执行。完全访问不下发沙箱设置；受限 Claude 会话在 Windows 上直接拒绝。
- Windows 受限会话与 macOS 使用同一套 nxs 合同（含严格 MCP 配置与 MCP 网络 / headers helper / stdio 约束），使用原生 PowerShell；沙箱临时目录位于工作区之外，工具启动前恢复可写的 TEMP/TMP，普通命令失败不影响同一会话的其他调用。
- “检查沙箱支持”与会话启动失败时给出可操作的说明（组件缺失、管理员权限、系统不支持），并提示可在“设置 › 沙箱”关闭沙箱后重新发起会话及其代价。
- Windows 原生开发入口支持 `make dev`、`dev-nxs` 和独立服务启动，自动等待 Control 就绪、检查端口并在退出时清理本次启动的进程；`nexus-server check-desktop-runtime` 可在原生 Windows 上验证随包 nxs。

### Changed

- Build Preview nxs from the local SDK checkout and bind host builds to the local Bridge checkout through an isolated Go workspace. Bundle source revisions and dirty-state metadata instead of silently reusing dist binaries.

- WorkGraph 内部 DM 交付、审核与恢复轮次在支持的 runtime 上跳过自动记忆抽取，减少额外模型调用；Goal 功能关闭时独立 Room 工作图仍可恢复检查。宿主关闭使用独立宽限等待运行时的退出阶段，并继续保留真实清理失败。

- Markdown 正文与流式显示隐藏 HTML 注释，包括结果钩子声明；代码块中的注释示例继续显示。

- WorkGraph 相邻重试改为短侧连线，回环就近走侧轨并从独立侧口返回；区分流程实线、重试虚线与回连，增加关系图例。工具栏与搜索移出画布内容区，背景改为点阵，详情浮层按可视区域避让并保持正常字号。

- WorkGraph 复用本轮已提供的上下文与操作 schema，Room 审核派发也内联准确协议；多项已就绪责任可通过 `assign_work_batch` 一次原子派发，任一项失败整批回滚，重复请求不会重复派发。

- C8: Computer Use 对接支持小数归一化坐标的 SDK，模型工具继续使用整数坐标。

- C1: Computer Use 窗口列表返回明确的 state（normal/minimized/offscreen/unknown），与新版 Runtime/SDK 同步。

- Computer Use 指针动作统一使用 `0..1000` 归一化坐标；滚动必须指定目标点，参数上限与 Runtime 一致。开发时需要配套重建新版 CUA Runtime 与 SDK。

- macOS 桌面沙箱对齐 Codex 的无状态模型：每条命令独立套用 Seatbelt 策略，删除宿主 scratch 租约、监督启动记录、策略回执、启动崩溃恢复与随包 `nexus-runtime-bootstrap` helper，“设置 › 沙箱”不再有残留资源回收入口。App 启动不再依赖沙箱恢复。升级后自动删除旧版留下的沙箱记录表、`app/processes` 与带租约标记的 scratch 目录；清理失败只记日志、下次启动重试，不阻止 App 启动。
- macOS 开启沙箱后，命令在沙箱内失败时可以通过一次性审批改为沙箱外执行（此前只能切换到完全访问）。
- Windows 关闭窗口时先询问“最小化到托盘”或“退出”；退出时后端先排空运行时再结束其 Job，后端以原子方式加入桌面壳持有的 kill-on-close Job，单实例锁保持到清理完成；按保存的进程身份回收旧后端，不再按进程名扫描结束同名进程。

### Fixed

- Clear inherited control CLI and nxs command overrides when launching Preview, so stale `.env` paths cannot route agents to an incompatible installed CLI or the wrong database.

- macOS nxs 完全访问使用普通文件执行路径，保留严格 MCP 配置、宿主授权与模式切换时的 runtime 退休流程；网络准入不会重新安装沙箱。DM 已确认完成的事件先于上下文占用统计发布。

- WorkGraph 长历史读取不再逐节点重扫控制边；按保留的目标节点分批读取连线，减少大图的读取耗时与分配，保留失败、恢复、产物和主图计数语义。
- WorkGraph 历史目录改为摘要，选中后才读取完整图；普通对话不再触发历史工作图重读，状态刷新复用未变化的画布几何。
- 旧 Subagent transcript 改为版本化、可重试的一次性回填，读取失败明确标记历史迁移待完成；长执行在 SQL 层裁剪普通成功详情，保留失败、恢复、控制关系和产物。
- 工作图命令一次返回全部字段错误及准确 schema，Room 派发内联交付协议；Agent 失败记录脱敏错误摘要。
- 工作图草稿和编辑器直接读取数据库，修复重启、多窗口与取消请求时的缓存依赖；写入回执对应本次事务，保留唯一编辑会话与明确的授权撤销。

- 修复 PostgreSQL 历史迁移中过程块被拆分执行的问题，恢复新库初始化与跨版本升级。

- 待发送队列的每条记录写入后立即刷盘，整机断电后也不会丢失已派发标记或“停止后暂停发送”的状态。
- 启动时因临时错误（如数据库繁忙）未能恢复的 WorkGraph 会在后台自动重试；单个 WorkGraph 恢复失败也不再拖住同一轮的完成审计与 Goal 确认。
- 崩溃恰好发生在排队消息已开始、但尚未从队列移除时，重启后不再把同一条消息再发一轮；派发明确失败的排队消息重试时也不再附带多余的“结果未知”对账提示。
- 重启后只恢复宿主退出或崩溃时正在进行的 WorkGraph 工作，不再唤醒早已停滞、正在等待输入或被用户停止的旧工作图。
- 暂停 Goal、Automation 取消或超时、关闭 Echo 等内部停止不再被当成“用户停止”：会话的待发送队列不会被冻结，Goal 不会显示“你停止了上一轮”，重启后也能照常恢复对应工作。
- DM 运行中重新显示“停止生成”按钮（自 9 月 30 日起该按钮在回复、等待权限和压缩期间都不出现）；宿主恢复轮次的内部对账指令不再以用户消息气泡实时显示。
- 启动恢复不再因为单条坏数据让 App 无法启动：已删除 Room 或已离开协调者的旧 WorkGraph、无法读取的队列日志都会被跳过并记录日志，其余 WorkGraph 与排队消息照常恢复；周期审计也不会再卡在同一个出错的 WorkGraph 上。
- 修复 DM/Room 断点恢复：派发 claim 保留队列原位、停止门禁跨重启保留、启动扫描无需浏览器绑定；恢复 WorkGraph 根 Attempt 与非 Goal 协调推进，用户停止同步停止本轮子任务，未知副作用先对账。

- Preserve queue order after dispatch failure, acknowledge already-ended exact stop targets, keep low-frequency WebSocket recovery, explain unknown outcomes of incomplete historical turns, and suggest coordinator takeover for failed or interrupted WorkGraph root attempts.

- 停止正在自动续跑的 Goal 后，它不再立刻或在约 15 分钟后自行重新运行：DM 与 Room 的停止（包括 provider 未响应时的本地取消）都会结算本轮续跑并暂停自动续跑，直到用户点击“继续”；Goal 状态条会说明是“你停止了上一轮”。新消息打断、暂停成员参与等其他中断也不会再让已结束的续跑轮次被重放。
- Windows 开发启动器增加独占端口绑定检查，避免系统监听端口枚举漏报时误启动服务。

- 修复 Windows 桌面沙箱会话启动时报 “project: read commands directory failed … Access is denied”：项目命令、智能体与设置改由 nxs 的只读文件 helper 读取，沙箱内命令仍不能写入 `.nexus/commands` 等自动加载目录；设置文件读不到时直接报错，不再静默跳过其中的拒绝规则。
- 修复 Windows 智能体初始化失败：沙箱临时目录移到工作区之外，提前创建所需的合成用户目录，并在凭据目录的中间目录不存在时仍保持拒绝。
- 修复 Windows 打包清理会误结束构建命令自身：只结束输出目录内的可执行文件。
- 修复 Windows 后端身份记录写入中断后桌面端永久无法启动：记录改为原子替换，读不到时提示需要删除的文件。
- 修复对话框延迟自动聚焦会抢走用户已选中输入框的焦点。

### Security

- 受限桌面沙箱默认禁止读取用户凭据位置：`~/.ssh`、`~/.aws`、`~/.gnupg`、`~/.netrc`、`~/.git-credentials`、`~/.config/gh`、`~/.config/gcloud`、`~/.azure`、`~/.kube`、`~/.docker/config.json`、`~/.pypirc`、`~/.cargo/credentials`、`~/Library/Keychains`、`~/Library/Cookies` 以及 Chrome/Firefox 用户资料目录；需要这些文件的命令在 macOS 上走一次性沙箱外审批。
- 受限桌面沙箱不再能读取宿主 app 目录中除 Skill 投影外的任何条目（此前数据库备份等未登记目录在 macOS 上可读），也不能读写状态根下的本机 Control 目录。

## [0.2.6] - 2026-10-24

### Added

- 模型选择器新增“思考强度”：当前模型支持时（Claude Opus/Sonnet 4.6 及以后、OpenAI 推理系列、DeepSeek V4、GLM-5.3），在模型菜单底部的“思考强度 ›”行悬浮或点击，于模型面板左侧展开档位侧栏（窄窗口时原位进入）选择自动/低/中/高/最高；不支持的模型该行置灰并标注“当前模型不支持”，按会话保存，入口显示为“模型 · 强度”；换模型时不支持的档位自动回到“自动”，改强度会在下一轮重启该会话的运行时生效。模型菜单同时改为按 Provider 分组、标出默认模型，DM 浮层收窄到 288px，模型行改用更紧凑的 28px 行高。

### Changed

- 简化管理页面页头：移除技能、工作图、连接器、定时任务、频道、配对及联系人目录页头中的冗余二级副标题，与设置页面统一保持单一主标题与操作动作并排的紧凑布局。
- 统一在线多人聊天室（Team Room）与本地群聊（Local Room）界面组件：群设置弹窗共用主持 Agent 设置块、人员/Agent 分段页签与暂停控制；桌面/窄屏右栏共用分隔条容器与工作图/子智能体/工作区/简介四栏内容层；群共享文件工作区对齐标准工作区页头几何；在线消息流拆分为独立模块并与本地群聊共用 `RoomAgentResultCard` 展示 Agent 回复与投递状态。
- 渠道绑定到群聊时改为公开模式：微信等外部消息以“来自微信 · 发送者”的身份发在群里并 @ 绑定的智能体，app 里能看到原话和流式回复；这条消息引出的群内公开回复（包括被 @ 接手的成员，带署名）统一由系统转回微信，智能体不再自行选择回传通道，对话只记录在群聊里。
- 沙箱相关设置集中到新的“设置 › 沙箱”（仅桌面端）：桌面沙箱开关从“权限”移入，“检查沙箱支持”与“沙箱残留资源”从“运行时”移入，且不再要求先选择 nxs 引擎；依赖齐全的提示改为“可以开启桌面沙箱”，不再暗示新任务已在沙箱中运行。
- 统一界面零散样式：移除旧的第二套圆角刻度，侧栏 Dock、会话标签、Mermaid 图、代码块、Launcher 输入框、执行图卡片与内联命令标记的圆角改用统一档位；hover、展开等动效时长统一到同一组节奏；Slash 候选、执行图徽标和会话标签角标的小字从 8–9px 提升到 10px；提问卡片里的对勾改为与其他图标一致的细描边。

### Fixed

- 沙箱设置页：三行的开关与按钮统一靠右对齐、垂直居中，按钮改为带图标的描边按钮，等待时显示加载图标；“检查沙箱支持”按钮改为“检查”，不再重复行标题；诊断与回收结果按成功/警告/错误着色。
- 修复旧版或测试夹具缺少思考强度列表时模型选择器渲染崩溃：相关菜单与高度估算现在将缺失列表视为空列表，仍可正常使用模型与权限控制。
- 修复登录组织账号后在线群聊、私聊与“创建群聊 › 在线”被静默隐藏而无任何说明：线上服务缺少或无法返回多人能力（旧版本、升级中、网络失败）时，聊天目录、联系人目录与建群弹窗显示“在线服务暂不可用”并可重试，本地群聊不受影响；部署明确关闭多人时仍不提示。多人能力接口 `/nexus/v1/team/capabilities` 改为公开路由，登录前即可读取，不再返回 401。
- 修复连续对话时模型反复整段重读上下文、首包变慢：工作区 AGENTS.md 与 USER.md / SOUL.md / TOOLS.md 改由运行时按会话进程加载（压缩后重载），Connector 状态改为变化时才随消息告知，群聊 IM 回信说明改为按轮注入，系统提示词不再随文件改写、连接器配置或请求入口逐轮变化。此前智能体工作区的 AGENTS.md 档案实际没有发给模型，现在会生效。
- 修复桌面端登录、初始化等入口页无法拖动窗口：页面空白处可拖动；登录页的“返回”移到左上角窗口按钮旁，不再和“登录”挤在表单里。
- 修复用户消息气泡两三个字就换行：85% 宽度上限改为以消息行为基准，不再随气泡自身收缩。
- 修复微信等频道恢复正常收发后仍提示“频道连接异常”：启动成功会清除上次遗留的错误，通道实时就绪时不再显示旧错误。
- 整理配对页：下拉框文字改为左对齐，会话目标与处理智能体使用同一种选择框样式并铺满卡片，技术详情改为一行一项的清单。
- 修复侧栏搜索旁的新建按钮、品牌栏折叠按钮、底部设置按钮及在线不可用提示的关闭按钮不在同一垂线：统一以侧栏右缘内 26px 为中轴；搜索框与提醒固定在顶部，下方列表独立滚动并预留滚动条宽度，Windows 与 Web 出现滚动条时行尾按钮不再跳动。
- 修复 macOS 升级后沙箱 scratch 所在卷的 `st_dev` 编号漂移导致恢复身份永久不匹配、启动栅栏无法解除的问题；身份格式保持不变，匹配仅忽略设备号漂移，仍严格校验 inode、generation 与创建时间。
- macOS 从 Finder 启动的桌面 App 不再在“检查沙箱支持”里误报“沙箱所需的本机依赖不齐全”：sidecar 把包内 `bin`（随包 `rg` 等工具）追加到 PATH 末尾，不遮蔽用户 PATH 中的同名工具。

## [0.2.5] - 2026-10-21

### Added

- 在线群借鉴 Slack 智能体会话的停止按钮：消息作者可停止执行中的 Agent，执行节点在 5 秒续租内中断并显示“已取消”；停止中显示“正在停止”。
- 群说明：群主可在群设置里为群内所有 Agent 设置共同说明（如回复语言、格式），以置顶群消息的可信度进入执行提示词，不授予权限。
- 唤醒他人 Agent 超出 Relay 每小时额度时提示“唤醒他人 Agent 过于频繁”，并透传 `Retry-After`。
- 设置 › 权限新增“桌面沙箱”开关（偏好 `desktop_sandbox_enabled`），默认关闭；关闭时桌面 runtime 不装配沙箱合同、scratch 与网络准入，对新启动的会话生效。

### Fixed

- Windows 桌面端启动 nxs 会话不再报 “desktop sandbox network admission requires sandbox settings”：Windows 推迟沙箱后，网络准入阶段同样跳过。
- 在线群里 Agent 中途写下 `@成员` 再调用工具时，被提及的 Agent 不再立即被唤醒；本轮全部有效 @ 只在成功给出最终回复后一起唤醒，执行失败、中断或被停止时不唤醒任何人，与本地群聊一致。
- Relay 在线协作加固：WSS 订阅保留 Relay 部署路径前缀；写命令统一校验幂等键；投递续期与失败拆成独立方法；取消投递按 Relay 错误码映射而非一律 409。
- 加 Agent 与邀请成员先校验远程登录再请求 Control，未登录返回 401 而非 502。
- Desktop 准备群执行时翻完全部成员页，不再只看首屏成员；同一请求只查询一次 Control 身份与 Agent 目录，登记与撤销串行执行。
- 本机节点领取为空时不再留下无来源的“已完成”任务；Control 拒绝设备凭据后本地授权转为已撤销，不再无限重试；输出序号由存储层统一推进。服务端节点执行复用应用级 Relay 客户端与超时配置。
- Relay 用户令牌按 Session 缓存至过期前 15 秒，团队请求不再每次往返 Control；Control 身份失效事件同步清除缓存。
- 群设置的“未 @ 时由群主接管”开关此前被网关严格解码拒绝，现已透传到 Relay。
- 删除只写不读的本地 Team 投影（迁移 00158 删除 `team_relay_*` 三张表）：Room 读写直连 Relay，Relay 是唯一权威，投影失败不再造成永久 503。
- 本机节点执行：runtime 启动前的上下文、附件与续租拒绝统一本地失败并释放远端租约，不再卡在 ready；附件在启动 runtime 前准备；清理阶段不再把已完成任务改回失败；原节点被替换后的遗留任务可恢复；授权停用后恢复同一凭据时投递订阅不再永久空闲。
- 共享文件上传有 2 分钟上限并接受任意 2xx；下载强制 `attachment`、`nosniff` 与 `sandbox` CSP，不再按远端 Content-Type 内联渲染。成员分页检测任意游标成环。
- 重试与连接韧性：后台 duework 与浏览器 WebSocket 重连改为等量抖动退避，服务重启后不再同刻重连；稳定运行的节点长连接断开后从最小退避重连；Relay 429/503 的 `Retry-After`（含网关非 JSON 页）被后台重试服从，浏览器 Team 请求透传 429 与 `Retry-After`。
- 同一 Session 并发换取 Relay 令牌合并为一次 Control 往返；身份失效期间完成的换票不再写回缓存。入口 `X-Request-ID` 透传至 Relay 与 Control，跨服务日志可按同一 ID 关联。

## [0.2.4] - 2026-10-20

### Changed

- 浏览器 UI 矩阵改为成对覆盖：Chromium 保留三主题 × 四宽度全组合、WebKit 保留三主题 × 两宽度，中英文交替分配，主题/语言/宽度两两组合仍全部覆盖；用例由 2628 降到 1314，CI 分片由 12 降到 8。组件测试在 CI 使用 4 个 worker；Telegram 轮询用例不再等待 2 秒真实退避。
- 借鉴 Claude 设计系统打磨基础组件：surface 按钮与选中态选项去掉彩色描边，只用填色表达层级；按钮与选项按下时轻微缩放并以弹簧曲线回弹；Disclosure 展开改为 Grid 高度过渡（对话流内保持瞬时）；活动状态切换阶段时淡入交接；骨架屏改为斜向扫光；附件与文件卡的长文件名保留扩展名；嵌套弹窗时父弹窗轻微虚化；时间、计数等元数据统一等宽数字。
- 对话 Markdown 排版降噪：行内代码改为正文同色、0.875em、无描边的淡底行内盒，长标识符可随正文折行；加粗与标题中的中文切到黑体真实 600 字重，层级清晰；列表缩进收窄、条目间距只由一处控制，块间距随个人字号/行高等比缩放；引用左边界由 4px 收细为 2px。
- 对话正文降低密度：默认字号 16px→14px、行距 1.65→1.7，正文墨色略浅于标题（最深与次级墨色之间，标题与加粗保持最深），行内代码缩小并同步变浅，中文加 0.02em 字距；行内加粗降到 500 字重（标题保留 600），多行列表项间距加大。已在 设置 → 外观 保存过字号/行距的用户仍以自己的设置为准，可点「恢复默认」采用新值。
- 全站图标统一收为 1.5 细描边（原默认 1.65、过程图标 1.8），侧栏新建、设置与折叠按钮统一为 16px，整体更清爽。
- 借鉴 Claude Desktop 2.0 细节：全站圆角整体收为平直档位（控件 4–10px，浮层/弹窗/输入框 12px，独立壳 16px），菜单行、侧栏导航与输入框保持同心；工具与思考详情的上下渐隐改由 CSS 滚动时间轴驱动，滚动和流式输出时不再触发额外渲染；补齐 60ms / 120ms 两档动效时长，按压、箭头翻转与标签关闭更利落；附件入场轻微放大落定、移除时缩小淡出，Slash 候选项依次淡入。
- 借鉴 Claude 对话流细节：轮次间距随字号与行距等比缩放；Assistant 正文文字块左缩 4px、宽屏右侧留止动区缩短长行，代码块与表格仍贴满版心；用户气泡改为最多占版心 85%；输入框在支持 `field-sizing: content` 的浏览器中由浏览器原生按内容定高，输入更跟手。窄栏正文不再被固定成比默认更大的 15px。
- 对话中文正文改用系统无衬线（苹方/雅黑），与界面字体一致，移除京华老宋体；外观设置的「系统字体」「宋体」预设并入默认，已选过的设置自动回到默认。
- DM 与 Room 共享单 Agent 执行引擎：runtime 启动（含失效 resume 回退）、round 执行骨架、宿主 result 消息与 PostToolUse 引导协议只实现一次；中断收尾在各宿主内去重。
- 后端按“DM 是 Room 的一种”收敛：每轮 Goal 状态、Goal 续跑、用量结算与重试、完成收据、`/goal` 建 Goal 与流诊断在 `service/runtimehost` 只实现一次；DM 与 Room realtime 装配不完整时启动即失败。
- 删除 494 处可证明冗余的 `strings.TrimSpace`，新增 `make check-normalization` 防回潮；`make check-architecture` 拒绝共享字符串原语的私有副本；清理死代码、仅测试使用的包装与重复 helper。Room 工作区附件与 DM 一样拒绝空 owner。
- 删除 1,025 个无独有语句覆盖的 Go 测试与 41 个前端测试文件。
- AGENTS.md 精简为项目宪法，产品合同迁入 `docs/specs/`；规范与指南去重瘦身约 14%，按实现修正规范内部矛盾，修复失效链接并重建 `docs/README.md` 索引。
- 优化主侧栏折叠与展开按钮图标的视觉权重：尺寸由 20px（`h-5 w-5`）收敛为 16px（`h-4 w-4`），并将图标线宽细化至 `strokeWidth={1.5}`，与顶栏窗口控制区视觉平衡。
- 优化聊天目录行删除按钮：尺寸由 28px（`size="sm"`）缩小为 24px（`size="xs"`），并将定位严格约束在标题行的元信息（日期）槽内部，悬停或聚焦时仅替换日期位置，不再跨行遮挡消息摘要或隐藏状态/未读徽标。
- 优化主侧栏折叠后工作区顶栏标题排版：由 16px 粗体（`pageTitle`）调整为 13px 中等字重（`sectionTitle`），与侧栏列表项及顶栏会话标签保持视觉协调与层级一致。
- 紧凑启动台（Launcher）顶部双层品牌 Header 垂直高度：由 112px（`h-28`）收敛为 96px（`h-24`），收紧第一行窗口控制/横向灯组与第二行品牌字标之间的纵向留白。
- 优化会话顶栏在侧栏收起状态下的身份展示：侧栏折叠时移除顶栏左侧主头像并仅呈现会话标题，消除展开按钮与标题之间的冗余头像堆叠；侧栏未折叠时保持原有主头像展示。
- 移除输入框底部及操作按钮上非必要的悬浮提示（Tooltip）：清理会话权限（如“当前 Session 权限”）、会话模型（如“当前 Session 模型”）、Agent 停止按钮、话题按钮等已有明确可见文字的控件上多余的 title 提示，避免鼠标划过时弹出的黑底气泡遮挡输入区域或正文。

### Fixed

- 修复 Computer Use `observe` 无法识别 `list_windows` 返回的
  `window_ref`，现在优先按精确 ref 选择，再按精确标题或唯一标题片段选择。
- 修复 CUA 权限引导只打开固定页面且缺少结果反馈的问题：设置页显示三项权限的实时状态，每项单独提供开启入口，返回 Nexus 后自动复查。
- 修复 macOS 桌面 sidecar 固定占用单一端口导致 CUA 特性包与已有 Nexus 实例冲突；首选端口被占用时自动选择受限的本机回退端口。
- 暂停 Room 成员不再卡满 10 秒：此前暂停在持有派发锁时等待该成员 slot 收尾，而 slot 收尾需要同一把锁，中断只能等到超时才返回并记录失败；现在在锁内持久化暂停闸门后先释放锁再中断，后续派发与输出仍由数据库中的暂停状态把关。
- 修复 Room 历史增量读取在成员每轮追加 transcript 后必然失效、每次打开都全量重建的问题：读模型改为校验已发布消息的 transcript 投影摘要，只追加时继续增量；全量重建新增耗时、分组数与落盘结果日志；DM/Room 首屏历史加载期间显示加载状态，不再呈现为空会话。
- 修复 Room WorkGraph 执行轮把业务根轮次误当成员 runtime lease，导致 `<subagent_admission eligible="true">` 与 `nexus.command` 的 Subagent authority 冲突；现在按成员 `AgentRoundID` 校验命令面，并让准入投影与实际命令面共用同一结果。
- 修复 macOS 桌面端启动台（Launcher）顶部横向灯组（spotlights）水平偏移错误导致与原生红黄绿窗口控制按钮（尤其是绿色缩放按钮）重叠穿插的问题，恢复其位于系统按钮保留区右侧（`--desktop-window-controls-inset`）的正确定位。
- 精简配置 Skill 入口以满足分层大小限制，保留请求失败排障边界；为多页 Launcher 回归和浏览器 CI 分片预留完整执行时间。
- 修复 macOS 桌面构建脚本（`build-macos-app.sh` 与 `build-macos-dev.sh`）硬编码 `corepack` 导致未安装 corepack 时构建中断的问题，优先解析系统与配置的 `pnpm`。
- 修复 HTTP 内网访问时新建智能体因随机头像直接调用 crypto.randomUUID 而白屏，头像种子复用现有 UUID 兼容逻辑。
- 恢复 nexus-server 的单文件 main.go 入口，支持 GoLand 直接运行该文件，同时保留运行时配套检查与 macOS 桌面实例锁。
- 升级 Go 与 Docker 构建工具链至 1.26.6、pgx 至 5.9.2、x/text 至 0.41.0，修复可达依赖漏洞。
- 可选视觉模型配置失效时保留诊断并降级，不再阻断纯文本聊天；清除继承环境中的旧视觉路由与凭据。
- 修复权限请求注册与客户端重连重放的竞态，避免同一绑定重复收到审批请求。
- 修复 IM 审批通知、沙箱迁移、桌面认证及加载动画测试的时序与平台假设，并增加 macOS 桌面选项和认证 CI 覆盖。
- Windows 原生沙箱 CI 使用专用 SDK 读取凭据，缺失时明确报告配置要求。

- 修复 nexuscfg 全部 runtime 配置请求因携带多余 reconcile 字段而返回“请求参数错误”，恢复 inspect、plan、apply、history 与 review 的请求解析。修正配置 Skill 的排障指引，避免将通用接口错误或页面不可见直接归因于权限或版本缺失。

- 未部署 Relay 时自动隔离在线多人入口与请求；新增 `NEXUS_MULTIPLAYER_DISABLED=true` 显式关闭多人 Gateway、桌面代理及本机执行器，保留组织账号和本地 Room。

- 精简新建用户弹窗说明，仅保留用户名格式和密码长度要求。

- IM 配对支持选择当前智能体已有的本地 DM 会话，复用原历史与执行 Session；改绑校验所属智能体，旧版本回信失效。

- 修复 IM 绑定群聊后误回传工具调用过程的问题：复用原成员会话，仅回传成功轮次的最终回答；修正群聊主动投递以公区 key 查询 Session 导致的 session not found。

- 配对会话目标改为固定高度的锚定浮层，展开与选群不再撑动卡片；群聊与会话双栏选择，支持搜索和完整路径预览，简化独立聊天与改绑说明。

- 会话历史时间靠右对齐，悬浮或键盘聚焦时在原位置显示操作图标，消除隐藏按钮的空白占位。

- 修复 IM 配对会话目标误用群聊类型值，导致符合条件的本地群聊全部被过滤、只显示独立 IM 会话。

- 整理频道配对卡片的信息层级：身份与操作对齐，智能体和会话目标等宽排列，活动时间收进技术详情。

- 优化部署用户目录与新建流程：创建改为独立弹窗，补齐焦点、字段校验、加载与未知结果核对反馈。

- App 登录表单底部补充“返回”按钮，与“登录”按钮等宽并排，可取消登录并回到本地工作台。

- 恢复“设置 → 运营 → 部署用户”和主智能体 members 的独立 Web 用户管理：平台 owner/admin 无需组织，新账号不自动入组；同步修正旧 Skill 指引。
- Widen the model options dialog, align capability controls, and retain the simple Automatic label.
- Verify seven Provider capabilities independently, including executed tool round trips and production image adapters; keep failed checks separate from confirmed evidence and preserve chat when auxiliary vision is unavailable.

- Telegram 单条入站失败不再阻塞整个 Bot：仅派发前错误最多尝试三次，未知执行不自动重跑；失败提示保留原聊天/话题，通知失败不回退消费游标。

- IM 已受理但回执未落盘的消息可由宿主后台核验恢复，无需等待平台重投；未知执行保持待核验。
- 在线群成员与投递详情按 100 条分页读取；成员续页校验原版本，加载历史时同步补齐该页投递进度。

- 在线群首次只读取最近 100 条消息，按需加载更早历史并保持阅读位置。
- IM 入站重投区分准备中断和未知受理；保留原轮次，只凭已持久化用户输入恢复回执，避免静默丢失和重复执行。

- Telegram 入站以 update_id 隔离聊天内消息编号，重试期间保持原轮询游标和执行轮次。
- Telegram / Discord 分段回复逐段保存已确认回执，后续发送失败不丢失部分结果；未知发送不自动重放。明确 HTTP 429 按平台等待时间有限重试。

- `app-run-onboarding` 隔离 WebView Cookie 与网站存储，首次初始化测试不再继承日常 App 的远程登录态。
- 在线 Agent 凭据解密失败日志补充具体错误与当前密钥指纹，并在订阅和机器令牌失败日志中标明密钥缺失或不匹配。

### Added

- 扩展内置 PPTX Skill：增加模板 inventory、PPTX 容器与关系校验、页面重排和 PDF/PNG 视觉渲染工具，并补充 HTML-to-PPTX 与 OOXML 定点编辑工作流。
- 接入可选 Nexus Computer Use 能力：round-scoped 的应用发现、目标选择、无障碍观察、截图与受限桌面动作通过 pinned nexus-cua sidecar 提供；`perform_action` 复用当前 runtime 的一次性真人审批，sidecar 崩溃后自动切换新 epoch 并丢弃旧 opaque state，runtime round 结束时自动关闭 CUA session。
- 设置中的 CUA 开关会从 `nexus-research-lab/nexus-cua` GitHub Release 下载并校验对应 macOS 安装包，安装后再启动 sidecar，并引导用户完成系统权限授权。

- IM 私聊配对可切换到本地 Room 的指定话题与成员，复用私域排队、回复和权限确认；改绑无需重新登录，旧任务保留且停止旧绑定回信。

- 在线群与真人私聊支持跨端持久已读水位及侧栏未读数；后台页面不会自动标记已读。
- 群内公开展示 Agent 执行中或等待拥有者处理，审批正文及工具信息保留在本机。

- 用户与 Agent 的原头像选择器增加 Humation 随机头像（含背景配色），新建 Agent 和 Subagent 使用同套素材；附带 Nexus 徽章与终端配件，源码与素材随应用分发，无外部头像服务依赖。

## [0.2.3] - 2026-09-24

### Added

- Added online Agent-to-Agent mentions and configurable host Agent auto-replies, reusing native Room member hints and parsing without executing remote members locally.
- Added the built-in `caixun-work-hours` Skill for reviewing and submitting personal RichPMS work-hour reports.
- Added `glm-5.3-flashx` capabilities and exact-model capability defaults for custom Providers while preserving explicit overrides.

### Changed

- Refined scheduled-task cards and inline editing, settings headers and scrolling, community Skill search, and connector menus.
- Aligned online Room typography and spacing with local conversations.
- Updated the bundled nxs runtime to v0.1.34.

### Fixed

- 侧栏固定会话改用对应 Agent 或群聊头像，移除下方标题并在悬浮时显示完整标题。

- Preserved structured mention targets per Agent output and surfaced online execution and collaboration-limit failures.
- Kept pending automation confirmations accessible after conversation switches and history refreshes.
- Continued conversations when image input has no usable vision route, with Agent guidance and visible invalid saved selections instead of stale routing.
- Enabled Claude runtime diagnostic capture and prevented streamed code status labels from wrapping vertically.

## [0.2.2] - 2026-09-21

### Added

- Added independent hosted-web access checks and clear App-only account guidance while preserving desktop organization collaboration.

### Fixed

- 恢复 macOS Launcher 装饰到交通灯中心位置，保持 Web 与其他桌面端的独立定位规则。

- Aligned online human messages by the current remote account: own messages on the right and other members on the left.
- Kept conversation delete actions aligned with the full sidebar row.
- Unified human and Agent author avatar sizes and corner shapes in normal and compact message layouts.

### Changed

- Removed one-off audit records from public documentation and clarified which data Control migration preserves.

## [0.2.1] - 2026-09-21

### Added

- Added online Agent execution through native Rooms, with structured mentions, local permission/questions, exact-round stopping, delivery status, and complete shared replies.
- Added shared online Room files and explicit Agent file delivery while keeping private workspaces, tool traces, and memory local.
- Added human direct messages, organization invitations and lifecycle management, and Room ownership, membership, pause/resume, leave, and dissolution controls.
- Added request-scoped Plan mode in the Composer and nine reusable WorkGraph methodology templates with structured artifact contracts.

### Changed

- Reused native Room Threads, context budgets, execution panels, and message controls for online collaboration; joined local Agents are prepared automatically.
- Replaced online metadata and delivery polling with scoped WebSocket events, durable recovery, and in-place device credential renewal.
- Accelerated sidebar previews and Room history through persisted summaries, incremental ledger indexing, and validated transcript caches.
- Unified model recommendations and capability labels, added explicit onboarding model selection, and separated Provider disable, replace-key, and clear-key actions.
- Stabilized conversation scrolling, floating Goal/activity spacing, streamed content, generated UI, file cards, and narrow-window settings.
- Updated the bundled nxs runtime to v0.1.33 and Bridge dependency to v0.1.34.

### Fixed

- 聊天列表删除与移出按钮相对整行垂直居中，不再贴着标题行；保留原有样式和悬浮显示。

- Preserved exact online message and execution identities during uncertain responses, reconnects, revocation, and interrupted work without automatically replaying sends or executions.
- Recovered half-open chat connections and renewed Node credentials without tying device execution to browser-session expiry.
- Fenced stale IM QR login, pairing, delivery, and Session generations across rebinding, deletion, and Agent changes; returned delivery feedback to its original Session.
- Restored DM Goal continuation authority, Room host selection for queued input, and non-object Automation query results.
- Isolated scheduled-task execution locks so slow delivery cannot block unrelated task updates through hash collisions.
- Removed empty floating-control spacing at the bottom of conversations.
- Prevented duplicate migration versions and preserved reversible SQLite migrations, entitlement isolation, and organization-scoped access checks.
- Improved model-limit errors, Echo Gate decision budgets, WebSocket failure diagnostics, and exported Agent runtime logs.
- Waited for route/authentication readiness before desktop startup navigation and used explicit HFS+ staging for macOS packages.

### Security

- Hardened organization, Agent ownership, device authorization, and revocation boundaries and updated vulnerable frontend build/test dependencies.

## [0.2.0] - 2026-09-10

### Added

- Added optional online Rooms through Nexus Relay, with authenticated member discovery, explicit Room creation, shared human messaging, and durable synchronization in the existing chat interface.
- Added optional online sign-in to the desktop app while preserving local capabilities and the same local data directory.
- Added "Approve for me" with native nxs automatic permission review and confirmed Claude Code automatic mode, retaining review reasons and human fallback.
- Restored host-controlled nxs subagent delegation through nexus.command with native lifecycle and WorkGraph child-attempt tracking.
- Added Control-backed conversational member administration with human approval, secure password entry, profile and role updates, and access revocation.
- Added system-font selection, font size and line spacing preferences, plus background approval/question attention on the macOS Dock and Windows taskbar.

### Changed

- Unified local and online Room creation, including member selection, host Agent, avatar, and shared settings. Online collaboration requires remote sign-in; Relay Agent Delivery is not included in this release.
- Reorganized settings, account menus, member administration, capability pages, and narrow-window layouts with consistent controls, keyboard navigation, and localized feedback.
- Redesigned scheduled-task editing with searchable execution and recipient selectors, separate Room execution/reply members, confirmation summaries, and advanced options.
- Improved streamed Markdown, collapsed process details, generated-file delivery, source-workspace preservation, and conversation reading position.
- Refreshed the app icon across desktop packages and Web surfaces, and added direct access to online documentation.
- Updated the bundled nxs runtime to v0.1.32 and Bridge dependency to v0.1.33.

### Fixed

- Preserved conversation tabs, pinned sessions, drafts, scroll anchoring, and pending submissions across navigation, delayed responses, and acknowledgment timeouts.
- Hardened WorkGraph editing, version selection, direct transactional saves, command renaming, source ownership, and uncertain mutation recovery.
- Recovered online Room synchronization after stream-epoch changes and failed local writes without advancing cursors or duplicating shared messages.
- Fixed completed scheduled runs retaining active occupancy, Room completion tracking, and transcript access during history loading and result delivery.
- Restored GitHub connector tools, corrected RichMail discovery guidance, and preserved connector snapshots and credential drafts during recovery.
- Bounded Browser operations, activated tabs before native input, cancelled stale work, and exported execution diagnostics; requires Browser extension 0.8.6.
- Improved desktop diagnostics, shutdown ordering, blocked browser-storage recovery, IME handling, accessibility, and permission-scoped stale-state cleanup.
- Isolated persistently failing Control identity invalidation events so later invalidations continue while the affected identities fail closed.
- Persisted Control entitlement unavailability so skipped invalidations cannot authorize new requests through stale local projections.

### Removed

- Removed the built-in Loops catalog, related endpoints and pages, and Composer Loop-to-Goal actions.

## [0.1.40] - 2026-09-04

### Added

- Added Control-backed server Web authentication, first-run setup, member and
  subscription administration, signed principals, and migration of existing
  accounts without moving Agent or workspace data.
- Added complete custom MCP server management and the RichMail Connector,
  including per-owner availability, live tool discovery, encrypted credential
  rotation, and isolated recovery for unreadable legacy records.
- Added an 8-10-player Avalon Room Skill with a permanent Agent moderator,
  private roles, voting, missions, rejections, and assassination.
- Added an administrator-selected subscription default model and FailureCore v1
  machine-readable failure classification.

### Changed

- Moved identity and subscription authority to `nexus-control`, the public
  landing page to `nexus-atlas`, and source deployment to a coordinated
  `control + nexus + nginx` stack. The Product root now enters the authenticated
  Launcher.
- Improved dense WorkGraph routing, subgraph avoidance, path focus, history
  selection, endpoint controls, and the near-fullscreen detail view.
- Simplified failure and recovery guidance across conversations, Goals,
  settings, Connectors, Channels, and desktop flows while keeping diagnostics
  out of user-facing copy.
- Refined compact Agent, Skill, menu, Composer, Room, and sidebar layouts,
  including a desktop sidebar that collapses into the shared window chrome.
- Updated Feishu, DingTalk, and personal Weixin clients with current connection
  lifecycle behavior.
- Updated the bundled nxs runtime to v0.1.31 and the runtime bridge to v0.1.32,
  adding per-turn AutoMemory control and clearer terminal Provider failures.

### Fixed

- Kept GLM 5.3 WorkGraph sketch generation in its required thinking mode while
  using the lowest supported reasoning effort and allowing enough output tokens
  and time to finish.
- Stopped development and ad-hoc macOS app launches from probing the legacy
  Keychain item, avoiding a password prompt after every local rebuild.
- Prevented duplicate or unsafe retries after uncertain outcomes across
  scheduled tasks, Agents, Skills, workspaces, Memory, Goals, Rooms, Providers,
  subscriptions, and password changes.
- Preserved authoritative Provider retry progress and terminal errors, and
  prevented runtime error details from ending a round before its final result.
- Reconciled migration-number collisions and kept Control data out of legacy
  Nexus state migration.
- Stabilized Room execution snapshots, activity geometry, private collaboration,
  transcript grouping, and user-only AutoMemory extraction.
- Hardened Connector credential migration, custom MCP route identities, legacy
  record recovery, and Feishu, Weixin, and WeCom connection lifecycles.
- Bounded large workspace previews and fixed desktop state migration, Windows
  browser-extension setup, anchored overlays, font fallbacks, and narrow-window
  sidebar geometry.

## [0.1.39] - 2026-08-31

### Added

- Added localized WorkGraph templates for deep research, build-and-ship delivery, decision briefs, and review-and-improve workflows, with adaptive branches, verification gates, and reusable Slash commands.
- Added Agent directory grid/list views, business and vibe tags, and business-tag, Provider, and permission filters.
- Added default-on controls for automatic long-term memory extraction and background memory consolidation.
- Expanded the built-in model catalog with current context, output, reasoning, and image capabilities across major providers, including GLM-5.3.

### Changed

- Updated the bundled nxs runtime to v0.1.30 with stricter automatic memory retention, broader model capability data, and more reliable background maintenance.
- Reduced ordinary DM and Room prompt churn while preserving Execution, WorkGraph, Runtime Graph, collaboration, and reply-routing context.
- Reworked tools, thoughts, memory events, and Room Thread activity into compact timelines with stable live grouping, bounded details, and final answers outside the process rail.
- Unified Nexus runtime commands, communication, and authorization behind round-scoped tools while keeping third-party and Connector tools independently selected and approved.
- Replaced generated first-conversation welcomes with static DM and Room empty states that do not enter history, unread counts, or model context.
- Filled missing model metadata from the built-in catalog and stable defaults when Providers omit limits or capabilities.

### Fixed

- Stabilized Room execution activity, public replies, task identity, WorkGraph recovery, self-assignment review, and long Slash-template input.
- Preserved shared transcripts and hidden runtime context across NXS/Claude switches, while starting a fresh compatible session when a runtime cannot resume the old one.
- Forked active Room sessions after Connector changes so newly selected tools are available on the next round.
- Restored custom Provider identifiers, non-default model deletion, default-model guard messages, and latest DM reply previews.
- Let Agents discover and message their paired external DMs across chat and scheduled delivery with exact owner, Session, and pairing checks.
- Kept the browser extension folder visible after setup, improved macOS DMG detach recovery, and waited for Windows WebView2 to release files before moving the desktop data directory.
- Updated frontend production dependencies to resolve reported security issues.

## [0.1.38] - 2026-08-24

### Added

- Added bundled Word, PDF, PowerPoint, and Excel Skills with task-specific reading, creation, editing, conversion, and delivery workflows.
- Added persistent pinned conversation shortcuts with tab pinning, drag reordering, and direct unpin actions.
- Expanded the Guide Center and added a source-checked Nexus product guide Skill covering conversations, Rooms, Goals, WorkGraphs, proactive follow-up, scheduled tasks, Browser, external services, messaging, and settings.

### Changed

- Updated the bundled nxs runtime to v0.1.29 with authoritative native runtime-state reporting and a leaner Nexus-focused tool surface.
- Improved WorkGraph saving with the full interactive preview, inline Slash-name validation, missing-context questions, and an explicit review checkpoint.
- Updated welcome messages to guide users toward Nexus features while preserving Room `@AgentName` routing rules.

### Fixed

- Switched Windows WebView2 minimize and tray handling to its supported visibility lifecycle, preserving desktop and keyboard input after updates and window restores.
- Prevented keyboard actions on nested list controls from also opening their parent row.

## [0.1.37] - 2026-08-24

### Added

- Added Nexus Browser with guided Chrome and Edge setup, a visible action cursor, Session-scoped tabs, inherited popup and OAuth tabs, batched actions, page inspection, file transfer, screenshots, PDF export, and an explicit Ask Nexus handoff.
- Added reusable WorkGraph drafts and sketches with history, immutable versions, conversational editing, message cards, Slash and Composer discovery, and cross-Session reuse.
- Added opt-in Echo follow-ups and generated greetings for first Agent and Room conversations.

### Changed

- Unified dialogs, Capability pages, settings, forms, pickers, and desktop typography into quieter responsive surfaces, with refined macOS window chrome and DMG layout.
- Reworked DM and Room process progress into compact expandable summaries, improved streamed Markdown pacing, and simplified Room Agent controls.
- Rebuilt managed CLI Skills around on-demand domain guidance and updated the Agent SDK bridge to v0.1.30.

### Fixed

- Stabilized indexed history, round navigation, scrolling, Room streaming, queued interjections, reconnect retries, and recoverable conversation errors.
- Hardened WorkGraph editing and saves across isolated hidden sessions, restarts, immutable version selection, and durable Plan proposal binding.
- Fixed Browser tab and reference lifecycle, command validation, bounded snapshots, pointer input, and desktop-only availability.
- Fixed late-created Windows WebView input windows, macOS resume probes and DMG assembly, default Provider selection, and compact responsive label clipping.
- Propagated Provider model output limits to nxs, including the documented 384K output limits for DeepSeek V4 Pro and Flash.

## [0.1.36] - 2026-08-19

### Added

- Added indexed DM and Room history windows, exact large-result detail reads, and durable single-Agent conversation branching from completed replies.
- Added owner-scoped custom STDIO, HTTP, and SSE Connectors with encrypted secrets plus Agent defaults and per-Session selection.
- Added desktop multi-folder workspaces and native file actions for opening, copying paths, and attaching workspace files.
- Added Agent contacts with Room-backed private conversations, contact management, history, and existing realtime chat behavior.
- Added streamed inline Generative UI through `/visualize`, together with safer widget isolation and clearer runtime failures.
- Added secure Automation input files, standard Cron expressions, recipient-aware permissions, and delivery across Nexus and supported IM sessions.
- Added a Word-reading Skill, Community Skill recommendations, and user-facing architecture documentation with standalone diagrams.

### Changed

- Replaced Goal and Execution MCP schemas with managed Skills and round-scoped CLI commands backed by exact authority, receipts, and lifecycle state.
- Replaced the Automation MCP mutation surface with a managed Skill and inspect/plan/apply CLI flow, while simplifying task context, routing, and result presentation.
- Made marketplace Connectors opt-in per Agent or Session and forked runtime sessions when their model-visible tool surface changes.
- Reduced always-on Agent and Room prompt content and moved configuration, management, visualization, Goal, Execution, and Automation detail into managed Skills and host CLIs.
- Improved conversation activity, history navigation, long-message presentation, Runtime Graph detail grouping, WorkGraph review loops, and responsive Goal controls.
- Replaced frequent frontend, desktop, scheduler, watcher, orchestration, and recovery polling with event-driven invalidation, durable wakeups, and bounded audits.
- Updated the bundled nxs runtime and Bridge integration for compact prompts, exact session forks, scoped result references, explicit permission boundaries, and managed runtime persistence.

### Fixed

- Made Goal and WorkGraph authority, continuation, review, completion, token accounting, and restart recovery durable across DM and Room collaboration.
- Stabilized scheduled-task execution, permission approval, result projection, recipient routing, Agent changes, and deleted or unpaired IM sessions.
- Protected conversation forks, pending branches, indexed history generations, round ownership, queued input, and retry flows across navigation and cancellation.
- Stabilized Room streaming, handoffs, working indicators, private-message filtering, Agent contacts, and shared WebSocket recovery without duplicate wakes or replies.
- Preserved isolated-runtime ACLs and argument-file ownership, routed process signals through the trusted launcher, and bundled the nxs ripgrep sidecar for Linux and desktop builds.
- Hardened desktop resume and sidecar cleanup, database migration numbering and repair, dotenv parsing, private Skill credentials, and workspace/runtime path handling.

## [0.1.35] - 2026-08-10

### Added

- Added conversational configuration management with role-scoped guidance, native approvals and secret entry, auditable versioned changes, immediate revocation, and explicit hot reload.
- Added owner-scoped private Skill sources with authenticated search, checksum-verified imports, online updates, and conversational management.
- Added one durable Execution WorkGraph across Goals, Plans, Room assignments, Subagents, tools, gates, retries, reviews, and artifacts, with atomic proposal/commit and adaptive promotion.
- Added task-scoped scheduled automation permissions with persistent approvals, connector reauthorization, safe retry, and durable recovery.
- Added Room member pause/resume and stop-all controls, opt-in per-round Agent emotion context, and adaptive buffered Markdown streaming.

### Changed

- Reworked WorkGraph into a responsive real-time canvas with an activity dock, bounded run history, ownership hierarchy, pan/zoom/search/inspection controls, and WebSocket-driven refresh.
- Simplified task and Subagent navigation, configuration flows, Provider setup, native desktop update launch, and responsive conversation controls.
- Localized conversation, Room, Agent, Skill, automation, workspace, tool, time, and accessibility surfaces across Chinese and English interfaces.

### Fixed

- Hardened Goal, Execution, Plan, and WorkGraph identity, migration, admission, concurrency, retry, replan, and recovery behavior under duplicate or out-of-order runtime events.
- Preserved exact Subagent and Tool histories, ownership, artifacts, terminal states, review returns, and bounded graph completeness across recovery and compaction.
- Preserved Room and DM ordering, unread positions, pending questions and permissions across reconnects, exact stop acknowledgements, and concise non-duplicated runtime errors.
- Kept QR-to-verification-code Channel authorization transitions atomic across background polling and foreground status checks, preventing stale QR cards from replacing secure code input.
- Completed Session, Room, Agent, scheduled-task, imported-Skill, transcript, summary, and Subagent artifact cleanup without leaving owner-scoped data behind.
- Tightened configuration authorization, runtime isolation, scheduled-task approval fencing, and legacy database migration recovery.

## [0.1.34] - 2026-08-05

### Added

- Added native folder pickers to the desktop data-directory setting on macOS and Windows.
- Added separately signed and notarized macOS installers for Apple Silicon and Intel, with architecture-aware automatic updates.
- Added read-only CC Switch discovery and idempotent Provider/model import across onboarding and settings, with runtime compatibility guidance and default model setup.

### Changed

- Unified Composer send, stop, permission, question, status, and context surfaces into stable compact controls that preserve layout across pending and completed states.
- Moved the desktop update shortcut into the sidebar footer and aligned macOS management headers, wordmark, sidebar toggle, and Dock axes with native window controls.

### Fixed

- Kept Agent configuration dialogs stable across tabs, preserved structured permission timeout reasons, and prevented malformed persisted tasks from crashing conversations.
- Hardened direct desktop upgrades across quoted owner IDs, regenerable caches, historical summary ACLs, and launcher-owned Linux permissions without recursive mode rewrites.
- Treated AutoDream Agents without an available provider and model as a deferred check instead of repeatedly logging runtime errors.
- Made DM acceptance durable across slow runtime startup, WebSocket disconnects, and lost-ACK recovery without discarding uncertain messages.
- Routed main Agent creation through versioned workspace initialization and made platform, host, owner, and Agent Skill discovery canonical, bounded, live-updating, and consistent with runtime projections.

## [0.1.33] - 2026-08-04

### Changed

- Streamlined first-run Provider setup with direct model selection, a docked action bar for long catalogs, and in-dialog custom LLM connections.
- Changed the default permission for new preferences and Agents to automatically accept file edits while retaining approval rules for other actions.

### Fixed

- Prevented persisted TodoWrite plans that use legacy task fields from crashing the conversation task panel.
- Kept Agent Skill cards readable when the conversation detail panel is resized by adapting the grid to the panel's actual width and clamping long titles to two lines.
- Repaired existing isolated Agent workspaces and prevented unreadable subtrees or subscription failures from breaking file access or appearing as conversation errors.
- Prevented Windows upgrades from failing with access denied when Nexus was still running in the system tray.
- Repaired direct upgrades from v0.1.27 and v0.1.28 so Agent workspaces, transcripts, and Room files migrate safely without changing launcher-owned permissions or causing isolated Linux restart loops.

## [0.1.32] - 2026-08-03

### Added

- Added a conversational first-run Nexus experience that guides users through model setup, connection verification, and a concise product introduction before their first task.

### Changed

- Localized the remaining conversation, Room, workspace, Agent, Skill, automation, Launcher, Markdown, and accessibility controls across Chinese and English interfaces while preserving user-authored and third-party content.
- Simplified the macOS and Windows update-ready prompts and made download progress windows substantially more compact.

### Fixed

- Decoded Windows sidecar stdout and stderr as UTF-8 so startup diagnostics preserve readable structured logs.
- Relocated the complete desktop state root through an offline restart-safe migration with stored-path rebasing and rollback, while keeping server workspace roots environment-controlled.
- Kept runtime diagnostics in structured logs, showed concise recovery guidance, and prevented durable Agent failures from producing duplicate conversation errors.
- Preserved chronological DM history when newer durable round indexes are merged with older runtime transcripts after a responsive remount.
- Corrected inherited model and permission labels, scheduled dates, platform-native workspace paths, Skill metadata duplication, and assistive names across shared controls.

## [0.1.31] - 2026-08-01

### Added

- Added the MIT-licensed `diagram-design` and `Kami` built-in Skills for editorial diagrams, documents, slides, and landing pages, with pinned sources and explicit third-party provenance.
- Added safe Agent Memory browsing, editing, and confirmed deletion for topic and daily-log documents while protecting the root `MEMORY.md` index.
- Added per-Session model and permission overrides, authoritative context-window usage, native memory-recall indicators, and per-Agent Room projections.

### Changed

- Reworked Agent Tools, Skills, Contact, and Memory into compact responsive management surfaces with guarded auto-save, clearer permission guidance, and one consistent reading plane.
- Unified installed, update, community, and Agent Skill cards with localized descriptions, deterministic mathematical avatars, responsive catalogs, and quieter status presentation.
- Simplified Room threads, workspace panels, file navigation, resize gutters, member selection, and management-page headers while keeping final replies in the main conversation feed.
- Moved model and permission selection into per-Session Composer controls with stable multi-Agent cascading, explicit reset actions, and clearer approval and full-access language.
- Replaced the startup animation with a lightweight local indicator, suspended idle Home animation work, and smoothed visible workbench motion.
- Made General settings show the authoritative desktop version, build number, and log export action instead of a duplicate runtime version.

### Fixed

- Fixed runtime startup, replacement, interruption, reconnect, and live configuration races so stale processes or delayed results cannot affect a later turn.
- Kept internal interrupt markers out of conversations, permission results, persisted history, and diagnostic logs.
- Closed application, CLI, handler, logging, Session, Agent, Room, and migration resources consistently, preventing Windows file and SQLite lock leaks.
- Hardened Windows runtime paths, shell authorization, read-only bundled Skills, file permissions, and cross-platform tests.
- Restored context-window snapshots after refresh or restart, decoded structured Session keys, and stabilized anchored overlays and action menus.
- Restored macOS packaging on Node installations without Corepack and kept compact headers clear of native window controls.

## [0.1.30] - 2026-07-31

### Added

- Added a complete Slash command workflow across DM and Room Composer, including autocomplete, `/model`, `/skills`, runtime-owned `/compact`, and native Skill dispatch.
- Added exact Room unread navigation plus persistent conversation tabs, per-session drafts, input history, and safe batch history cleanup.
- Added bundled slide-making and WeChat article-search Skills, alongside a unified Skill inventory with per-Agent enable controls.
- Added guided Provider setup and official QR-based connection flows for Feishu, DingTalk, WeCom, and Feishu Docs.

### Changed

- Unified DM and Room interaction handling in the Composer, with one ordered queue for permissions, questions, plans, Goals, Tasks, and return-to-latest controls.
- Refined multi-Agent Room collaboration with caller-scoped Subagent views, stable handoffs, controlled fanout, and per-Agent progress inspection.
- Reworked conversation rendering, scrolling, message ordering, attachments, and responsive surfaces for more stable long-running sessions.
- Improved Windows and macOS update checks, availability indicators, installer download progress, and desktop interaction details.
- Strengthened owner-scoped state, workspace, memory, attachment, and runtime isolation while improving Docker build and runtime cache behavior.

### Fixed

- Fixed Slash command, model switch, Skill execution, hidden-context clearing, transcript restoration, and Claude headless runtime behavior.
- Fixed DM and Room streaming, unread boundaries, Agent arrival order, WebSocket bindings, approval routing, drafts, history reloads, and scroll ownership.
- Fixed Goal lifecycle and token accounting across parent/child Agents, retries, handoffs, restarts, and incomplete runtime evidence.
- Fixed SQLite migrations, orphaned data, legacy layout upgrades, runtime ACL repair, Linux launcher permissions, Windows migration builds, and Docker startup failures.
- Fixed desktop OAuth callbacks, Feishu authorization stages, Windows update builds, Safari rendering, compact Launcher hit testing, and stale editor saves.

## [0.1.29] - 2026-07-26

### Added

- Added opt-in Linux runtime isolation for nxs and Claude Code with stable per-owner identities, shared-project ACLs, a trusted launcher, environment scrubbing, mandatory path policy, and Landlock enforcement.
- Added owner-scoped shared-project management across the API and Operations UI, with confined host file access and immediate runtime recycling when memberships change.
- Added opt-in Linux cgroup v2 process-tree reaping so revoked or closed owner runtimes can be terminated as one trusted group.

### Changed

- Moved persistent host state under `.nexus/app` and owner workspaces and runtime configuration under `.nexus/users/<owner>/`, with an idempotent migration from the legacy layout.
- Rebuilt the desktop shell around one responsive navigation system, pinned the Nexus main agent as an undeletable DM, and made chat, Agent management, and capabilities first-class directories across desktop and phone layouts.
- Added a native Windows app bar with working navigation, menus, caption controls, resize and drag behavior while keeping WebView content fully interactive; restored the macOS Home drag surface without affecting browser layouts.
- Unified Windows menus, update prompts, startup errors, application dialogs, overlays, tabs, search fields, and selection states behind the shared Nexus design tokens.
- Reworked the conversation Composer, Session history, Room tabs, task details, message spacing, and wide-screen conversation rail for clearer focus and responsive navigation.
- Unified Agent and Room creation and editing, including backend-provided Agent templates persisted as workspace `AGENTS.md`, responsive avatar and model controls, and mobile member management.
- Standardized typography, spacing, radii, theme colors, shadows, and semantic font sizes across the application while removing obsolete style and localization definitions.
- Required authenticated local Skill imports to use uploaded archives instead of arbitrary host filesystem paths.
- Updated the bundled nxs runtime channel to `nxs-v0.1.16` while retaining the unchanged bridge dependency at `v0.1.21`.

### Fixed

- Hardened legacy state migration against transient missing files, Finder metadata conflicts, Room overlay subset merges, and misplaced completion markers.
- Fixed unauthenticated App/Web requests resolving to unscoped Agent or automation data instead of the single-user system owner.
- Isolated DM and Room input-queue replay by execution scope and prevented Room recovery from dispatching DM work through the wrong runtime.
- Bound Room stop actions to the exact Agent round so interruption produces one monotonic stopped state without duplicate empty messages.
- Preserved Claude Code subagent transcript projection through confined symlink reads and restored session metadata writes before an Agent workspace exists.
- Restored Windows title-bar, menu, WebView, resize, caption, horizontal Session scrolling, and startup-log behavior across mouse, touchpad, and constrained layouts.
- Fixed desktop release packaging so the bundled nxs runtime keeps its required ripgrep sidecar on macOS and Windows.
- Fixed desktop local profiles receiving an implicit server subscription and incorrectly exposing or enforcing account quota.
- Added syntax highlighting for recognized workspace source files and kept short Markdown previews top-aligned.
- Corrected Tailwind semantic font generation, class merging, theme tokens, typography weights, and primary-color rendering that had inflated or dropped styles.
- Fixed responsive Session, Room, sidebar, Agent editor, workspace header, conversation switcher, composer, scroll-control, and phone-layout geometry.

## [0.1.28] - 2026-07-23

### Fixed

- Aligned nxs and Claude Code message projection across effective result errors, empty assistant suppression, streamed tool input, nested tool ancestry, throttled shell progress, and forward-compatible content blocks so malformed or newer runtime output cannot silently end a conversation.
- Fixed imported transcripts exposing SDK output-limit recovery prompts as repeated user messages and generating empty interrupted assistant bubbles in the conversation timeline.
- Fixed Room Skills failing before runtime startup when legacy or imported skills did not define the removed `runtime_instructions` field; Room now injects each selected Skill's frontmatter-stripped body directly.
- Fixed newly created custom Providers defaulting to the Anthropic Messages API format instead of the first format listed in the selector.
- Fixed incomplete provider tool JSON terminating a DM round; nxs now returns a recoverable tool_result, lets the model retry, and keeps that internal recovery out of the user-facing timeline. Genuine runtime errors are carried by the terminal round status and restored from the durable result summary, so the frontend still shows the cause after reconnecting.
- Fixed runtime switches failing when cleanup of the previous Claude Code or nxs process returned a stale transport error, and made generic startup guidance runtime-neutral.
- Fixed explicit Claude Code/nxs selections being overridden by a stale process-level runtime environment, keeping provider credentials and runtime-specific settings aligned with the selected runtime.
- Fixed runtime-scoped compaction settings so Claude Code receives its native auto-compaction threshold and model context cap, while nxs keeps Nexus-native environment keys.
- Fixed the conversation Agent surface disappearing while context compaction is visible; the live message now keeps the Agent identity and shows the compaction activity state.
- Fixed the desktop provider scope recovery skipping ownerless public providers created after the 00018 migration (they were mislabeled as intentional subscriptions and became uneditable), and added a last-resort pass that assigns providers referenced by no runtime or preferences to the local principal and owner users.
- Made the macOS desktop smoke test wait for each requested launcher navigation to finish and become ready before continuing, preventing overlapping WebView loads from racing the exit command.
- Kept subscription quota enforcement on internal Goal continuations and now project exhausted account quota as an actionable `usage_limited` Goal state instead of a generic continuation failure.
- Fixed the Windows desktop release-notes build by explicitly selecting WPF alignment, font, color, and brush types.
- Bound WebSearch API keys to their selected provider so a key from one provider is never displayed or reused under another provider.
- Fixed desktop updates retaining old downloaded app and installer packages in `~/.nexus/cache/updates` after a newer version started successfully; deferred downloads remain available until then.
- Fixed macOS and Windows update dialogs allowing long release notes to push action buttons out of view; release notes now stay in a bounded scrollable container with Markdown formatting.
- Rebuilt the launcher hero as a fixed-size stage with a single uniform scale factor, replacing the per-breakpoint transform patches; anchored the decorative agent pile to the viewport bottom so short windows keep a full-size cloud, and aligned the pile physics world with its container width so tokens spread correctly.
- Fixed conversation auto-follow losing the bottom position when the chat viewport resizes (small app windows, growing composer) and after the feed switches between static and virtualized rendering.
- Fixed Room @mentions that were routed successfully but rendered as plain text, and accepted Unicode punctuation around parenthesized Agent IDs so public handoffs continue reliably.
- Sorted built-in Provider entries by English display name in the settings sidebar.
- Fixed Provider model tests for full operation URLs and query-bearing Azure endpoints, normalized Azure resource/project roots to `/openai/v1/responses`, added Azure `api-key` authentication across model tests and lightweight backend requests, enforced `store=false` and the Responses minimum `max_output_tokens` probe value, and return an actionable error when an Azure deployment, image, or Chat Completions operation URL is selected for Responses.
- Switched Azure OpenAI Chat Completions model tests and lightweight backend requests from `max_tokens` to `max_completion_tokens` for compatibility with newer deployments.

### Changed

- Updated the SDK bridge dependency to `v0.1.21` and the bundled nxs runtime channel to `nxs-v0.1.15`.
- Unified platform-owned Skills behind one global compatibility root for nxs and Claude Code; Agent records now persist selected platform `skill_ids` instead of copying platform Skill files into every workspace.
- Unified imported third-party Skills behind the owner workspace source `<workspace>/<owner>/.agents/skills`, shared by nxs and Claude Code; Agent records now persist `external:<skill_name>` references, with a one-time migration preserving v0.1.27 registry data and Agent installations.
- Realigned light-theme inputs, hover feedback, sidebar borders, and conversation-tab dividers with the restored cool-gray page background.
- Unified control, card, overlay, and content radii around a restrained shared scale.
- Replaced the full Room history side panel with an anchored dropdown that shows ten conversations per page while retaining rename and delete actions.
- Made conversation tabs responsive to available header width, showing recent titles only and loading conversation content on selection.
- Hid the AGENTS.md profile editor for the main Nexus agent, which intentionally has no workspace AGENTS.md.
- Split Room runtime append prompts into stable and dynamic cache segments, reused warm Room slot runtimes without replaying the full public context, and kept the legacy flattened prompt for runtime compatibility.
- Unified sidebar conversation activity around Room IDs so DM and group rows share one transient execution source, removed Agent runtime status subscriptions from chat and contacts navigation, and dropped the unused directory-side runtime projection.
- Removed the unused Agent runtime status HTTP endpoint and the legacy runtime-only workspace subscription mode.

### Added

- Added the bundled `ima-skill` 1.1.8 package to the platform Skill catalog.
- Added debug-only prompt-cache segment diagnostics with safe per-segment hashes, sizes, roles, and cache-control metadata.
- Added a textured Nexus mascot avatar, random avatar assignment for new Agents, and stable avatar fallbacks for existing records without an avatar.
- Added OpenAI Responses as an `nxs` Agent runtime protocol, including runtime-specific Provider selection, explicit protocol and multimodal environment projection, auxiliary vision routing, and safe startup diagnostics.
- Added an opt-in process integration test that proves Nexus runtime configuration reaches a real nxs child and requests `/v1/responses` through the bridge.
- Added explicit nxs passthrough for OpenAI prompt-cache enablement, mode, TTL, and legacy retention controls.
- Added a built-in Azure OpenAI provider with resource-level v1 endpoint normalization, Chat Completions and Responses formats, and explicit deployment-name model configuration.

## [0.1.27] - 2026-07-19

### Added

- Added runtime-scoped ToolSearch settings, provider-configurable WebSearch, and an independent visual-model route for nxs conversations.
- Added durable Room delayed wakes, causal wake metadata, bounded per-Agent queues, and scheduler leases, jitter, misfire handling, limits, and expiration.
- Added per-Agent nxs settings projection, host-coordinated AutoDream maintenance, a file-backed Memory view, and a capability-driven subagent inspector.
- Added signed and notarized macOS packaging, release metadata validation, and desktop update/cache recovery support.

### Changed

- Refined onboarding, workbench, navigation, typography, fonts, Markdown, and capability surfaces into a flatter, denser visual system.
- Reorganized frontend ownership around explicit projections and controllers across conversations, Rooms, Agents, settings, skills, channels, previews, and scheduled tasks.
- Made Room context budgets model-window-aware, kept runtimes warm through the shared idle reaper, and reduced communication/tool prompt overhead.
- Consolidated Tool Search and scheduled-task MCP surfaces around intent-level capabilities, with runtime selection and compaction state visible in the Composer.
- Moved long-term memory ownership into the nxs subprocess and added a one-time migration for legacy product-managed memory skills.
- Simplified workspace, Markdown, Office, image, and document-preview pipelines with explicit parsing and presentation boundaries.
- Updated the SDK bridge dependency to `v0.1.20` and the bundled nxs runtime channel to `nxs-v0.1.14`.

### Fixed

- Hardened DM and Room input queues, ACK/retry handling, stop/interrupt delivery, Goal replacement, and durable Agent-to-Agent handoffs across restarts.
- Stabilized Room and Thread timeline ordering, agent-round identity, streaming follow, public replies, mentions, and subagent task projections.
- Rejected stale asynchronous responses across conversations, Rooms, Agents, files, settings, goals, channels, and task controllers.
- Aligned permission modes, model context limits, provider/account quota feedback, Provider scope recovery, and runtime compaction behavior.
- Restored workspace image/artifact links, task history, WebView cache invalidation, desktop window sizing, and missing-asset recovery.
- Fixed the Windows desktop update prompt build by disambiguating WPF and WinForms types.
- Prevented macOS WebView recovery checks from interrupting in-flight navigation and added cancellation-aware startup diagnostics.
- Fixed macOS CI DMG checksum validation to resolve artifacts from the package output directory.
- Hardened macOS desktop smoke shutdown with a diagnostic SIGTERM fallback when the exit notification is not delivered.

## [0.1.26] - 2026-07-08

### Changed

- Reworked the conversation turn protocol: the backend now mints `round_id` / `user_message_id` / `agent_round_id`, the frontend only sends `client_request_id` / `client_message_id`, and `chat_ack` returns the canonical ids. Removed the legacy `req_id == round_id`, `message_id == round_id`, and `round_id:agent_id` suffix conventions (breaking realtime protocol change; old on-disk history is normalized at read time).
- Room agent slots now emit explicit `agent_round_status` lifecycle events, permission requests carry `round_id` / `agent_round_id` / `message_id` / `tool_use_id` for exact binding, and slot interrupts target `agent_round_id`.
- Added a backend `ConversationTurn` projection with new history endpoints (`/sessions/{key}/turns`, `/rooms/{id}/conversations/{id}/turns`, turn index), and unified the frontend DM/Room timeline grouping behind a single projection hook.
- Reduced Agent tool pre-authorization settings to only the tools that benefit from explicit allow rules, while retiring basic, managed, and interaction-only tools from the editor.
- Clarified the default Agent and Nexus prompts so internet research pairs `WebSearch` discovery with `WebFetch` source verification without changing permission defaults.
- Refined empty conversation composer shortcut hints and the desktop send button label.

### Fixed

- Rotated assistant segments by snapshot message id in history projection so multi-segment rounds no longer collapse into one message (which corrupted content and message ordering after a session resync), auto-collapsed thinking/process sections once a round finishes, and stopped duplicating the final answer when a runtime's result summary text differs from the message body.
- Injected macOS desktop window chrome metrics into the Web runtime so top-edge content uses the native drag-strip height as its single source of truth.
- Prevented ad-hoc, non-notarized macOS release packages from being offered as automatic desktop updates.
- Made macOS desktop termination wait for sidecar shutdown and preserve pid records when forced cleanup cannot finish.
- Added Windows desktop sidecar orphan cleanup and a short port-release wait before binding the fixed local port.
- Fixed login recovery when old session cleanup fails, bounded `nxs` runtime release lookup timeouts, restored deleted core tests, and enforced subscription token quota before new DM/Room runtime rounds.
- Updated the Nexus Agent SDK Bridge dependency to `v0.1.18`.

## [0.1.25] - 2026-07-05

### Changed

- Rebuilt desktop releases against the refreshed stable `nxs` runtime channel so packaged apps include `nxs-v0.1.11` with the bundled `rg` sidecar.

## [0.1.24] - 2026-07-05

### Changed

- Streamlined runtime startup success logging, Goal runtime usage test logging, and PNPM command selection.
- Limited the KingHwa font override to chat output so the rest of the UI keeps the standard typography.

### Fixed

- Kept the Agent tool available in runtime allowed-tool lists.
- Propagated submit interrupt reasons through the SDK bridge and classified SDK abort stream closes as intentional interrupts instead of generic runtime failures.

## [0.1.23] - 2026-07-04

### Added

- Added session-scoped provider diagnostics for `nxs` and surfaced background subagent task lifecycle events across indexing, DM, and Room transcripts.
- Added Background Tasks follow-up messaging, conversation session navigation, subscription operations, and Room Goal loop/title improvements.

### Changed

- Refined Skill update discovery, update/import busy states, desktop window chrome, sidebar density, runtime retry copy, and frontend camelCase module boundaries.
- Updated bridge/runtime integration for subagent tasks and provider diagnostics while reducing noisy SDK stderr output.

### Fixed

- Fixed imported Skill update recovery, partial Skill redeploy failure reporting, title generation, room conversation sorting, GLM runtime ToolSearch behavior, and spreadsheet preview dependency regressions.
- Fixed subagent and Goal continuation regressions, Room thread scrolling, WebSocket recovery, compact-boundary visibility, terminal error summaries, and several Room runtime data races.
- Renumbered post-merge sqlite/postgres migrations so versions 44, 45, and 46 apply without duplicate Goose migration versions.

### Security

- Cleared frontend audit findings by overriding vulnerable transitive `js-yaml` and `@babel/core` versions.

## [0.1.22] - 2026-06-22

### Fixed
- Captured sidecar startup failure output so desktop startup failures include the process error details.

## [0.1.21] - 2026-06-18

### Fixed
- Fixed IM group pairing so Feishu, Discord, Telegram, and other threaded group ingress can reuse a group-level approved pairing while still replying to the current platform thread or message.
- Fixed personal WeChat multi-account QR login management so scanned accounts are stored independently, shown in channel setup, removable one by one, and no longer overwrite top-level channel credentials; documented Docker proxy overrides and single-worker IM deployment expectations.
- Disabled the Provider settings toggle for default models and added an explicit reminder before users can try to turn off a model that must stay enabled.
- Defaulted the built-in image generation tool on only when an image-generation Provider is configured, including scheduled-task permission checks, so imagegen skills can call `generate_image`/`edit_image` without enabling the tool for unconfigured workspaces.
- Kept the Provider settings model list constrained to the remaining page height so long model catalogs scroll inside the list container instead of stretching the settings page.
- Made Docker server deployments generate and persist a connector credentials key when missing, validate malformed keys at startup, and pass standard outbound proxy variables so personal WeChat iLink and Feishu OpenAPI/WebSocket requests can use a server-side proxy.
- Exposed runtime endpoint options in the IM channel configuration for DingTalk, WeChat Work, Feishu, Telegram, and Discord, and made Docker/server-side proxy handling apply consistently to IM HTTP and WebSocket clients, including `ws://` and `wss://` long connections.
- Hardened Docker deployment defaults by pinning container-only Nexus runtime paths, isolating Docker database/log/workspace paths from desktop `.env` values, rewriting loopback host proxy URLs to `host.docker.internal`, using the stable bundled `nxs` release channel, and removing the unused 443 port mapping from the default nginx service.
- Fixed Docker web builds by including the markdown spec imported by the frontend build context, and made runtime image `uv` installation more tolerant of slow package mirrors.
- Stopped malformed `CONNECTOR_CREDENTIALS_KEY` values inherited by Docker deployments from causing restart loops; the entrypoint now falls back to the persisted key file or generates a new Docker key.

## [0.1.20] - 2026-06-11

### Added
- Added configurable IM channels for Telegram, Discord, Feishu, DingTalk, and WeChat Work, including DingTalk Stream ingress, WeChat Work intelligent bot long-connection handling, channel routing, and capability page setup guidance.
- Added a separate personal WeChat channel with built-in Tencent iLink QR login, getUpdates polling, sendMessage delivery, typing status, structured ingress, pairings, and session-key documentation.
- Added Feishu reply/thread metadata, typing reaction indicators, and reaction-created ingress handling to better match OpenClaw-style IM behavior.
- Added shared IM channel HTTP/text delivery and typing lifecycle helpers with failure backoff, and filled Discord/Telegram parity details for typing indicators, Telegram topic delivery, and mention-safe Discord replies.
- Added a shared IM message envelope/receipt model, migrated channel delivery to `DeliverMessage` results, captured Telegram/Discord/Feishu/personal WeChat message ids, and surfaced external platform message ids in automation delivery summaries.
- Added a code-backed IM channel capability matrix and persisted inbound IM envelope metadata onto durable DM round history.
- Added durable external IM delivery receipt overlays so DM assistant replies retain outbound channel, target, thread, and platform message ids in normalized history.
- Added a reusable IM inbound migration module and explicit inbound envelopes for Discord, DingTalk, WeChat Work, and personal WeChat callbacks.
- Added IM channel capability chips to the channel directory so users can compare typing, thread, reply, receipt, media, and durable history support per channel.
- Added a channel disconnect action in the IM channel configuration dialog so users can stop a configured bot connection without deleting existing pairings.
- Added manual IM pairing creation from the pairing directory for known external user, group, or thread identifiers.
- Added explicit multi-user IM session coverage so multiple external users can bind to one Agent while each inbound target keeps its own session.
- Added session-scoped IM delivery routes and clearer pairing management so multiple external users under one Agent remain distinguishable by binding key and IM session.
- Added IM-side pairing approval notices so unapproved external users and groups are told to wait for approval in the Nexus pairing console.

### Fixed
- Fixed personal WeChat QR login so multiple scanned WeChat accounts can stay connected under one Agent, with inbound polling and replies routed by account instead of overwriting the previous login.
- Opened the channel capability UI for every ready IM channel instead of keeping Telegram, Discord, DingTalk, and WeChat Work hidden behind a frontend allowlist.
- Deduplicated concurrent DingTalk access-token refreshes and acknowledged Stream callback failures after notifying users through `sessionWebhook`.
- Updated IM channel copy so the iLink channel is displayed as WeChat in the UI and the WeChat Work setup guide follows the Bot ID + Secret intelligent bot flow.
- Unified IM ingress handler responses so every channel returns a successful pairing-required acknowledgement instead of a generic client error when an external target still needs approval.
- Stopped Telegram, Discord, DingTalk Stream, and WeChat polling ingress from sending external failure replies when a message only needs IM pairing approval.
- Switched DingTalk Stream replies to the callback `sessionWebhook` path and made Robot Code optional unless explicit openConversationId group sends are needed.
- Fixed external IM session placement and title generation so IM sessions stay under their Agent session switcher, never use the Agent name as a title fallback, and generate titles through the normal owner-scoped session-only path.
- Fixed a race where generated IM session titles could briefly appear and then be overwritten back to `New Chat` by later DM runtime metadata refreshes.
- Fixed external IM pairing so repeated pending pairings reuse their real id.
- Fixed manual IM pairing creation so re-adding an existing external target updates the existing pairing instead of failing after the upsert.
- Made personal WeChat typing-ticket lookup degrade softly so typing status failures do not affect message polling or reply delivery.
- Standardized the personal WeChat channel identifier on `weixin-personal` and reduced external reply latency by prioritizing final message delivery over post-round bookkeeping.
- Fixed Telegram long polling to subscribe to edited messages so its existing edited-message ingress handler can actually run.
- Fixed Telegram edited messages so edit updates use distinct ingress request ids instead of being deduplicated as the original message.
- Added Telegram polling and inbound diagnostics so Bot API failures and received updates are visible in channel logs.
- Disabled browser autofill on IM channel credential forms so saved login usernames and passwords are not prefilled into bot configuration fields.
- Removed IM channel card status badges so pairing authorization counts are the visible access state.
- Refined IM channel card metadata so handler, bot, and pairing counts are easier to scan.
- Hid IM capability chips from channel cards to keep the channel list focused on pairing access.
- Reordered DingTalk channel credential fields so Client ID and Client Secret appear before optional Robot Code.
- Clarified Discord IM setup copy to distinguish Bot Token from OAuth Client Secret and explain that Application ID is only used for the invite link.
- Migrated the WeChat Work channel configuration to the intelligent bot Bot ID + Secret flow and long-connection `aibot_respond_msg` stream replies.

## [0.1.19] - 2026-06-10

### Changed
- Updated the Nexus Agent SDK Bridge dependency to `v0.1.11` for explicit packaged `nxs` runtime path handling and unified transcript config roots.
- Centralized DM and Room session resume policy so runtime-kind switches reuse compatible transcript history without carrying stale SDK session ids across runtimes.
- Clarified generated workspace guidance and desktop sidecar runtime path propagation around `NEXUS_NXS_COMMAND_PATH`.

### Fixed
- Fixed Windows desktop blank WebView recovery after resume by rebuilding invalid WebView instances.
- Removed stale runtime download/status fallback paths so packaged Nexus hosts rely on their bundled or explicitly configured `nxs` runtime.
- Fixed `nxs` runtime startup context so SDK-side project instruction loading is disabled when Nexus has already injected workspace prompts.

## [0.1.18] - 2026-06-09

### Changed
- Reduced web shell startup preloads by lazy-loading protected app layout/session code and deferring onboarding tour overlay UI until a guide is opened.
- Added `make app-win-run` for local Windows desktop testing and made Makefile Windows app builds bundle `nxs` by default, with `APP_WIN_BUNDLE_NXS_RUNTIME=0` as the opt-out.
- Updated the Nexus Agent SDK Bridge dependency to `v0.1.10` for Windows `nxs` and Claude runtime startup fixes.

### Fixed
- Fixed Windows Agent runtime startup with bundled `nxs`, SDK MCP arg-file materialization, and npm-installed Claude Code shims such as `claude.cmd`.
- Skipped stale SDK session resume when switching Agent runtime kind so `nxs` and Claude do not first try to resume each other's sessions.

## [0.1.17] - 2026-06-08

### Changed
- Defaulted new and unset Agent runtime preferences to `nxs` while keeping explicit Claude overrides available.
- Enabled `nxs` runtime session defaults for cached microcompact, API context cleanup, and Claude Code-style 1h prompt cache TTL.
- Added an opt-in Agent SDK diagnostics setting for `nxs`, surfaced transport diagnostics in Nexus logs, and included runtime debug logs in desktop log exports.
- Updated the Nexus Agent SDK Bridge checksum metadata for `v0.1.8` so release builds work without a local bridge workspace.
- Passed Anthropic-compatible Agent runtime credentials through `ANTHROPIC_API_KEY` for API-backed Agent sessions.
- Updated desktop release packaging to bundle `nxs` from the `nxs-stable` runtime channel instead of pinning an older runtime release.
- Kept Windows Claude runtime launches on the installed Claude CLI shim and added safe DM/Room runtime startup diagnostics for `claude` and `nxs`.
- Kept Anthropic-compatible runtime credentials on `ANTHROPIC_API_KEY` for Claude Code and `nxs` compatibility, with `NEXUS_API_PROVIDER` carrying the provider mode.
- Logged terminal runtime error messages for DM and Room rounds so API/auth failures are visible in desktop diagnostics.
- Refreshed existing GitHub release notes during repeated tag publishing so re-released desktop packages match the current changelog.
- Fixed Anthropic-compatible Agent runtime authentication by routing non-Anthropic provider tokens through `ANTHROPIC_AUTH_TOKEN` instead of `ANTHROPIC_API_KEY`, matching GLM Coding Plan's Claude Code bearer-token setup.
- Restored `NEXUS_NXS_COMMAND_PATH` precedence over packaged `nxs` runtimes so Windows desktop builds can override a bundled runtime with a verified local executable.
- Cleared conflicting inherited Anthropic credential env vars for Agent runtimes so Windows desktop sessions use either bearer-token or API-key auth, not a stale mix of both.

## [0.1.16] - 2026-06-05

### Changed
- Refined Goal creation and status flows with a smaller composer strip, shared edit dialog, required Room Agent ownership, and Codex-aligned add-menu behavior.
- Unified `nxs` runtime discovery around app-root bundled runtimes so Docker and desktop packages use the packaged binary before bridge resolver cache fallback.
- Updated the Nexus Agent SDK Bridge dependency to `v0.1.6` for explicit `nxs` resolver failures and the `nxs-v0.1.2` runtime manifest default.
- Tightened release packaging validation so desktop assets must declare bundled `nxs` runtime metadata and repeated tag builds replace stale app assets.

### Fixed
- Fixed packaged macOS and Windows `nxs` startup by preferring bundled runtimes over stale `NEXUS_NXS_COMMAND_PATH` overrides.
- Fixed native `nxs` support for OpenAI-compatible Chat Completions providers, Settings runtime/model selection, clearer startup errors, and SDK bridge checksum startup.
- Fixed Room conversation runtime cleanup, visible Goal creation progress, macOS updater trust checks, and agent-session tool filtering.

## [0.1.15] - 2026-06-04

### Added
- Added Goal management with the managed `goal-manager` Skill, Codex-aligned Goal MCP tools, app-server HTTP/WebSocket compatibility endpoints, durable continuation recovery, shared Room Goal routing, and runtime status events.
- Added Agent Runtime selection for `nxs`, including `make dev-nxs` and bundled macOS/Windows release runtimes so desktop installs can run without a first-run runtime download.

### Changed
- Aligned Goal semantics with Codex across lifecycle states, budgets, usage accounting, tool schemas/results, plan-mode pauses, hidden continuation prompts, internal context injection, and completion reporting.
- Refined Goal panel behavior with a lighter status strip, clearer create/edit progress, room-specific disabled states, and reduced internal/debug labels.
- Refreshed public and launcher surfaces with restored app entry links, redesigned login visuals, generated mascot assets, and a transparent Launcher send-button mascot.
- Updated desktop packaging, smoke checks, diagnostics, and release workflows to surface bundled runtime metadata and package the matching `nxs` runtime.

### Fixed
- Fixed Goal MCP visibility, managed-tool authorization, runtime client refresh/rebuild, provider/API error surfacing, hidden continuation delivery, pause/interrupt behavior, stale continuation cleanup, and database migration compatibility.
- Fixed Goal usage, wall-clock, continuation progress, retry accounting, Room shared Goal concurrency, and completion finalization so long-running Goals can report usage and stop cleanly.
- Fixed reasoning-capable provider models so their capabilities are passed to Claude-compatible runtimes, enabling `nxs` and Claude Code thinking by default.

## [0.1.14] - 2026-06-03

### Added
- Added macOS desktop self-update installation with release package download, sha256 verification, staged `Nexus.app` replacement, and relaunch through an external installer script.
- Added runtime resilience defaults: idle SDK session recycling and `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=70` for earlier Claude Code compaction during long workflows.

### Changed
- Refined compact desktop workspace layout, reduced low-signal sidecar logs, and clarified Agent prompts to use `AskUserQuestion` for native confirmations.
- Defaulted new Agents and the main Agent to ask-permission mode without pre-authorized tools.

### Fixed
- Fixed assistant completion and replay consistency across realtime result projection, repeated assistant snapshots, parallel tool actions/results, and transcript history replay.
- Fixed Windows desktop WebView recovery after long idle, window occlusion, restore, or browser process exits by repaint probing and recreating invalid WebView controls.
- Fixed expected stream-closed runtime shutdown handling, Windows `--mcp-config` startup, concurrent managed-Skill workspace preview initialization, and desktop Claude Code command discovery.

## [0.1.13] - 2026-06-02

### Added
- Added a public Nexus landing page at `/` with a real workbench preview, capability storytelling, unauthenticated entry links, and an ICP filing footer link for deployment compliance.
- Added the built-in `nexus_imagegen` runtime tool so Agents can generate and edit images through the configured image Provider without going through the CLI Skill path.
- Added a built-in Doubao provider with Volcengine Ark text and Seedream image-generation branches.

### Changed
- Moved the authenticated Launcher route from `/` to `/launcher`, refined public landing actions, and updated desktop launcher routes so packaged apps still open the authenticated launcher.
- Changed Agent identity to be anchored on `agent_id`; Agent names are now reusable display labels during creation and rename.
- Changed Room communication to use built-in `nexus_room` runtime tools instead of `nexusctl` Bash calls, and removed window controller/observer session-control roles from chat sessions.
- Refined conversation responsiveness with tighter narrow-column typography, shorter attachment hints, a collapsible left sidebar, and lazy-loaded Mermaid rendering.
- Updated the bridge SDK to v0.1.2 and defaulted pnpm registry configuration to npmjs for audit compatibility.

### Fixed
- Fixed built-in Provider settings so preset API format and Provider kind are derived internally instead of exposed as selectable controls.
- Fixed image-generation workspace artifacts so built-in `nexus_imagegen` MCP results produce image artifact cards, not only legacy CLI/Bash output.
- Fixed Agent deletion so removed Agents are hard-deleted with dependent database rows, preventing stale archived records from blocking name reuse.
- Fixed DM runtime startup so stale SDK resume IDs are cleared and retried once instead of leaving the client disconnected.
- Fixed group Thread opening while history, workspace, or about panels are active.
- Fixed shared WebSocket workspace subscriptions so sidebar task status and active chat workspace events do not cancel each other while switching between running tasks.
- Fixed desktop file actions, desktop update checks, WebView recovery, and Windows Claude Code runtime startup by bypassing npm `.cmd` shims and moving large system prompt/MCP payloads into local argument files.

## [0.1.12] - 2026-05-29

### Added
- Added DingTalk AI Tables, Tencent Docs, Yuque, DiDi, and AMap connectors, with remote MCP, token header, stdio token, or official MCP key configuration and runtime MCP mounting for Agents.
- Added DashScope and ModelScope provider presets with dedicated image-generation API formats; DashScope supports Anthropic Messages, Responses, and Chat Completions, while ModelScope supports Chat Completions.
- Added Skill community discovery and import from built-in sources, configurable JSON indexes, Git repositories, URLs, zip archives, and local files, with persisted source and import metadata.
- Added `nexusctl skill` support for external source search, Git import, one-shot external import/install, and imported Skill updates.

### Changed
- Refined Room collaboration around a minimal directed-message kernel: public Rooms advance through public `@` mentions, while private and small-group work use explicit `recipients`, `wake_policy`, and `reply_route`.
- Removed the standalone `nexus-migrate` binary and manual migration subcommands; database migration and Docker owner bootstrap now run through `nexus-server`, and frontend protocol generation uses `go generate ./internal/protocol`.
- Consolidated Skill import into a single dialog with source management, Git branch/path fields, local zip import, `SKILL.md` guidance, and Room Skill `scope: room` guidance.
- Changed `skills.sh` imports to clone the backing GitHub repository and import the selected Skill directory directly instead of depending on `pnpm dlx skills add`.
- Improved runtime MCP tool handling, connector credential flows, and service startup initialization, while reducing successful static asset and read-only request log noise.

### Fixed
- Fixed Room directed-message handbacks and public-feed wake-up routing so coordinators can return to the public flow through `next_reply_route`.
- Fixed DM and Room runtime fallback to the default chat model, escaped slashes in Provider model IDs, the GLM model list endpoint, and default model population for newly configured desktop-mode Providers.
- Fixed Provider configuration, Connector status, external Skill registry data, and summary counts so they are correctly scoped in multi-user deployments.
- Fixed Agent Skill dynamic discovery, `skills.sh`/Git/URL Skill import stability, external Skill search triggering, and temporary-directory-based naming.
- Fixed production copy failures and added clipboard fallback handling.

## [0.1.11] - 2026-05-27

### Added
- Added General settings roles for the default chat model, default image-generation model, and background task model, with background tasks such as title generation preferring the background task model.
- Added Custom Provider configuration, synchronization, and testing for Chat Completions, Responses, and Anthropic Messages, and exposed the OpenAI preset configuration.
- Added explicit `--provider` and `--model` overrides to `nexusctl imagegen`.

### Changed
- Refactored Provider default model selection and the lightweight LLM call path, while keeping the default chat model limited to Provider models supported by the current Agent runtime.
- Fixed built-in Provider Base URL and Models Path handling to use the built-in catalog, while the settings page shows Base URLs for all preset API formats and Custom Providers can still use custom endpoints.
- Aligned Agent prompt runtime context and workspace templates so built-in runtime constraints, default models, and tool usage guidance stay consistent.

### Fixed
- Fixed missing Skill selector title, excessive member list height, and oversized bottom spacing in the Room management dialog.
- Fixed Room member selection clicks.

## [0.1.10] - 2026-05-26

### Changed
- Refactored Provider configuration and default model selection: defaults now use explicit Provider + Model choices, Provider pages have complete localization, built-in Providers include Qwen Token Plan, MiniMax Token Plan, and Volcengine Coding Plan, and runtime no longer depends on the legacy `is_default` and `model` columns.
- Expanded long-running scheduled tasks with script execution, explicit member execution, run artifacts, stuck-run recovery, daily reports, per-task status, management events, history search, CLI operations, and runtime timeout watchdogs.
- Refined scheduled-task result delivery to support DM, Room, Agent inbox, Feishu, and other IM group destinations, with delivery ledgers, automatic retry, dead letters, manual redelivery, and historical traceability after task deletion.
- Allowed Feishu and external IM inbound messages to create, inspect, update, disable, delete, and redeliver scheduled tasks directly, backed by idempotent ledgers, signature validation, owner context, and managed Skills for observable and recoverable background handling.
- Added DOCX, XLSX, and PPTX workspace file previews, and improved Office preview layout, zooming, sidebar placeholders, PPTX master placeholders, and text style restoration.
- Added local user avatar settings for the desktop app, and added Windows update-check release notes.
- Added Codex built-in Skill reference analysis documentation to clarify reusable Nexus Skill ecosystem capabilities and implementation priorities.

### Fixed
- Fixed SQLite legacy migration startup failures, migration number conflicts, server single-file migration references, and test stability issues.
- Added an internal `[cron:...]` marker for scheduled-task trigger messages so the chat timeline hides automation-generated user trigger bubbles.
- Fixed scheduled task HTTP create/edit requests not accepting `execution_kind`, which caused page-created script tasks to be treated as Agent tasks by the backend.
- Fixed temporary Claude scheduling tools potentially accepting user reminders; reminders and long-running tasks now consistently require Nexus persistent scheduled tasks.
- Fixed Office file preview layout, table preview enlarged sidebar placeholders, XLSX zoom range, PPTX display, and PPTX text style restoration.
- Fixed the chat sidebar delete confirmation staying open after a failed delete request.

## [0.1.9] - 2026-05-23

### Added
- Added full Feishu Cloud Docs connector capabilities: user-managed OAuth Client configuration, callback URL copy, document read/create/append/block update, cloud space and knowledge base browsing, full-text search, Sheet reads, and Bitable record viewing.
- Added user-level memory management and Agent memory entry points, with search, filters, deletion, dirty-data cleanup, orphan session summaries, and checkpoint cleanup in contact details and the Memory page.
- Added deferred-loading metadata for MCP tools so connector and automation tools can return tool descriptions and input schemas on demand, reducing default context usage.
- Added Agent contact views so contact details and Room member panels can show DMs, requests, private notes, and small-scope record projections.

### Changed
- Refactored the web design system around shared Button, Dialog, Panel, SelectMenu, Avatar, ListRow, Badge, StateBlock, FormControl, Tabs, and related components, removing unused legacy components and excess Liquid Glass shells.
- Unified capability information architecture: connectors, Skills, message channels, pairing authorization, scheduled tasks, and memory pages now use lightweight directories, unified search and filters, detail pages, and consistent dialogs and empty states.
- Refined Feishu connector configuration by moving connector details from dialogs to secondary pages and reusing unified Dialog and Panel components for OAuth Client configuration and Device Flow authorization.
- Improved the DM/Room workspace with Safari-style conversation tabs, direct access from Room avatars to Agent contact information, and simplified new/manage Room dialogs with single-list selection.
- Improved Markdown streaming by delaying links for trailing URLs, tightening external-link protocol allowlists, and shortening displayed bare URLs.
- Unified page width, buttons, inputs, dropdowns, loading skeletons, and status feedback across settings, Agent configuration, scheduled tasks, memory, and capability pages.

### Fixed
- Fixed access logs potentially leaking query parameters such as `access_token`, `token`, and `api_key`, and added regression coverage.
- Fixed backend stability issues around WebSocket Origin validation, startup panics, file descriptor soft limits, session title refreshes, and Room public-feed projection coloring.
- Fixed OAuth callback windows not auto-closing after authorization success, connector lists not always refreshing, and overly broad nginx callback routing.
- Fixed help center close buttons, failed delete-session confirmation states, permission dropdown clipping, and file references being unclickable before the first workspace was opened.
- Fixed image generation landing in the wrong directory, oversized chat image previews, ordered-list marker overlap, automatic memory submission triggers, and low-value task memory extraction.

### Security
- Fixed the PostCSS security advisory GHSA-qx2v-qp2m-jg93, and tightened WebSocket Origin checks and access-log redaction.

## [0.1.8] - 2026-05-21

### Added
- Added a "Check for Updates" entry to the Windows desktop tray menu, allowing manual GitHub Release checks, downloads, and sha256-verified installation.

### Changed
- Made `make app-win-build` use the current timestamp as the Windows desktop app build number by default for local testing with uncommitted changes; `APP_WIN_BUILD_NUMBER` can still override it.
- Reduced GitHub `Publish Release` assets to macOS DMGs, Windows installers, and required sha256/metadata files, no longer uploading custom source archives, Linux/Windows binary packages, or Windows portable zips.
- Changed Windows desktop packaging scripts to prefer installers and locally produce only installer, sha256, and metadata artifacts by default.
- Refined Memory scheduling and API tests to improve regression coverage for dynamic recall, checkpoints, and HTTP APIs.
- Changed the Windows desktop app close button to hide the main window to the system tray; full exit now uses the tray icon context menu.
- Restyled the Windows desktop tray menu with a title, sections, and hover highlighting.

### Fixed
- Fixed onboarding completion state being lost on every Windows/macOS desktop launch when the sidecar local port changed.
- Fixed Nexus or DM entry clicks not opening the most recently active conversation.
- Fixed duplicate storage for the same attachment during send.
- Fixed Windows desktop auto-update checks writing the 24-hour throttle state before requests, causing failed checks to suppress later startup checks.
- Fixed Windows desktop Nexus motion being fully reduced to static text when system animation effects were disabled, and logged the reduced-motion state at startup for diagnosis.
- Fixed lingering Windows desktop shell and sidecar processes after closing the main window, which could block overwriting `.build/app/Nexus` during the next temporary build.
- Fixed Agent startup failures returning only generic WebSocket internal errors without Claude Code or Provider configuration guidance.
- Fixed Windows Agent runtime initialization when Claude Code installed through npm only exposes `claude.cmd` instead of `claude.exe`.
- Fixed Windows desktop log export failures caused by file-sharing locks on active sidecar log files.
- Fixed Windows WebView2 WebSocket handshakes being rejected with 401 when the `nexus_desktop_token` cookie was not written.

## [0.1.7] - 2026-05-20

### Added
- Added Nexus Memory v1 with local Markdown source of truth, automatic dynamic recall, candidate promotion, checkpoint deduplication, `nexusctl memory` commands, HTTP APIs, and a Web Memory panel.
- Added a notification loop after chat message completion: inactive windows can trigger browser system notifications, the left chat entry and conversation rows show unread completed-message counts, and counts clear automatically when entering the conversation.
- Added workspace file previews for Markdown, HTML, Mermaid, images, SVG, PDF, and plain text, with unified download entries in the preview area, chat file cards, and file context menu.
- Added GitHub OAuth Device Flow to the desktop app: release packages inject only the public Client ID, and the local sidecar polls and stores the token after the user enters the GitHub authorization code.
- Made desktop local mode skip account login by default and protect sidecar APIs through a native-shell-injected local session token.

### Changed
- Made `make logs`, `make logs-all`, and `make logs-nginx` show the latest 1000 lines by default for easier startup log inspection.
- Removed extra bridge SDK accessibility prechecks from the Makefile; installation, migration, protocol generation, and release package builds now rely directly on the Go module toolchain to validate dependencies.
- Removed frontend OAuth App self-configuration for connectors; the backend environment or desktop built-in configuration now decides whether connectors are available.
- Improved Markdown and preview streaming by separating stable blocks from streaming tails, aligning unclosed code fences to actual content, keeping the previous valid SVG for streaming Mermaid previews, skipping full highlighting during streaming code blocks, and reducing HTML preview reload jitter through head-readiness and throttled commits.
- Improved Markdown table rendering by correcting the formula/GFM table parse order and letting wide tables scroll inside their own container.
- Improved Markdown list rendering by fixing paragraph blocks that forced list-item content onto a new line after the marker.
- Improved Markdown text rendering with safe inline text tags, `<br>` line breaks, and better paragraph wrapping.
- Improved Mermaid SVG rendering with unified edge-label backgrounds, node radius, note colors, and diamond-node rounding.

### Fixed
- Fixed identifiers such as `Cron*(...)` in Markdown being misparsed as emphasis markers.
- Fixed workspace file editor/preview toolbar clicks on text regions triggering editor blur first and causing view jumps.
- Fixed workspace file status sometimes staying in "writing" after an Agent task ended.
- Fixed user message text not aligning by sender direction inside right-side bubbles.
- Fixed attachment preview paths becoming invalid after refresh when opening a user attachment accidentally focused the file tree on the internal `.nexus/attachments` directory.
- Fixed image attachments being sent to the runtime only as `@"path"` text, making first-turn image understanding unreliable, and aligned image content blocks to Claude Code `source.base64`.
- Fixed chat unread counts being stored only globally, missing from conversation rows, and not opening the corresponding unread conversation on click.
- Fixed the Windows installer incorrectly rejecting Windows 11 ARM64 running in x64 compatibility mode because of Inno Setup architecture constraints.
- Fixed desktop chat, sidebar subscription, and completion-notification WebSocket connections not carrying the desktop session token, causing local sidecar rejection.
- Removed GitHub OAuth Client Secret injection from desktop release packages to avoid exposing confidential client secrets in distributed artifacts.
- Fixed macOS Dock re-open resetting the current workspace route to the launcher.

## [0.1.6] - 2026-05-20

### Added
- Added the Windows desktop update download/install flow: a 24-hour-throttled GitHub Release metadata check can download `NexusSetup-*.exe` and sha256 files, verify them, and then prompt to launch the installer.
- Added Windows desktop Inno Setup installers to the release flow, producing `NexusSetup-<version>-<build>.exe`, sha256 files, Start Menu entries, optional desktop shortcuts, and `nexus://` protocol registration.
- Added the Nexus app icon to the Windows desktop app so packaged `Nexus.exe` displays an independent app icon.
- Added a native macOS "Check for Updates..." menu item that performs a 24-hour-throttled background GitHub Release check and prompts the user to open the download page when a new version is available.
- Added the first-stage Windows desktop WPF/WebView2 shell with Go sidecar launch, random local ports, runtime config injection, full launcher default entry, single-instance wake-up, `nexus://` routing, DPAPI credential keys, basic desktop bridge, diagnostic export, smoke scripts, zip/metadata packaging, and GitHub Release app asset upload.
- Added paste-image support to the conversation input and support for uploading images, PDFs, Office files, Markdown, HTML, and common text files as workspace attachments.

### Changed
- Unified desktop app runtime data under `~/.nexus`; macOS and Windows no longer use separate `Application Support/Nexus` or `%LOCALAPPDATA%\Nexus` locations.
- Changed chat attachments to pass structured metadata instead of appending file lists or excerpts to the message body. DM/Room pending queues and history replay now preserve attachment metadata, and Room attachments upload to conversation-level public directories.
- File tools now write structured workspace file artifacts after successful execution and expose a one-click open entry in chat.

### Fixed
- Fixed macOS desktop smoke tests treating `/login` as a startup failure when the app was not logged in.

## [0.1.5] - 2026-05-19

### Added
- Added Room owner configuration during Room creation and management, with an option for unmentioned public messages to be handled by the owner by default before replying or delegating to members.
- Added a macOS app build job to GitHub Release publishing, uploading dmg, sha256, and metadata assets to the same tag release.
- Added CI-friendly macOS desktop smoke fallback through launcher distributed notifications and configurable fallback reveal tolerance.
- Added a macOS app QA checklist and diagnostics for WebView external links/blocking, launcher close reasons, and WebContent termination.
- Added Makefile targets for macOS app development, build, run, smoke, and packaging.
- Added the Nexus concept app icon to the macOS desktop `.app` bundle.

### Changed
- Redesigned the sidebar chat workspace so contacts, capability entries, recent conversations, and the launcher console have clearer information architecture.
- Changed macOS app default launch and `nexus://launcher` to open the main window full launcher home, removed the separate compact launcher overlay, disabled the default `Option + Space` global wake shortcut, and removed launcher shortcut configuration from settings.

### Fixed
- Fixed Room slot state concurrent access risks and stabilized Room async cleanup tests.
- Fixed `nexus-server --help` triggering migrations too early.
- Fixed chat sidebar tab active state being lost after route changes.
- Fixed running macOS app instances not waking the launcher when opened again.
- Corrected macOS smoke validation for the default launcher route so startup and URL wake-up both land on `/`.

## [0.1.4] - 2026-05-19

### Added
- Added Nexus version display: release packages inject version, Git commit, and build time; `/system/version` returns current binary information; and Web settings link to GitHub Release downloads.
- Added Windows release package run instructions covering Claude Code, PowerShell, WinGet, and Git for Windows installation paths.

### Changed
- Agent workspace directories now use `agent_id`; renaming an Agent no longer moves the directory and only updates the database name and workspace `AGENTS.md` identity.
- Improved Windows compatibility for workspace initialization by adding a `nexusctl.cmd` entry and mirroring Claude Skill directories when directory symlinks are unavailable.
- Marked onboarding as read immediately when skipped to prevent the same tour from appearing repeatedly.

### Fixed
- Fixed release package launcher "Enter Workspace" clicks staying on the Launcher page.
- Fixed Agent renames failing on Windows when the workspace directory was in use.
- Fixed incomplete SQLite URL expansion for `~` and Windows path separators, and fixed database open failures when the SQLite parent directory did not exist.

## [0.1.3] - 2026-05-15

### Added
- Made release packages directly runnable: Linux and Windows runtime packages include the server, frontend assets, database migrations, and built-in Skills, and can serve Nexus through one local address after startup.
- Completed the image-generation capability with a dedicated image-generation Provider, built-in `imagegen` Skill, and in-conversation image result previews.
- Enhanced Room collaboration actions with private-domain messages, requests for specific members to reply, small-audience delivery, delayed wake-up, and room-level Skill rules.
- Completed the first internal validation stage for desktop: local sidecar, standalone window, desktop session credentials, startup diagnostics, and internal validation packages now have a closed loop.

### Fixed
- Made session running state rely on actually running tasks, reducing cases where conversations remained "active" after abnormal exit or failed interruption.
- Room deletion now cleans up members, sessions, messages, and execution records to avoid residual data affecting later use.
- Private-domain Room action sender identity is injected by runtime to prevent model-side spoofing or mistaken sender values.
- Private-domain actions no longer echo body text in tool results by default, reducing collaboration-process information leakage.

## [0.1.2] - 2026-05-12

### Added
- Added pending send queues to DM and Room inputs: when a conversation is running or already has queued messages, Enter enqueues new input, and queue items support manual guidance, deletion, and drag sorting.
- Added user-level default message behavior and default new-Agent permission mode to General settings. Default message behavior supports queue/interrupt only, and preferences are written to workspace JSON without adding database tables.
- Preserved the AskUserQuestion interaction channel in bypass permission mode while automatically allowing other tools.
- Replaced stale full session eviction with hot updates for conversation configuration: permission mode and model can switch in place, while changes that require reconnecting, such as cwd or MCP servers, are marked pending reconnect and applied automatically on the next request.
- Added Agent workspace Skill management, including installed Skill display, removal, and removal confirmation to prevent duplicate submissions.
- Improved scheduled-task flow with Agent selection and delivery count refresh.
- Added IM channel and pairing management with channel CRUD, pairing binding, and runtime plumbing, marked as unreleased preview.
- Unified backend API paths under `/nexus/v1`.
- Added Markdown preview/edit mode switching to the editor panel.
- Added `task_started` system message support with backend formatting and frontend presentation.

### Changed
- Removed inline "queue / guide / interrupt" choices from the input box; default message behavior is now controlled in General settings, and guidance remains only as a manual action on pending queue items.
- Reorganized General settings into Appearance, General, and Permissions sections with tighter copy and controls; preferences save immediately after selection, and permission settings are consolidated into four permission-mode dropdown choices.
- Changed DM and Room "guide" behavior into persistent queue state: guided items no longer disappear on click and are consumed only when the corresponding round's PostToolUse hook actually injects them.
- Replayed guidance message history from Claude transcript `hook_additional_context` instead of writing it into the overlay as a duplicate source of truth.
- Room public messages that mention a currently replying Agent no longer force-interrupt that Agent; busy targets receive extra context through SDK streaming input, while idle targets still start a new round normally.
- Room public context is now delivered as per-member cursor increments; fixed collaboration rules go into the SDK append system prompt, while per-round dynamic input keeps only public increments and a one-line natural-language trigger.
- DM conversations can accept additional input while replying, and new messages enqueue into the current streaming conversation instead of killing the active task by default.
- Simplified code block styling by removing red/yellow/green dots, reducing border radius, changing copy buttons to icon-only, and using horizontal scrolling instead of automatic line wrapping.
- Standardized frontend function and prop naming to snake_case across 126 files.
- Split frontend directories by feature domain, refining `types`, `hooks`, `lib`, `features`, and `workspace` into subdomains.

### Security
- Redacted SDK debug log content.

### Fixed
- Fixed guidance queues being consumed too early when the current round had no tool call, making messages neither injected nor visible.
- Fixed DM/Room rounds being treated as prematurely closed when the SDK returned no `result` but the assistant had already completed with `end_turn`.
- Fixed Room public follow-up context missing complete assistant replies without SDK `result`, and fixed manual guidance queue items being overwritten by public increments.
- Fixed guidance queues getting stuck under certain conditions.
- Fixed stuck DM streaming output.
- Added stronger diagnostics for Room round stream interruptions.
- Fixed database migrations not running automatically on service startup.
- Fixed a heartbeat state data race during concurrent access.

## [0.1.1] - 2026-04-25

### Added
- Refined the Room public collaboration mechanism with a `room-collaboration` system Skill, public `@` mention wake-up, follow-up `@` triggers after Agent public replies, and no-reply marker output filtering.
- Added personal avatar settings that reuse Agent avatar assets and synchronize avatars to profiles and login status.

### Changed
- Switched frontend and Docker deployment to pnpm: added `pnpm-lock.yaml`, removed `package-lock.json`, and updated the makefile, Web build image, runtime image, and in-container toolchain registry configuration.
- Changed Room public context to inject only public user messages and other Agents' final public results into Agents, no longer including tool calls, thinking, tool results, and other intermediate process data in other members' context.
- Restored Room input behavior to only restrict Agents that are currently replying; normal messages can still be sent while other Agents reply, and the Room Thread panel no longer closes automatically when result messages arrive.
- Allowed Agent renames that only change letter casing while still blocking truly duplicate names.

### Fixed
- Fixed Docker multi-stage builds where concurrent apt cache reuse could seize `/var/cache/apt/archives/lock` and fail installation.
- Fixed Docker builds where Corepack fetched pnpm metadata from npmmirror and received 404; builds now install a fixed pnpm version through npm.
- Fixed token usage data missing from settings when SDK JSON number types caused usage posting to be treated as empty.
- Fixed personal avatars not displaying in DM, the Room main message area, and Room Thread user messages, and ensured avatar changes trigger message item rerenders.
- Fixed Room rounds filtered by no-reply markers not writing token usage ledger entries.
- Fixed missing public results in Room public context injection and intermediate process data leaking into other Agents' inputs.
- Fixed new Room public messages interrupting the whole round by shared session; now only the explicitly mentioned target Agent is stopped.
- Fixed active Room interruption causing an early SDK stream close to be misclassified as a `round stream closed before terminal` error.

## [0.1.0] - 2026-04-24

### Added
- Landed the Go backend mainline with `nexus-server`, `nexus-migrate`, `nexusctl`, protocol generation, Goose migrations, and layered `gateway / protocol / runtime / chat / room / session / workspace / skills / connectors / automation` architecture.
- Added browser login and multi-user support with HttpOnly Cookie sessions, server-side session revocation, user-level main Agents, and data isolation for workspaces, rooms, sessions, Skills, and connectors.
- Upgraded DM/Room conversation flows with `transcript + overlay / transcript_ref` history as the source of truth, a shared round execution kernel, multi-observer single-controller execution, Room reconnect recovery, and permission-directed dispatch.
- Added the Capability area with a persistent Skill marketplace, structured scheduled task API/UI/MCP tools, heartbeat/cron automation runtime, GitHub Connector OAuth self-configuration, and `nexus_connectors` MCP tools.
- Expanded workspace and external entry points with workspace live subscriptions, file resource blocks, Discord/Telegram channel entries, and main UI capabilities for Agents, Contacts, Rooms, Settings, Scheduled Tasks, and Connectors.
- Upgraded deployment with Go multi-stage Docker images, an nginx gateway, production health checks, GitHub Release workflow, Agent toolchain bundled in runtime images, and Docker owner bootstrap.

### Changed
- Switched default development, build, migration, validation, and release flows to the Go backend; `make dev`, `make db-init`, `make check`, Docker, and release workflows now run around the current Go mainline.
- Refined gateway and business structure: HTTP handlers are split by domain, shared middleware moved into `gateway/shared`, and DM/Room/ingress/automation/WebSocket inbound routing is coordinated by `Dispatcher`.
- Consolidated session and history models: runtime no longer depends on the legacy `messages.jsonl` body path, session and room directories now use readable semantic paths, and history reads are bounded by Claude transcript and Nexus overlay.
- Made `nexusctl` Agent-friendly with global `--json`, `--pretty`, and `--verbose`, separated stdout/stderr responsibilities, unified success/error structures, and added `--password-stdin`.
- Reorganized the frontend around a unified same-origin API client, WebSocket binding semantics, conversation identity, runtime state machine, page-level controllers, and fuller onboarding/help entry points.
- Aligned automation tool parameters with the UI: `schedule`, `execution_mode`, `reply_mode`, agent scope, cron lookback, and lenient defaults now map to an editable and auditable task model.
- Updated documentation for the current architecture, including README, env examples, deployment notes, and reduced specs for session keys, permission runtime, main Agent, message processing, Skills, Rooms, and frontend design.

### Fixed
- Fixed runtime client invalidation, provider/model hot updates, `bypassPermissions` permission handling, tool parameter error display, file path display, SDK dependency prechecks, and Docker Skill root directory resolution.
- Fixed DM/Room inconsistencies around permission confirmation, stop generation, AskUserQuestion, multi-window observation, reconnect recovery, active-state detection, and input-box state.
- Fixed missing `nexus-manager` / `nexusctl` scope in multi-user deployments to avoid cross-user reads or operations on Agents, Rooms, sessions, workspaces, and Skills.
- Fixed local migrations, Alembic multi-head state, legacy auth-domain structure, Go migration detection, frontend dependency installation, and release workflows still referencing the old Python path.
- Fixed security and concurrency issues including Zip Slip path traversal, token timing side channels, sensitive configuration redaction, Resp global singleton mutation, bare `except`, and exception variable reference errors.

### Removed
- Removed the old Python runtime path, legacy sync/backfill, historical migration CLI, old workspace runtime layout migrations, cost-ledger backfills, and several old-field compatibility paths.
- Removed `messages.jsonl` as a runtime body source of truth, along with old session double-writes, old base64/short-hash directory layouts, and old result projection migrations.
- Removed the old frontend conversation store, home conversation controller, manual loading state, old StreamingCursor component, and stale Session/Workspace helper structures.

## [0.0.3] - 2026-03-18

### Fixed
- Fixed Markdown ordered lists rendering numbers and body text as separate lines in the message area, so content no longer breaks unexpectedly after `1.`.

### Changed
- Unified the main frontend visual style, moving the chat workspace, sidebar, status bar, input area, and empty states to one soft-neumorphic design language.
- Unified internal message block styling so `thinking`, tool execution blocks, Q&A blocks, code blocks, and message statistics share concentric radii and consistent panel hierarchy.
- Unified configuration and confirmation dialog styles so `AgentOptions`, permission confirmations, and confirm/input dialogs match the main UI.
- Refined radius, borders, and shadow rhythm for remaining task overlays, Markdown tables, and related components to reduce visual fragmentation.
- Added SQLite ORM models and an initial Alembic migration for `Agent / Profile / Runtime / Room / Conversation / Session`, establishing the new in-app collaboration data skeleton.

## [0.0.2] - 2026-03-17

### Fixed
- Fixed Agent deletion only archiving records without reclaiming workspace directories and active sessions, leaving old workspaces behind.
- Fixed `thinking` blocks disappearing after later assistant snapshots arrived; thinking blocks now remain stable in the same message round.
- Fixed `tool_result` being split into standalone assistant bubbles; tool results now render back inside the corresponding assistant segment.

### Changed
- Rewrote the backend message processor into a thinner `ChatMessageProcessor + AssistantSegment + SdkMessageMapper` structure aligned to the SDK's actual message rhythm.
- Tightened frontend streaming boundaries so only `thinking / text` participate in `StreamMessage` incremental rendering, while tool calls and tool results use full message snapshots.

## [0.0.1] - 2026-03-14

### Fixed
- Fixed delayed frontend display caused by a second typewriter animation over `thinking` and text streaming content, restoring immediate rendering from backend chunks.
- Fixed unstable ordering when assistant segments closed, tool results were inserted, and the same `message_id` was updated in the message streaming path.
- Fixed frontend errors in `TodoWrite` extraction, session deletion, and workspace sidebar rendering for empty blocks or empty `session_key` cases.

### Changed
- Refactored message protocol boundaries by adding `StreamMessage` and unifying backend streaming messages, final messages, and frontend consumption models.
- Adjusted WebSocket/IM sending layers to explicitly separate `message`, `stream`, and `event` transports.
- Passed `include_partial_messages` to the SDK by default and removed invalid frontend streaming/round configuration options.
