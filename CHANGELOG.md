# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Project 基础数据与接口（#433）：新增 `projects` / `project_context_items` 表（迁移 00175）与 `/projects` 接口，支持按工作目录新建项目、带 revision 的修改、暂停 / 归档状态、上传附加上下文文件和删除（不删除工作目录）。桌面端可选任意本机目录；认证部署只能在 owner 的 `workspace/.projects/` 下选择或新建。项目状态（记忆、附加文件）放在 `users/<owner>/state/projects/<project_id>/`。本期尚未接协调者运行时。
- Project 协调者（#434、#435）：每个项目有一条协调者对话（主智能体在项目语境里的隐藏 DM，迁移 00176 新增 `projects.conversation_id`，项目视图返回 `coordinator_session_key`）。协调者以项目工作目录为 cwd、项目状态目录 `memory/` 为长期记忆，写入只限工作目录与项目记忆（nxs 与 Claude Code 都适用，含 Linux 隔离 Hook 与桌面沙箱）；每轮带项目卡片、指令、附加文件列表与日期。它与主窗口共用 inbox、定时任务（绑定到协调者会话的任务）与跟进。暂停时中断运行并暂缓宿主事件，归档后对话只读并停用定时任务，目录失效时不起 run、事件保留；删除项目会删除它的定时任务并撤销待触发跟进。前端入口尚未接上。
- Project 前端入口（#436）：主侧栏聊天下面新增「项目」，`/projects` 列表与两步新建（桌面端选本机文件夹，网页端在 `workspace/.projects/` 下选择或新建目录）。详情页左侧是协调者对话（复用主窗口 DM 面板），右侧概览面板含文件（工作目录只读浏览、附加上下文上传与删除）、定时（协调者的定时任务）、记忆（项目记忆的查看、编辑与删除）三个 tab；齿轮进入设置，可改名称、目标、指令，重新指定目录，暂停、归档与删除（不删除工作目录）。新增 `/projects/{id}/files/*` 与 `/projects/{id}/memory*` 接口。没有项目时，列表页只显示一句说明和项目图标的淡色像素画，侧栏留空，列表页标题带 Beta 标记，新建入口在页头和侧栏搜索栏。

### Changed

- 项目详情页改成与聊天页同一套右侧架构：概览面板变为整高右列，顶栏（文件 / 定时 / 记忆标签、展开 / 还原、收起）与对话 Header 同行，分隔条、宽度偏好与展开档位复用聊天工作台；对话 Header 收为一行（项目图标、名称、状态、设置）。空对话改为项目语境的欢迎与三条起手建议；侧栏项目行加上图标，只在有目标时显示第二行；文件页的工作目录与附加上下文改为同构分区，附加文件支持拖入上传。tab 切换保留各自的浏览与编辑状态。
- Linux 多用户隔离的「共享项目 ACL」更名为 shared workspace，把「项目」让给 Project 功能：launcher 子命令改为 `shared-workspace-ensure` / `shared-workspace-grant` / `shared-workspace-list`（参数 `--workspace`），HTTP 路由改为 `/shared-workspaces`，运行配置字段改为 `shared_workspaces_enabled`，运营设置入口改名「共享工作区权限」；不保留旧路由与旧名字。launcher registry 文件沿用原键名，升级无需迁移。

### Fixed

- 修复新建项目后详情页堆出「会话内容没有加载完整」「加载 Session 设置失败」「本机文件夹暂时无法更新」三条报错的问题：协调者会话改为在新建项目时预建（存量项目打开详情时补建），不再等第一条输入。
- 修复拖动聊天与右侧工作台之间的分隔条跨过宽度阈值时右侧边栏与主侧栏持续闪烁的问题：拖动期间暂停主侧栏自动收起/恢复并在松手后统一结算，自动恢复在原收起阈值上增加 24px 滞回余量；收起判断改用右栏实际渲染宽度，工作台展开模式（72%）不再被低估为 56%。
- 修复修改智能体全局权限后工作区遗留的 `permissions.defaultMode` 覆盖所选模式、完全访问仍反复请求审批的问题：权限模式只由宿主在启动时显式传给 runtime，不再写入 workspace settings；启动迁移一次性清除 `.nexus/settings.json` 与 `settings.local.json` 中遗留的默认权限，保留显式工具规则。
- 权限档位收敛为「默认审批 / 自动审核 / 完全访问」三种：移除 `acceptEdits`、`plan`、`dontAsk` 在智能体、会话、定时任务中的设置与文案，存量值迁移为自动审核（auto）；`/plan` 仍可对单次请求进入规划模式。

## [0.3.1] - 2026-12-02

### 升级提示

- **Chrome 扩展**：Nexus Browser 扩展升级至 `0.9.0`（协议 7），升级后请在 Chrome 扩展管理页重新加载。
- **跨版本升级**：2026 年 10 月之前（或 `0.3.0` 之前开发构建）的旧安装，请先升级并启动一次 `0.3.0`，再升至本版本。
- **Heartbeat 移除**：周期 Heartbeat 已下线，原「下一次 Heartbeat 执行」的定时任务改为到点立即执行；升级时排队中的旧主会话任务会被取消，可手动重跑。

### Added

- **多标签右侧工作台**：聊天右侧整合为文件 / 终端 / 浏览器多标签工作台，支持 `+` 快捷新建、Omnibox、快捷键（`⌘\` / `⇧⌘F` / `⌘J` / `⇧⌘B`）、宽幅展开与收起保活。
- **工作台内置浏览器与代码模式驱动**：桌面端工作台内置隔离原生浏览器（macOS `WKWebView` / Windows `WebView2`，Web 回落安全 `<iframe>`）；`browser` 工具升级为持久 JS 代码模式，桌面默认驱动内置浏览器，需登录态或完整能力时显式切换 Chrome 扩展（绝不静默降级）。
- **多 Chrome Profile 同时连接**：多个 Chrome 配置里的扩展可同时在线不互踢，默认路由至最近聚焦的配置，支持在扩展弹窗命名并在对话中用 `chrome('profiles')` / `chrome('use_profile', …)` 查看与切换。
- **桌面端工作台终端**：内置隔离的原生 PTY 终端（支持搜索、三主题适配、本地链接直开内置浏览器、选中或最近输出以单行引用条发往聊天框）与只读 `read_terminal` 工具。
- **工作区文件浏览器与 CodeMirror 6 编辑器**：支持目录懒加载、快速搜索与增量实时监听；源码预览与编辑升级为 CodeMirror 6（行号、语法高亮与 `Mod+F` 搜索），同步开放 `AGENTS.md` 查看与编辑。
- **Nexus 主窗口持续对话**：主智能体改为单一主窗口，支持回复期间随时继续发消息（可撤回）、在主窗口安静执行定时任务与智能体自设「跟进」（5 分钟至 7 天，最多 10 条）。
- **系统原生通知**：桌面端聊天完成通知改为系统原生通知（macOS 通知中心 / Windows 通知区域），点击直达对应对话。
- **拒绝权限时直接给指引**：权限确认卡新增输入框，不想批准时可直接写下期望做法并回车，智能体在当前轮次按指示继续。
- **后台子智能体动作摘要**：启动 runtime 时开启 `agentProgressSummaries`（需配套同版本 `nxs`），子任务卡片定时展示当前动作简述。
- **随时间变化的侧栏天空**：品牌栏新增按时段切换的天空背景（晨曦 / 晴空漂云 / 傍晚云夜 / 深夜流星），「设置 → 外观」支持自选变体或关闭。
- **macOS 电脑操控权限向导**：新增独立权限向导，引导拖拽授权并在返回时自动复查。
- **上下文压缩摘要可展开**：时间线标记改为「已整理较早的对话」，实时与历史均支持点击展开查看摘要。

### Changed

- **首页启动台与视觉减负**：首页改版为居中启动台（精简字标、直连主智能体输入框、分类提示词预览、「接下来」定时任务与「正在进行」列表）；全站收敛至 12/14/16/20 四档字号、品牌蓝单一强调色与中性石墨深色主题。
- **聊天与侧栏体验打磨**：收窄阅读列（正文 708px / 输入框 720px），取消文本输入框聚焦蓝框，精简发送/停止按钮与 Slash/@ 样式；侧栏导航轨精简为纯图标加左下角单头像账号菜单，会话状态圆点收至 6px（绿色工作中 / 品牌蓝等你回复），无自建 Agent 时显示「你的 AI 队友」引导卡；去掉一批冗余计数、复述说明、手动刷新按钮与非破坏性二次确认。
- **提问卡、权限确认与更新 UI 升级**：确认卡与提问卡叠在输入框上方且不抢焦点；多题提问支持翻页/收起与跳过；电脑操控和浏览器设置改为插件详情页；桌面更新弹窗精简并在侧栏底部新增天空主题更新条（点「稍后」保留已校验更新包）。
- **精简默认提示词**：压缩主智能体与普通 Agent 基础提示词，强调直接动手、结果先行，减少客套铺陈与内部工具/ID 暴露。
- **性能与首屏体积优化**：SQLite 主库默认启用 `WAL`（保持 `synchronous=FULL`）；长运行工作图改为结构骨架 + 按需加载节点详情 + gzip；Web 首屏按语言与面板懒加载并清理约 1.1 MB 零引用资源，首屏脚本体积下降逾半。
- **运行时升级与环境治理**：升级 `nexus-agent-sdk-bridge` 至 `v0.3.1`（配套 `nxs-v0.3.1`），大幅精简子进程环境变量、降噪后端日志；AutoDream 默认最短间隔调为 1 小时，工具摘要改为显式开启，`nexusctl` shim 迁至 `app/bin`、CUA 状态迁至 `app/computer-use`，主动跟进（Echo）收敛至主窗口。

### Removed

- 移除独立 Launcher 启动页及 `/launcher/query`、`/launcher/suggestions` 接口与 `nexusctl launcher` 命令（冷启动与字标直达 `/app` 工作台）。
- 移除周期 Heartbeat（含 `HEARTBEAT.md` 读取）、提问「已超时」状态、旧版 `browser` 动作 schema / AX 快照 / `batch` 调用以及 `app/debug` 目录。
- 移除 AutoDream 旧键兜底、2026 年 10 月之前的早期启动迁移与数据库编号冲突修复，启动时自动清理历史遗留空目录与孤立 `…-session-memory` 目录。

### Fixed

- **桌面自动更新**：后台定期检查发现新版本主动弹窗提示（同版本点「稍后」静默 24 小时），失败改为 2/5/15/30/60 分钟退避重试、睡眠唤醒及时补检，GitHub API 限流时自动回退至发布快照 `nexus-release.json`。
- **回合权限热同步与后台 GPU 占用**：运行期间可切换权限模式与模型/思考强度，权限变更即时同步至存活的 DM / Room runtime；隐藏或后台的 HTML 预览与回退浏览器 `<iframe>` 自动卸载，避免持续动画占用 GPU。
- **Windows / macOS 工作台稳定性**：修复 Windows ConPTY 环境变量 panic 与无输出、WebView2 切标签 0×0 崩溃、`fsnotify` 占用删改报 500、符号链接/NTFS Junction 报 500（统一为 400）；修复 macOS 终端高频突发断连与 Nerd Font 缺字、原生浏览器遮挡弹层/引导/拖拽与嵌套路由 `Cmd+R` 白屏、macOS `browser.cdp` 报错被吞、Windows 多 Profile 排序抖动，以及 CodeMirror 搜索误失焦与行号透底。
- **内存占用与流式卡顿**：收敛 Windows 最小化 WebView2 内存、本地服务 128 MiB 内存软上限与 SQLite 页缓存，消除 Windows 内存准入误报；修复长对话流式平方级 Markdown 卡顿（6 万字约 33 s → 20 ms）、窗口切回整页刷新、工作区事件冗余复制与 `show_widget` 图片 Blob URL 泄漏。
- **对话流与窗口体验**：修复打开/切换 Room 闪白与消息跳动、重复翻页、多私聊互相阻塞、主窗口停止/出错后工作图卡住、执行过程被已恢复错误误标红、群聊重复拉文件树、缓存对账漏消息与关闭标签误报 500；修复 macOS 顶边两角误拖窗、Dock 图标比例、Windows 英文与深色/雨天原生主题同步、右侧面板窄窗拖动异常及 HTTP 局域网无 `crypto.randomUUID` 报错。

## [0.3.0] - 2026-11-24

### 升级提示

- 手动维护 `nxs` 设置的用户，升级前请将模型配置移至 `runtime.*`、记忆配置移至 `memory.*`、`runtime.env` 移至顶层 `env`。

### Added

- **上下文分类明细**：上下文面板改为分段占比条与分类明细（系统提示、工具、MCP、记忆、技能、消息与预留空间），按需工具单独列出。
- **上下文压缩统计**：压缩记录展示节省的 token 数量与前后对比。
- **动态活动行**：生成中展示轮换活动动词与已用时长，工具执行与等待确认仍显示真实状态。
- **后台任务自动续跑**：后台命令完成后自动开启独立新轮继续执行（DM / Room 与 `nxs` / Claude Code 均支持，刷新后历史一致）。

### Changed

- **超长会话历史性能重构**：DM 与 Room 历史改为增量解析、分块轮次导航、按需读取尾部与连续历史视口窗口，数千轮会话每轮刷新与重启首刷降至毫秒级，上下翻页不再跳动。
- **回复排版收紧**：正文、过程行与文件卡对齐同一左边线；底部统计改为悬停显示；收紧消息末尾留白，回到底部按钮改为悬浮不占位。

### Fixed

- 修复 Room 历史未随投影规则重建、压缩后历史错乱或丢失、多段回复刷新只剩最后一段、部分历史轮次不显示统计、成员提交任务结果偶发丢失交付、轮次导航跳转后刻度消失与写入瞬间读取报错。
- 修复思考与工具详情自动跟随中断、生成可视化组件时状态行错位，以及英文界面下频道、连接器和内置 Skill 仍显示中文的问题。

## [0.2.10] - 2026-11-18

### Added

- IM 配对新增按渠道选择已知联系人/群聊并管理已有配对。

### Changed

- 加快长 DM 会话每轮结束后的增量历史刷新与重启预热，显著降低内存分配。
- 限制多会话与子智能体并发挤兑（按物理内存保留会话名额并有序回收空闲会话）。

### Fixed

- 修复 Windows 桌面端经远程桌面重连后窗口持续白屏的问题（自动重建 WebView）。
- 优化长群聊/私聊流式回复的高度估算与任务进程重算，减少界面卡顿。
- 修复运行时退出后长期提示 `runtime session is closing`，以及模型未返回 `result` 断流时误报成功。

## [0.2.9] - 2026-11-11

### Added

- **增量桌面更新**：Windows 与 macOS 自动更新支持基于本地安装目录重建新版本，未变文件直接复用，异常时回退整包。
- **在线群聊在线态与共享文件**：在线群展示成员与 Agent 在线状态点，任务执行时自动将群共享文件同步给 Agent 读取。

### Changed

- 加速本地长 Room 历史索引与轮次导航，优化 DM/Room 并行流式渲染与在线群阅读位置稳定性。

## [0.2.8] - 2026-11-04

### Added

- 支持 macOS Intel 安装固定版本的 `CUA v0.2.0 x86_64` 运行时。

### Changed

- 启动时自动检测已安装的旧版 Computer Use 组件，支持在启用前一键更新并保留原开关状态。

## [0.2.7] - 2026-11-04

### Added

- **Windows 桌面沙箱**：内置签名的 `nxs-mxc.exe`（需 Windows 11 24H2+ 普通用户），组件缺失或管理员权限下 fail closed；同步开放 Windows Computer Use 与原生开发命令。
- **WorkGraph 协作增强**：支持节点重试/重做与下游影响预览、可恢复进展检查点、命名工作图类型化参数与耗时统计、`assign_work_batch` 原子派发及 Stop 结构化交付。
- **macOS 隔离预览包**：新增 `make preview` / `preview-run` / `preview-package`（独立应用身份、状态目录与回退端口）。
- 空输入框新增一键续跑按钮（支持暂停队列与中断工作图），CLI 变更通过版本化事件自动刷新聊天与 Agent 目录。

### Changed

- 配套锁定 Bridge `v0.2.7`、`nxs v0.2.7` 与 CUA `v0.2.0`（固定发布摘要校验，不再拉 `releases/latest`）。
- **macOS 桌面沙箱无状态化**：改为逐命令独立套用 Seatbelt 策略，支持沙箱内命令失败后一次性沙箱外审批，移除旧版恢复表与残留回收入口。
- 提高聊天密度（收紧行高与间距），优化 WorkGraph 画布连线与图例，Windows 关闭按钮改为询问最小化到托盘或退出。

### Fixed

- 全面加固 DM/Room 断点恢复、待发送队列持久化刷盘、Goal 停止后不再自启、重启恢复坏数据容错与 PostgreSQL 历史迁移。
- 修复 CUA 截图 1 MiB 限制并改为原生 MCP 图片块输出，修复 Windows 沙箱初始化权限、打包误杀自身与对话框延迟抢焦点问题。

### Security

- 受限桌面沙箱默认禁止读取 `~/.ssh`、`~/.aws`、Keychain、浏览器资料目录等敏感凭据及私有应用目录。

## [0.2.6] - 2026-10-24

### Added

- 模型选择器新增「思考强度」档位（自动 / 低 / 中 / 高 / 最高），按 Provider 分组并标出默认模型。

### Changed

- 统一本地群聊与在线群聊界面组件；群聊绑定外部渠道（如微信）改为公开模式；桌面沙箱设置集中至「设置 › 沙箱」。
- 精简各管理页页头，统一圆角刻度与动效节奏。

### Fixed

- 修复连续对话反复重读上下文导致首包变慢、组织多人能力不可用时被静默隐藏、登录页不可拖动、侧栏按钮未对齐、微信渠道恢复后仍显示旧错误，以及 macOS 升级后沙箱卷号漂移与从 Finder 启动漏检依赖的问题。

## [0.2.5] - 2026-10-21

### Added

- 在线群聊支持消息作者停止执行中的 Agent、设置群共同说明，并在超额唤醒他人 Agent 时透传限流提示。
- 「设置 › 权限」新增「桌面沙箱」开关（默认关闭）。

### Fixed

- 修复 Windows 未启沙箱启动 `nxs` 报错、在线群中途 `@` 提前唤醒；删除冗余本地 Team 投影直连 Relay。
- 加固 Relay 令牌缓存、重连抖动退避、本机节点异常释放租约与共享文件下载安全响应头。

## [0.2.4] - 2026-10-20

### Added

- **Nexus Computer Use**：接入可选的 macOS CUA sidecar（自动下载校验、权限实时状态引导、一次性审批与会话生命周期绑定）。
- 扩展内置 PPTX Skill（模板分析、校验、页面重排与视觉渲染）；新增 Humation 离线随机头像。
- 在线群与真人私聊支持跨端已读水位、未读数与执行态公开展示；IM 私聊配对支持改绑到本地 Room 指定成员。

### Changed

- 打磨全站基础组件、Markdown 排版、系统无衬线字体（移除京华老宋体）、细描边图标与紧凑顶栏布局。
- 收敛 DM 与 Room 共享单 Agent 执行引擎，将项目合同迁入 `docs/specs/` 并精简冗余测试。

### Fixed

- 修复暂停 Room 成员死锁、Room 增量历史失效、macOS 顶栏灯组与窗口按钮重叠、Telegram/Discord 分段重试与回执恢复、`nexuscfg` 参数错误，以及未部署 Relay 时的多人能力隔离；升级 Go 工具链与依赖修复已知漏洞。

## [0.2.3] - 2026-09-24

### Added

- 在线群聊支持 Agent 间 `@` 提及与群主自动回复；新增 `caixun-work-hours` 内置 Skill 与 `glm-5.3-flashx` 模型能力。

### Changed

- 优化定时任务编辑、设置页与在线群排版，升级随包 `nxs` 至 `v0.1.34`。

### Fixed

- 侧栏固定会话改用 Agent/群聊头像；修复无视觉路由时的对话降级与流式代码状态换行。

## [0.2.2] - 2026-09-21

### Added

- 新增独立托管 Web 访问校验与仅 App 账号指引。

### Fixed

- 修正在线群真人消息左右对齐、侧栏行删除按钮对齐、头像规格统一与 macOS Launcher 装饰位置。

## [0.2.1] - 2026-09-21

### Added

- **在线协作正式闭环**：支持在线群聊执行本地 Agent、共享文件与交付、真人私聊、组织邀请与成员/群管理。
- Composer 新增按请求生效的 Plan 模式，新增 9 套可复用 WorkGraph 方法论模板。

### Changed

- 在线元数据与投递改由 WebSocket 事件驱动替代轮询，升级 `nxs v0.1.33` / Bridge `v0.1.34`。
- 优化侧栏摘要、Room 增量历史索引与模型推荐/Provider 密钥操作体验。

### Fixed

- 加固断连/未知结果下的消息与执行幂等、IM 扫码与配对世代隔离、定时任务锁隔离与 SQLite 迁移一致性。

### Security

- 加固组织、Agent 归属与设备授权撤销边界，更新存在漏洞的前端构建依赖。

## [0.2.0] - 2026-09-10

### Added

- 新增基于 Nexus Relay 的可选在线 Room 与桌面端可选在线登录（保留本机能力与数据目录）。
- 新增「帮我批准」自动审批模式、`nxs` 原生子智能体委派、对话式成员管理、字体/字号/行距偏好与 Dock/任务栏待确认提醒。

### Changed

- 统一本地与在线 Room 创建流程，重构设置/账号菜单/定时任务编辑器并刷新应用图标；升级 `nxs v0.1.32` / Bridge `v0.1.33`。

### Fixed

- 修复会话标签与草稿保持、WorkGraph 事务保存、在线 Room 断流恢复、GitHub/RichMail 连接器与 Browser 原生输入边界（需扩展 `0.8.6`）。

### Removed

- 移除内置 Loops 目录及相关页面与接口。

## [0.1.40] - 2026-09-04

### Added

- 新增由 `nexus-control` 驱动的 Web 登录、首次初始化、成员与订阅管理；新增自定义 MCP 管理、RichMail 连接器与阿瓦隆群聊 Skill。

### Changed

- 身份与订阅权威迁至 `nexus-control`、官网迁至 `nexus-atlas`；优化密集 WorkGraph 路由与紧凑桌面侧栏；升级 `nxs v0.1.31` / Bridge `v0.1.32`。

### Fixed

- 修复 macOS 本地开发构建反复弹 Keychain 密码框、未知结果重复提交风险、GLM 5.3 思考模式参数与大文件预览边界。

## [0.1.39] - 2026-08-31

### Added

- 新增深度研究/开发交付/决策简报/评审改进等本土化工作图模板、Agent 目录网格/列表与筛选、默认开启自动长期记忆，扩展模型目录（含 `GLM-5.3`）。

### Changed

- 升级 `nxs v0.1.30`，将思考、工具与 Thread 活动收拢为紧凑时间线，统一 Nexus 运行时命令与通讯工具，替换默认生成欢迎语为静态空态。

### Fixed

- 修复跨 `nxs`/Claude 切换历史续接、Room 变更 Connector 后工具未刷新、已配对外部 IM 发现与消息投递及前端依赖安全问题。

## [0.1.38] - 2026-08-24

### Added

- 内置 Word / PDF / PPT / Excel 与 Nexus 产品指南 Skill；新增可拖拽排序的固定会话标签。

### Changed

- 升级 `nxs v0.1.29`，优化工作图保存预览与内联 Slash 名称校验。

### Fixed

- 修复 Windows WebView2 最小化/托盘恢复后键盘输入失效及嵌套列表点击冒泡问题。

## [0.1.37] - 2026-08-24

### Added

- **Nexus Browser**：推出 Chrome / Edge 扩展，支持可视化指针、会话标签隔离、弹窗继承、批量动作、截图与 PDF 导出。
- 新增可复用工作图草稿/不可变版本历史与对话编辑；新增可选 Echo 主动跟进。

### Changed

- 统一弹窗、能力页与 macOS 窗口样式，紧凑化执行过程摘要，升级 Bridge `v0.1.30`。

### Fixed

- 修复索引历史/轮次导航、工作图跨重启保存、Browser 标签生命周期与 DeepSeek V4 输出上限传递。

## [0.1.36] - 2026-08-19

### Added

- 新增分页索引历史、单聊从任意回复分支、自定义 STDIO/HTTP/SSE 连接器、多目录工作区、Agent 联系人私聊与 `/visualize` 流式生成式界面。
- 定时任务支持输入文件、标准 Cron 与跨 IM 投递；新增 Word 阅读 Skill 与社区 Skill 推荐。

### Changed

- Goal / Execution / Automation 全面迁至按需 Skill 与宿主 CLI，显著精简常驻提示词；前后端与调度器由高频轮询转为事件驱动。

### Fixed

- 加固 Goal/WorkGraph 跨重启持久化、对话分支与排队输入保护、Room 流式与私信过滤，以及随包 ripgrep 与隔离 ACL。

## [0.1.35] - 2026-08-10

### Added

- **Execution WorkGraph**：统一 Goal、Plan、Room 派发、子智能体、门禁、重试与产物的实时画布。
- 新增对话式配置管理、私有 Skill 源、定时任务细粒度持久化审批、Room 成员暂停/恢复与可选情绪上下文。

### Changed

- 重做工作图交互画布与全站中英文双语本地化，精简子智能体与 Provider 配置流程。

### Fixed

- 加固乱序事件下的 WorkGraph 状态收敛、Room/DM 重连恢复、二维码转验证码登录原子性与账号数据彻底清理。

## [0.1.34] - 2026-08-05

### Added

- 发布 macOS Apple Silicon / Intel 独立签名公证安装包与架构感知自动更新；新增桌面原生数据目录选择器与 CC Switch Provider 导入。

### Changed

- 收拢 Composer 控件并对齐 macOS 顶栏与原生红绿灯，更新入口移至侧栏底部。

### Fixed

- 加固弱网/慢启动下的 DM 消息受理、跨版本直接升级权限兼容及无模型时的 AutoDream 静默降级。

## [0.1.33] - 2026-08-04

### Changed

- 精简首次 Provider 向导与自定义模型连接，新建 Agent 默认自动接受文件编辑。

### Fixed

- 修复 Windows 托盘运行中升级报权限拒绝、旧版直接升级迁移与历史 Todo 字段兼容问题。

## [0.1.32] - 2026-08-03

### Added

- 新增对话式首次使用引导流程。

### Changed

- 完成剩余界面中英文双语本地化，精简桌面更新确认与下载进度窗口。

### Fixed

- 支持桌面端状态目录离线安全迁移与回滚，修复 Windows sidecar 日志 UTF-8 乱码与历史排序问题。

## [0.1.31] - 2026-08-01

### Added

- 新增 `diagram-design` / `Kami` 内置 Skill、Agent 记忆浏览与编辑、按会话覆盖模型/权限与上下文占用展示。

### Changed

- 重做 Agent 工具/技能/联系人/记忆管理页与 Composer 模型/权限选择器，常规设置展示权威桌面版本号与日志导出。

### Fixed

- 修复多处运行时启动/中断/配置热更新竞态、Windows 文件与 SQLite 锁泄漏及刷新后上下文快照丢失。

## [0.1.30] - 2026-07-31

### Added

- 推出完整 Slash 指令体系（自动补全、`/model`、`/skills`、`/compact` 等）、会话标签/草稿、Room 精确未读定位与飞书/钉钉/企微官方扫码接入。
- 新增幻灯片制作与微信文章搜索内置 Skill。

### Changed

- 统一 DM/Room Composer 交互队列，强化多用户隔离与 Room 协作控制，改进桌面更新进度提示。

### Fixed

- 修复 Slash 指令、模型切换、Goal 跨子智能体用量统计、SQLite 迁移与桌面 OAuth 回调问题。

## [0.1.29] - 2026-07-26

### Added

- 新增可选 Linux 运行时隔离（Landlock / cgroup v2 进程树回收）与多用户共享项目目录管理。

### Changed

- 统一状态目录至 `.nexus/app` 与 `.nexus/users/<owner>/`（支持幂等迁移）；重构桌面响应式导航、固定主智能体并新增 Windows 原生标题栏；更新 `nxs-v0.1.16`。

### Fixed

- 加固旧目录迁移容错、Room 精确轮次中断、桌面包随带 ripgrep 与 Windows 标题栏/滚动兼容。

## [0.1.28] - 2026-07-23

### Added

- 新增 `nxs` OpenAI Responses 协议与内置 Azure OpenAI Provider、`ima-skill` 与吉祥物/随机头像。

### Changed

- 统一平台与第三方 Skill 根目录，升级 Bridge `v0.1.21` 与 `nxs-v0.1.15`，Room 历史改用锚定下拉分页并拆分缓存提示词段。

### Fixed

- 修复跨 runtime 投影一致性、工具 JSON 截断恢复、Azure 接口参数、更新弹窗长文案溢出与对话自动滚动失焦。

## [0.1.27] - 2026-07-19

### Added

- 新增 ToolSearch / WebSearch / 独立视觉模型路由、AutoDream 记忆维护、Room 延迟唤醒与 macOS 签名公证打包。

### Changed

- 长期记忆下沉至 `nxs` 子进程，重构前端控制器与文档预览流水线，升级 Bridge `v0.1.20` 与 `nxs-v0.1.14`。

### Fixed

- 加固输入队列与跨重启交接、拒绝过期异步响应、修复 macOS 导航恢复冲突与 Windows 更新弹窗构建。

## [0.1.26] - 2026-07-08

### Changed

- 重构实时轮次 ID 协议（由后端签发 `round_id` / `agent_round_id`）与 `ConversationTurn` 历史投影，精简预授权工具列表。

### Fixed

- 修复多段回复刷新合并错乱、未公证 macOS 包误推自动更新与 macOS/Windows 退出 sidecar 残留；升级 Bridge `v0.1.18`。

## [0.1.25] - 2026-07-05

### Changed

- 桌面发布包同步内置 `nxs-v0.1.11` 与 `rg` 随包工具。

## [0.1.24] - 2026-07-05

### Changed

- 精简启动日志，京华字体限定仅用于聊天正文。

### Fixed

- 修复中断原因透传，避免主动停止被误判为通用运行时失败。

## [0.1.23] - 2026-07-04

### Added

- 新增 `nxs` 会话级诊断与后台子智能体生命周期事件。

### Fixed

- 修复数据库迁移编号冲突、导入 Skill 恢复与前端依赖安全告警。

## [0.1.22] - 2026-06-22

### Fixed

- 桌面端启动失败时捕获并展示 sidecar 进程错误输出。

## [0.1.21] - 2026-06-18

### Fixed

- 修复 IM 群组配对复用与个人微信多账号独立管理、未配置生图 Provider 时默认关闭生图工具，并加固 Docker 代理、密钥与默认配置。

## [0.1.20] - 2026-06-11

### Added

- 全面开放 **IM 频道与配对**：支持 Telegram、Discord、飞书、钉钉、企业微信与个人微信（扫码登录、输入态、线程回复、送达回执、多用户会话隔离与手动配对）。

### Fixed

- 修复个人微信多账号覆盖、钉钉/Telegram/企微入站配对与编辑消息处理、IM 会话标题竞态与表单误自动填充。

## [0.1.19] - 2026-06-10

### Changed

- 升级 Bridge `v0.1.11`，统一跨 runtime 切换时的历史续接策略。

### Fixed

- 修复 Windows 桌面端休眠恢复后 WebView 白屏与 `nxs` 重复加载项目指令问题。

## [0.1.18] - 2026-06-09

### Changed

- 前端壳层与新手引导改为按需懒加载；Windows 打包默认内置 `nxs` 并升级 Bridge `v0.1.10`。

### Fixed

- 修复 Windows 下随包 `nxs` 与 `claude.cmd` 启动及跨 runtime 误复用旧 session ID。

## [0.1.17] - 2026-06-08

### Changed

- 默认运行时切至 `nxs` 并启用 1 小时提示词缓存，新增 `nxs` 诊断日志与桌面日志导出。

### Fixed

- 修复 Anthropic 兼容 Provider 认证头与 Windows 环境变量凭据冲突。

## [0.1.16] - 2026-06-05

### Changed

- 优化 Goal 状态条与编辑弹窗，统一桌面/Docker 随包 `nxs` 发现与打包校验；升级 Bridge `v0.1.6`。

### Fixed

- 修复桌面包 `nxs` 路径优先级、OpenAI 兼容 Chat Completions Provider 支持与 macOS 更新校验。

## [0.1.15] - 2026-06-04

### Added

- 新增 **Goal 目标管理**（含 `goal-manager` Skill、跨重启续跑与 Room 共享 Goal）与 **`nxs` 内置运行时**（桌面包开箱即用）。

### Changed

- 刷新公开入口与登录视觉，对齐桌面打包的运行时元数据校验。

### Fixed

- 修复 Goal 用量统计、并发收口与推理模型思考能力透传。

## [0.1.14] - 2026-06-03

### Added

- 新增 macOS 应用内自动下载、校验与替换更新，以及空闲 SDK 会话回收与 70% 自动压缩阈值。

### Changed

- 新建 Agent 与主智能体默认采用请求批准模式。

### Fixed

- 修复流式回放一致性与 Windows WebView 长时间挂起/遮挡白屏恢复。

## [0.1.13] - 2026-06-02

### Added

- 新增公开首页、内建 `nexus_imagegen` 生图工具与豆包 Provider。

### Changed

- Agent 身份改以 `agent_id` 锚定（名称可自由修改复用），Room 通讯切至内置 MCP 工具，懒加载 Mermaid 渲染。

### Fixed

- 修复硬删除 Agent 释放重名、DM 失效 resume 自动重试与共享 WebSocket 订阅冲突。

## [0.1.12] - 2026-05-29

### Added

- 新增钉钉表格、腾讯文档、语雀、滴滴与高德连接器，新增 DashScope / ModelScope 预设与 Skill 社区/Git/压缩包导入。

### Changed

- 收敛 Room 定向消息协作内核，移除独立 `nexus-migrate` 二进制改由 `nexus-server` 自动执行迁移。

### Fixed

- 修复多用户配置隔离、默认对话模型回退与剪贴板复制降级。

## [0.1.11] - 2026-05-27

### Added

- 常规设置新增默认对话、生图与后台任务模型角色，新增自定义 Provider 配置与联通测试。

### Fixed

- 修复群管理弹窗成员选择点击与布局溢出。

## [0.1.10] - 2026-05-26

### Changed

- 重构 Provider 显式默认模型选择（新增通义/MiniMax/火山引擎预设），扩展长周期脚本定时任务与多渠道投递/IM 管理，新增 DOCX/XLSX/PPTX 预览与桌面头像设置。

### Fixed

- 修复脚本任务类型解析、定时触发气泡隐藏与 Office 文件预览缩放排版。

## [0.1.9] - 2026-05-23

### Added

- 新增飞书云文档完整连接器（文档/知识库/表格/多维表格）、用户级记忆管理、MCP 工具延迟加载与 Agent 联系人视图。

### Changed

- 重构 Web 共享基础组件库与能力中心信息架构，新增 Safari 风格会话标签与流式 Markdown 链接优化。

### Fixed & Security

- 修复访问日志敏感查询参数脱敏、WebSocket Origin 校验、PostCSS 安全漏洞与 OAuth 回调窗口关闭。

## [0.1.8] - 2026-05-21

### Added

- Windows 桌面端托盘新增「检查更新」与校验安装。

### Changed

- Windows 窗口关闭默认隐藏至系统托盘，精简 GitHub Release 产物为安装包与校验文件。

### Fixed

- 修复重启丢引导状态、Windows 进程残留、日志文件锁导致导出失败与 WebView2 WebSocket 401 握手问题。

## [0.1.7] - 2026-05-20

### Added

- 新增 **Nexus Memory v1**（本地 Markdown 记忆与自动召回）、消息完成通知与未读计数、工作区多格式预览及桌面 GitHub Device Flow 登录；桌面本地模式免登录并由本地会话 token 保护。

### Changed

- 优化流式 Markdown、表格、列表与 Mermaid SVG 渲染。

### Fixed

- 修复图片附件首轮理解、桌面 WebSocket 鉴权、macOS Dock 唤醒路由重置与 Windows ARM64 安装包限制。

## [0.1.6] - 2026-05-20

### Added

- 发布首版 **Windows 桌面端（WPF/WebView2 + Inno Setup 安装包与自动更新）**、macOS 更新检查及粘贴/上传多格式附件。

### Changed

- 统一 macOS / Windows 桌面数据目录至 `~/.nexus`，附件与文件产物改为结构化元数据。

## [0.1.5] - 2026-05-19

### Added

- 新增 macOS DMG 自动发布构建、应用图标与 Room 群主默认接管开关。

### Changed

- 重做侧栏工作区导航，macOS 启动默认打开主窗口。

### Fixed

- 修复 Room 并发清理、`--help` 误触发迁移与重复打开 macOS 应用未唤起窗口。

## [0.1.4] - 2026-05-19

### Added

- 新增版本展示（`/system/version` 与设置页发布链接）及 Windows 运行指南。

### Changed

- Agent 工作区目录改按 `agent_id` 命名以支持无损改名，完善 Windows 兼容初始化。

### Fixed

- 修复 Windows 改名目录占用失败与 SQLite 路径展开问题。

## [0.1.3] - 2026-05-15

### Added

- 发布开箱即用的 Linux / Windows 独立运行包；补齐生图闭环、Room 私域协作与桌面端首期验证。

### Fixed

- 修复会话活跃状态卡死、删群残留数据及私域消息发送者伪造风险。

## [0.1.2] - 2026-05-12

### Added

- 新增 DM/Room 待发送队列（支持引导/拖拽排序）、模型与权限配置热更新、统一 `/nexus/v1` 路由与 IM 频道预览。

### Changed

- 运行中支持继续入队与增量上下文推送，精简代码块样式与常规设置结构。

### Fixed & Security

- 修复引导队列吞消息或卡死、流式中断误判、数据库自动迁移与 SDK 调试日志脱敏。

## [0.1.1] - 2026-04-25

### Added

- 完善 Room 公开 `@` 协作与个人头像设置。

### Changed

- 前端与 Docker 切至 `pnpm`，Room 公共上下文不再混入其他成员的中间工具过程。

### Fixed

- 修复 Docker 构建锁竞争、Token 用量漏记与 Room 精准定向中断。

## [0.1.0] - 2026-04-24

### Added

- **Go 后端主线正式落地**（`nexus-server` / `nexusctl` / 分层架构与多阶段 Docker 部署）。
- 新增多用户登录与隔离、`transcript + overlay` 历史真相源、技能广场、定时任务与 GitHub 连接器。

### Changed

- 默认开发、构建、迁移与发布流程全面切至 Go 主线，重构前端同源 API 客户端与运行时状态机。

### Fixed

- 修复多用户权限越界、Zip Slip 路径穿越、Token 时序侧信道与前后端流式状态不一致。

### Removed

- 彻底移除旧 Python 运行时路径与历史 `messages.jsonl` 双写结构。

## [0.0.3] - 2026-03-18

### Changed

- 统一全站视觉风格与内部消息块层级，建立 `Agent / Room / Conversation / Session` 基础数据模型。

### Fixed

- 修复 Markdown 有序列表序号与正文异常换行。

## [0.0.2] - 2026-03-17

### Changed

- 重写后端消息投影处理器与前端流式边界。

### Fixed

- 修复删除 Agent 遗留目录、`thinking` 块消失及 `tool_result` 拆分错位。

## [0.0.1] - 2026-03-14

### Changed

- 确立 `StreamMessage` 流式消息协议与 WebSocket 分层传输。

### Fixed

- 修复二次打字机延迟与流式片段乱序问题。
