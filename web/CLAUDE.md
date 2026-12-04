# web/ - React 19 + Vite 7 前端

## 前端工程与设计系统入口

- 视觉与交互判断只以根目录 `design.md` 为准；代码所有权、依赖方向、组件晋升、注释、测试与 Agent 修改流程以 `docs/specs/frontend-engineering-spec.md` 为准。
- 新代码遵循 `entries -> app -> pages -> widgets -> features -> entities -> shared` 的单向依赖；迁移前的旧目录不是继续增加反向依赖的先例。
- 公共 UI 按 `token -> recipe -> primitive -> pattern -> domain widget` 分层。业务组件不得复制 raw color、任意阴影、任意高 z-index、公共圆角、产品断点或 dialog/overlay 视口公式。
- 修改业务入口、状态机、协议 mapper、复杂 Hook 或跨文件基础组件时，同步维护顶部 `INPUT / OUTPUT / POS` 契约；注释解释所有权和失败边界，不复述 JSX。
- 目录级（L2）文档写在该目录 `index.ts` 顶部注释，与 Go 包的 `doc.go` 同构：职责与约束、`L2 | 父级: …` 和 `[PROTOCOL]: …`；没有真实导出的目录 `index.ts` 只含该注释和 `export {};`，不得借机变成聚合出口。改动目录内代码前先读它，目录职责变化时同步更新。`src/` 下不再放 `CLAUDE.md`/`AGENTS.md`，ESLint `nexus/directory-doc` 与合同测试负责门禁。
- 公共视觉修改必须检查全部消费者，并覆盖窄屏、三主题、键盘焦点和叠层关系；源码正则只能作为架构门禁，不能替代真实交互测试。
- Frontend behavior tests live beside their owners and run in Vitest (TS/TSX/MJS). Node scripts cover static tools and native fixtures only. Gallery registration is voluntary.
- 开发专用 `ui-gallery.html` 用于快速查看共享组件外观，不是验收门禁；它直接消费 `shared/ui`，用 `theme` 与 `locale` 查询参数固定检查条件，不得加入生产构建入口或演变成第二套组件实现。
- 检查命令与适用范围见 `AGENTS.md` 和 `docs/testing/test-system.md`；日常静态检查、目标行为测试与显式全量检查分开运行。
- 前端治理固定按三阶段执行：先将可归并的私有控件、样式和交互收口到唯一共享所有者；再基于真实 Web/macOS/Windows 页面复核规范本身的尺寸、密度、字体、命中区、交互状态、频闪与近似模块一致性；最后反向扫描原生控件、重复常量、过渡适配层、无引用导出、不可达分支、失效状态和过期文档，逐项合并、删除或登记为有测试的边界例外。详细退出条件见 `docs/specs/frontend-engineering-spec.md`。

React 19 + Vite 7 + React Router 7 + Tailwind 4 + Zustand + TypeScript

## 目录结构

```
src/
  app/         - 应用 Provider、路由、样式与常驻布局壳层；`auth/` 持有认证事务，`runtime-options-resource.ts` 负责编排运行时配置拉取与快照提交
  bootstrap/   - 启动阶段编排、React 根渲染与桌面恢复；`recovery/` 分离 chunk/auth 错误、重载哨兵和空白渲染 watchdog
  entries/     - App、Settings 与 OAuth 等构建入口
  pages/       - 页面入口与浏览器协调；`room/` 和 `contacts/` 各自分离页面控制器与 URL 协调，`projects/` 只做列表与详情路由装配
  features/    - 领域功能实现；`access/` 统一 Login/Setup 的品牌入口、背景与响应式布局，认证和初始化命令仍留在各页面控制器；`team/` 负责显式在线 Room 的成员、邀请、快照、差量、WSS 水位与幂等消息提交；`home/home-directory-resource.ts` 负责侧栏与通知共用的聊天目录，`home/hero/` 分离 ASCII Hero 的视图、Canvas 生命周期和粒子模型，`home/notifications/` 分离通知投影、浏览器边界和 Room 协议，`home/sidebar/` 分离聊天/联系人入口、目录投影、未读聚合与 Room 命令，`agents/agent-detail-navigation.ts` 统一 Room 与联系人详情的 Agent 栏目信息架构，`agents/options/` 统一可编辑字段投影、mutation 参数、草稿、校验、自动保存调度与显式保存事务，`contacts/` 只提供目录、卡片和详情视图，`projects/` 按 directory/sidebar/list/create/work-dir/detail/settings 分离项目目录资源、侧栏、列表、两步新建、工作目录选择、详情（协调者对话复用 `conversation/room/dm/main-agent-session-panel.tsx`、`detail/overview/` 任务/上下文/定时 tab）与设置，`memory/memory-source.ts` 定义 Agent / Project 共用的记忆来源，`memory/catalog/` 负责来源级记忆目录请求与投影，`memory/document/` 分离文档作用域状态、实时资源、保存事务和视图，`conversation/room/workspace/controller/` 分离 Workspace Agent 作用域、文件资源、路径模型和命令，`conversation/room/workspace/view/` 分离文件列表布局、浏览器和弹窗，`capability/skills/` 负责技能市场及其状态域，`capability/connectors/` 按 catalog/detail/auth/controller/custom 分离目录、详情、认证、命令和自定义 MCP，`capability/channels/` 按 catalog/connection/pairings 分离频道目录、连接状态机与 IM 配对，`capability/scheduled/controller/` 分离任务列表资源与写命令，`capability/scheduled/board/` 负责真实状态看板、必要信息卡片和建议空态，`capability/scheduled/dialog/` 按 form/schedule/resources 分离任务表单、调度规则与依赖资源，`capability/scheduled/pickers/` 统一时间列和锚定浮层，`conversation/shared/goal/` 负责 Goal 资源快照、命令和视图，`conversation/shared/session/` 统一 DM/Room 会话基础设施并由各投影定义窄 Session Source，`conversation/shared/timeline/` 负责时间线投影与窗口加载，`conversation/shared/timeline/scroll/` 负责跟随、锚定、动画和轮次 DOM 协议，`conversation/shared/todos/` 负责合并 TodoWrite、TaskCreate/List/Update 与运行时任务，`conversation/shared/composer/controller/` 负责 DM/Room 输入状态与动作协议，`conversation/shared/feed/` 负责 DM 轮次渲染及共享虚拟列表协议，`conversation/shared/message/item/` 按 controller 与 view/content/assistant/user 分离轮次投影、内容块、助手和用户视图，`conversation/shared/subagent/` 负责子智能体列表和只读线程资源，`conversation/room/dm/panel/` 负责 DM 页面模型与视图（`personal` 声明主窗口个人助理呈现），`conversation/shared/resident-threads/` 负责后台任务（常驻线程）的作用域快照、推送刷新、分组/圆点投影与流内任务卡，`conversation/room/resident-threads/` 负责主窗口工作台「任务」标签与项目「任务」tab 共用的任务面板与详情，`conversation/room/deliverables/` 负责主窗口工作台「产出」标签（交付文件列表快照与面板），`conversation/room/surface/header/` 保存 DM/Group 共用导航，`conversation/room/surface/mobile/` 分离移动端头部、会话 Sheet 和全屏 Overlay，`conversation/room/surface/layout/` 负责桌面分栏与右栏编排，`conversation/room/surface/workbench/` 负责聊天右侧多标签工作台（顶栏标签、Omnibox 启动页、保活容器与桌面快捷键），`conversation/room/group/chat/panel/` 负责 Room 会话编排，`conversation/room/group/chat/feed/` 负责 Room 轮次渲染，`conversation/room/group/round/` 负责 Room Agent 轮次与 Thread 纯投影，`conversation/room/members/` 负责 Room 成员与设置表单，`conversation/shared/session-navigator/` 负责轮次导航，`settings/operations/` 负责组织治理、成员管理、角色受限的订阅运营与公共 Provider 管理，`settings/general/` 按 model/sections/components 分离通用偏好、模型、Echo 开关与视图，`settings/personal/` 分离个人资料资源、头像/密码命令、密码规则和视图，`settings/shared/` 保存设置型表面的跨域共享 UI，`settings/provider-settings/` 按 `model/`、`actions/config/` 与其他窄动作分离 Provider 纯模型、字段联动、持久化、删除和模型命令
  features/conversation/shared/execution/ - 后端 WorkGraph 的唯一只读资源、状态投影、Composer 实时缩略图与 DM/Room 共用完整工作图 Surface；隐藏编辑 DM 按服务端返回的 exact Agent ID 补载全局 Agent 目录，不以来源会话成员列表判定编辑器能否打开
  features/conversation/shared/terminal/ - 工作台交互式 PTY 终端视图，仅桌面 App 提供（懒加载 `@xterm/xterm`、主题同步、搜索与链接跳转）
  features/conversation/shared/browser/ - 工作台双引擎内置浏览器（桌面原生隔离 `WKWebView`/`WebView2` 窗格 + Web/旧宿主安全 `<iframe>` 预览），以及 Agent `browser` 工具 workbench 后端的桌面中继（AppLayout 常驻，每个 Room+Agent 一个保活标签）
  config/      - `runtime-endpoints.ts`、`runtime-options.ts` 与 `conversation-policy.ts` 分离端点解析、当前作用域快照和固定会话策略；`desktop-runtime/` 按宿主配置、鉴权、OAuth 和生命周期协议分层
  hooks/       - 待按领域切片迁移的 React Hooks；`agent/` 按动作、消息模型、会话、运行态和传输协议分层；中立 UI Hooks 已移至 `shared/lib/react/`，原生浏览器能力归 `shared/lib/browser/`
  lib/         - 无业务状态的基础函数与协议客户端；根目录保存错误、头像和未知值等跨领域纯投影，`format/` 按展示值类型分离格式化规则，`api/` 按 core/agent/account/capability/conversation/settings 分离传输与领域协议，`websocket/` 按策略、心跳、单连接客户端、共享通道和 React 生命周期分层
  shared/      - 无业务所有权的 UI、认证 Context、i18n 和跨页面原语；`ui/` 按 button/form/display/list/navigation 分离基础交互职责，`ui/liquid-glass/` 分离能力探测、动画资源、滤镜链和组件装配，`i18n/catalog/` 按领域分离双语文案并逐分片校验键集合，`ui/markdown/` 统一 Markdown 渲染，`ui/mention/` 统一目标选择、文本匹配和插入，`ui/overlay/` 统一锚点定位与浏览器生命周期，`ui/menu/` 保存具体菜单语义
  store/       - Zustand 状态管理（agent + session 独立 store，room-navigation 按 Room 持久化标签集合、顺序与活动会话，并保存跨 Room 的有序固定会话偏好；workbench 按 Room 持久化右侧多标签工作台的开关、展开态与打开标签集合，收起时保活标签）
  types/       - 跨领域协议类型；`capability/scheduled-task/` 分离任务定义与运行结果，`conversation/message/` 分离附件、内容、实体和事件，`conversation/interaction/` 保存权限和用户问答协议
```

## 核心约定

- 组件 `PascalCase`，hooks `useXxx`，工具函数 `camelCase`
- 模块只导出跨文件消费的契约；文件内部使用的函数、常量和类型保持私有，禁止为潜在复用扩大公开面
- 跨领域协议声明归 `types/`，匹配算法和展示规则归消费层；API 通过 `types/api.ts` 共享 `ApiResponse<T>`
- Store 使用 Zustand persist middleware，数据持久化到 localStorage
- Room 导航命令必须以当前 owner 的最新持久快照为基础，不能让旧页面保存标签时覆盖新固定；同账号页面通过存储失效信号同步，恢复规则与 owner 绑定由 `store/room-navigation.ts` 持有，身份校验由 App 注入。
- Agent WebSocket 信封校验与事件路由位于 `hooks/agent/transport/`，业务处理器不得回流到组件层
- Agent WebSocket 业务事件按 `transport/handlers/` 的消息、权限、重同步、Session 和作用域映射分域；权限事件在 `handlers/permission/` 分离未知载荷解码与状态副作用，当前 Session 守卫、字段回退和事件所有权不得重复实现
- Agent conversation 公共 Hook 只做领域装配；消息去重、ACK 失败和稳定事件分发分别归属 `message/`、`actions/` 与 `transport/`
- Conversation reliability 只由 `hooks/agent/reliability/` 的纯状态机和 React 适配层维护；transport retry、provider retry、request failure 与 round failure 不得退化成共享错误字符串。恢复只能消费 exact request/round/Agent-round 或 durable Session 对账证据；原始错误与关联 ID 不进入用户文案
- Agent Session 由 `hooks/agent/session/controller/` 分离身份迁移、后台/易失快照与加载上下文；总控制器不复制 React setter
- Agent 运行态由 `hooks/agent/runtime/` 按纯模型、易失快照和 React 状态分层；状态机实例不得暴露给编排层，`model/` 不得反向依赖存储或 Hook
- Agent 目录 Store 只保留静态目录与当前选择；运行态事件只在会话/工作区链路中消费，不回写 Agent 目录状态
- WebSocket 连接策略只由 `lib/websocket/socket-policy.ts` 定义；共享通道使用完整有效配置作为身份，业务消息不得进入离线队列；Room/DM 的 Session bind 由共享通道内部的逻辑租约统一引用计数并在重连后重放，单个组件 cleanup 不得直接解绑仍被其他消费者使用的 Session。已派发的用户消息、编辑重跑、队列输入与 Goal 都由 exact `client_request_id` 请求租约继续持有原物理连接与 Session binding，零 React subscriber、普通切页和新建 Session 都不得取消；raw ACK/error、明确 reset 或有界 hard timeout 才释放。通道恢复必须在 binding replay 后重拉当前 durable Session；Room 再叠加 room_seq replay 与 subscription snapshot，Web 不得自动重发业务命令或工具调用
- Workspace 会话标签的恢复、选择、创建、关闭、固定和最终替换事务由 `features/navigation/conversation-tabs/` 持有；`shared/ui/workspace/controls/conversation-tabs/` 只保留受控视图、宽度、测量和滚动，不能订阅 Store；`store/room-navigation.ts` 按 Room 持久化完整打开集合、顺序与活动项，并保存标签栏与主侧栏共用且可拖放排序的固定会话集合；首次进入只打开恢复目标，历史会话只在用户显式选择后加入；关闭标签不取消固定，删除会话必须同时清理固定项，活动标签必须属于打开集合，视图不得直接修正集合状态
- `shared/`、`lib/`、`store/` 与 `types/` 不得依赖 `features/`；`shared/` 也不得依赖 `lib/`、`config/` 与手写 `types/`，生产模块不得形成 import 环；应用壳层组合 Feature 时必须归入 `app/` 或专用导航 Feature
- `types/` 只声明跨层协议，不得导入 Config、Lib 或运行时投影；Agent 会话作用域键只由 `lib/conversation/agent-conversation-identity.ts` 计算
- API 客户端按 endpoint 所有权归入 `lib/api/{agent,account,capability,conversation,settings}/`，通用传输在 `core/` 按请求、响应、错误和鉴权事件拆分；消费者直接导入职责文件，不保留旧路径转发层
- 共享 UI 基础组件按 `button/`、`form/`、`display/`、`list/` 与 `navigation/` 分组；唯一所有者和关键行为测试清单见 `shared/ui/index.ts`，消费者直接导入职责文件，不恢复根级聚合出口
- 文本输入框（单行/多行输入、搜索框、地址栏、Composer、弹窗输入、源码编辑及其外壳）聚焦不加任何激活态：不变边框色、不加 ring/glow/outline、不换底色，光标就是焦点，外壳也不得用 `:focus-within` 或 `focus-within:` 类补画；键盘焦点环只给按钮、链接、选择器和勾选类控件，`aria-invalid` 错误边界不属于激活态。`scripts/frontend-text-field-focus-contract.test.mjs` 静态门禁
- Surface 搜索入口统一由 `UiSearchInput` 提供中性灰白底、hairline 边界及 hover 态；客户端字段匹配统一调用 `shared/ui/form/search-query.ts`。消费者只调整尺寸和布局，并显式选择字段、匹配方式与本地/远端/跨域范围，不得局部覆写背景、边框或阴影；能力侧栏只有固定入口，不提供搜索
- Light/Sunny 壳层以 `#f9f9f7` 为页面真相源，导航、目录、主画布依靠相邻中性灰阶分区；展开的主侧栏外缘只绘制一根从物理窗口顶端贯穿到底部的不透明 hairline，折叠时侧栏与分界完全退出画布，恢复动作进入原生窗口控制安全区，Surface Header 只让出恢复触点与内容之间的实际间距，不保留独立空栏，内部 Dock 不再叠加竖线或外投影。Nexus 品牌蓝只用于发送、保存、创建、连接等主行动，以及焦点、运行态和明确选中模式；普通导航与次级工具保持黑白灰；全局只有这一种强调色，`--accent` 也指向品牌蓝，需要你回复等待态同样用品牌蓝，红绿黄只表达危险、成功和警告
- App Typography 由 `app/styles/theme-tokens.css` 的字号阶梯、`app/styles/theme-recipes.css` 的 `.ui-type-*` 配方和 `shared/ui/typography/typography-styles.ts` 的 typed role 统一定义：系统 UI 字体栈保持原生，字号只有 12/13/14/16/20 五档（13px 用于侧栏/列表标题与辅助说明）、字重只有 400/600 两档，普通控件使用 14px，页面标题使用 16px，20px 只承担对象主标题、品牌或特定空态；业务组件选择 role、tone 和有限 weight，只自行负责语义标签与布局。根节点不得用界面 token 覆盖继承字号，对话、文件和其他阅读正文继续由所属 Surface 显式声明。业务组件不得用 15/17/22px 等近似任意值恢复旧界面尺度；字体收紧不得同步削减输入框、按钮或移动端触控热区。完整合同见 `docs/specs/web-surface-density-spec.md`
- Settings 的标题、说明、控件文字与分段选项必须分别复用语义 Typography 和 `UiSegmentedControl`；单行/多行/整行布尔表单分别复用 `UiInput / UiTextarea / UiCheckboxRow`，Settings Feature 不得直接渲染原生 `input / textarea / select`。`settings-panel-ui.tsx` 只组合设置域布局，不得定义第二套字号、字重、圆角或选中阴影。
- 主侧栏品牌栏只保留链接工作台的 NEXUS 字标与折叠控制；一级导航承载聊天、联系人和能力，能力下方仅在存在用户固定会话时显示分割线与可拖放排序的固定区，每项的 X 只取消固定、不关闭或删除会话；Nexus 主智能体以不可删除的默认 DM 固定在聊天目录顶部；底部统一承载设置、引导与按认证状态显示的退出，展开态将退出和常用入口分居两侧
- Liquid Glass 由专用 Hook 持有能力启用与 Web Animation 生命周期，Filter 视图只描述 SVG 资源链；组件 render 阶段不得写状态，消费者不得通过目录 barrel 导入
- 样式类名组合只由 `shared/ui/class-name.ts` 提供；时间、Token 和头像规则分别归 `lib/format/` 与 `shared/lib/avatar.ts`，不得恢复混合 `lib/utils.ts`
- Agent Options 默认值、权限/工具目录、默认 Connector、归一化和可编辑字段投影只由 `lib/agent-options.ts` 定义；Config、Settings、Contacts、Room 与编辑器不得跨 Feature 取规则
- 翻译文案按 `shared/i18n/catalog/{zh,en}/` 的同名领域分片维护；中文定义键集合，英文必须通过 `MessageSegment` 精确覆盖，不恢复巨型语言文件
- Room API 按纯模型、查询和命令拆分，目录失效事件归 `lib/conversation/`；API 不得读取 Store，Direct Room 跳转与缺失 Agent 恢复归 `features/navigation/direct-room/`
- `unknown` 错误到用户消息的基础投影只由 `lib/error-message.ts` 定义；Feature 保留领域默认文案和反馈结构，不复制同义包装函数
- 用户可见错误收敛为具体标题、一句影响/下一步说明和至多一个主动作；结构化 FailureCore 只提供机器事实，当前界面负责本地化文案，不展示服务端 detail 或内部 ID
- 外部 Session 通道别名与标签只由 `lib/conversation/external-session.ts` 定义，合成会话 ID 编码只由 `shared/navigation/external-session-conversation-id.ts` 定义；内部 Conversation 与外部 Session 的 canonical Room 路由只由 `shared/navigation/route-paths.ts` 投影，页面、固定入口和标签视图不得复制解释规则
- 权限与问答协议归 `types/conversation/interaction/`；权限和未完成工具调用的共享匹配归 `lib/conversation/`，系统事件展示规则归消息 Feature
- 会话消息协议按 `types/conversation/message/{attachment,content,entity,event}.ts` 分离；WebSocket 信封和通用事件结构直接使用生成协议，消费者不得通过根 `types` barrel 或 `data: any` 绕过领域解码。`delivery_mode` 明确区分可恢复的 `durable`、随 round 收口的 `ephemeral` 与只留在当前时间线的 `transient`；只有 durable 消息可进入后台缓存和未读
- SDK 工具输入与保留型配置对象只允许 `unknown` 值；具体工具 Feature 在消费入口校验字段，不得用断言或 `any` 把外部载荷伪装成完整领域对象
- 定时任务协议按 `types/capability/scheduled-task/{task,run}.ts` 分离任务定义与运行结果；只声明真实消费者需要的契约，不恢复未接入的状态、事件和日报镜像
- 引导浮层由 `features/onboarding/tour/overlay/` 分离目标/卡片观察器、定位策略、贴纸模型和步骤视图；Portal 入口不得重新实现这些规则
- Tour 定义、Context 契约、Context 实例和 Provider 分别归 `tour-contract.ts`、`tour-context.ts` 与 `tour-provider.tsx`；消费者不得从 Provider 提取类型形成循环依赖
- 应用 Tour 目录、引导中心与 Tour 运行时（`tour/`）归 `features/onboarding/`；页面只注册当前 Tour 与锚点，跨页面导航、自动启动和目录投影不得下沉到 `shared/`
- Room 群聊面板只在 `panel/` 组合会话、Goal 与输入区模型；普通和虚拟消息流必须共用 `feed/group-conversation-round.tsx`，不得复制轮次分支
- DM 与 Room 只通过 `shared/session/use-conversation-session.ts` 串联运行时、滚动、历史和时间线；具体面板只装配业务模型
- DM/Room 滚动视口、历史提示、可靠性状态和浮动控制统一由 `shared/conversation-panel-layout.tsx` 渲染，不复制表面布局 class；可靠性提示只进入 Composer 状态栈，不进入 Feed 几何、transcript、历史或未读；runtime 的 ephemeral `api_retry` 是执行过程事实，按消息块展示原始错误、次数和倒计时后随 round 收口
- Room 与子智能体统一消费 `conversation/shared/thread/` 的 Thread 轮次契约和消息面板；共享域不得反向依赖 Room 私有目录
- 子智能体列表与线程复用 `shared/subagent/use-scoped-resource.ts` 的作用域请求协议；线程按资源和纯投影拆分为只读执行记录，公共 Hook 只做装配；Room 由私有适配层复用成员选择器并按任务 `host_agent_id` 过滤，共享域不得反向依赖 Room
- Room 主 Feed 与 Thread 共用 `room/group/round/round-agent-model.ts` 的 Agent 聚合状态；状态优先级不得在视图中重复推导
- Room 创建与管理弹窗只通过 `members/use-create-room-form.ts` 管理不变量，并以 `RoomDialogSubmission` 对象提交；视图组件不得在渲染期修正表单状态
- Room 成员的 `participation_paused` 是 Room 级持久调度状态：管理弹窗只维护成员草稿，页面命令只提交真实差异；后端暂停时收口该成员当前 slot 并闸住 queue、Agent wake、Goal continuation 与 WorkGraph dispatch，恢复后继续原样保留的工作。状态通过 realtime event 刷新并在 Room 顶栏/成员面常驻可见，不得降格为一次性停止输出，也不得写成 transcript/system message、未读或模型上下文
- Home 侧栏与聊天通知只消费 `home-directory-resource.ts` 的共享目录快照；聊天完成订阅固定挂在 `AppLayout`，不得依赖宽屏侧栏是否渲染；bootstrap 请求由单飞状态机持有，在途失效只合并一次补刷、最后订阅者卸载才取消 I/O，首次失败与合法空目录必须分离，stale 失败继续展示最后成功数据；全局目录事件不得在消费者中重复实现；聊天执行态与待确认人工交互统一由 `home/room-activity-resource.ts` 按 `roomId` 短期投影，DM 与群组共用规则，聊天和联系人侧栏均不订阅 Agent runtime
- Home 侧栏只通过 `home/sidebar/` 组合聊天和联系人入口；Room/DM 基础投影与未读叠加必须独立缓存，视图不得直接调用 Room API 或拼通知键
- Group Room 完成事件须同时记录精确消息锚点与未读计数；Room 导航不得预先清除它们，只有对应 Feed 证明消息已进入视口后才逐条消费。DM 仍在进入会话时清理自身未读，未读计数和最后更新时间不能推断第一条未读 Agent 回复
- Home ASCII Hero 的 Canvas 资源只归 `home/hero/home-ascii-scene.ts`；异步字体与尺寸重建必须绑定代次，过期任务不得启动动画循环
- 主智能体 DM 是 owner 唯一的主窗口对话：`/app` 首页保留 ASCII Hero，下方 `home/launchpad/` 启动台的输入框以 initial 草稿进入主智能体对话，也可从侧栏固定的 Nexus 进入；DM Header 不显示会话标签与历史，消息不提供分支，窄窗不显示会话切换、历史与新建；侧栏固定项直接进入该对话而不恢复其他历史标签。后端同样拒绝为主智能体 DM 新建或分支对话。主窗口的全部输入（Composer、空态建议、初始草稿）都经 `input_queue` enqueue 追加到服务端 inbox，由服务端决定立即开跑或在安全点注入；待发送列表以 inbox 模式只提供撤回，不显示排序与引导；main 目标定时任务与主智能体自设的跟进（follow_up）由宿主写入同一 inbox，时间线分别以「定时任务 · 名称」「跟进 · 备注」触发分隔条呈现，不进入待发送列表；空闲独占的宿主 run 不显示过程，结束时只留一条回复，或把 `host_run_outcome` 结局并进分隔条；主动跟进（Echo）只在主窗口生效。主窗口与它的后台任务以 `ConversationPresentationContext` 的个人助理呈现渲染：宿主管道工具行（交付文件、线程与跟进命令）隐藏并由回复尾部的交付文件卡与流内任务卡承接，消息页脚只留「详情」图标，Composer 不放权限、模型与上下文环；顶栏「后台任务」入口与侧栏 Nexus 行按任务快照亮等待 / 工作圆点，工作台「任务」标签记住打开的任务；普通 Agent DM、Room 与项目对话保持开发态
- Agent Options 以 `agents/options/editor/agent-options-draft.ts` 的单一草稿为编辑真相；名称校验与保存完成必须同时匹配 Agent 作用域和草稿版本
- Agent Options 的可编辑字段和创建/更新参数只由 `agents/options/` 投影；Contacts 与 Room 不得复制 Options 字段表或 Agent 更新载荷
- Agent Options 业务弹窗归 `agents/options/dialog/`；`shared/ui/dialog/` 只提供无业务编辑器依赖的弹窗原语
- Agent 技能页由 `agents/options/components/skills/` 分离可取消列表资源、互斥安装命令、搜索投影和视图；异步结果必须匹配当前 Agent，状态机不得留在卡片组件
- AskUserQuestion 以按问题索引的原子回答草稿为唯一交互状态；工具作用域、结果恢复和提交互斥由 question controller 管理，item/view 不解析轮次协议；Composer 输入壳上方的确认卡是唯一外层 task surface，选项只使用行级选择态，不恢复嵌套卡片
- AskUserQuestion 的未知工具输入只由 question model 校验并归一化；camelCase 兼容停留在解析入口，内部契约只保留 `multi_select`
- 消息文本协议、时间格式和消息项投影分别归属 `message-content-model.ts`、`message-time.ts` 与 `item/message-item-projection.ts`；DOM 测量和活动状态不得进入通用 helper
- 消息项控制器返回按 User/Assistant 及视觉职责分组的具体状态；视图在消费侧定义窄契约，禁止恢复跨视图的扁平 `MessageItemState`
- 记忆列表请求必须绑定 Agent，文档加载与保存必须绑定 `agentId:path`；SDK 实时内容优先于旧 HTTP 响应，保存完成不得覆盖更新的草稿
- Memory 目录规则只由 `memory/catalog/` 的纯模型与单一描述表定义；正文资源和保存互斥分别归 `memory/document/` 的独立 Hook
- Workspace 文件快照与写命令按 Agent 作用域隔离；同 Agent 的后发刷新使先发请求失效，外部打开 Agent 信号只消费一次
- Room 页面数据资源必须绑定当前 `roomId`；模型只做投影，命令只返回当前作用域结果，会话快照只通过专用协议写回
- Room 页面私有控制器归 `pages/room/controller/`，浏览器协调归 `pages/room/orchestration/`；领域 Feature 不读取路由，页面不解释服务端资源协议
- Room 成员管理由页面命令层绑定作用域并按“添加成员 → 更新设置 → 暂停/恢复变化 → 移除成员”的依赖顺序执行；Header 只提交完整表单对象，Surface 不传播成员增删、参与状态和设置更新的散装回调
- Contacts 页面使用互斥编辑状态，Agent 目录与 Agent 视角通讯客户端的联系人、Session、消息和命令归 `pages/contacts/controller/`，URL 选择与 Room 跳转归 `pages/contacts/orchestration/`
- 宽侧栏由 `features/navigation/sidebar/` 管理；展开与收起共用单一常驻壳层，展开态承载固定 64px 一级导航 Dock、目录和系统操作，收起态将整层压到 0 宽并仅在共享 Header 安全区保留恢复按钮；路由/Store 同步只留在控制器
- 能力侧栏归 `features/capability/sidebar/`；导航项由定义表投影，只显示裸图标和名称、不显示数量或图标方块，业务行不得伪装成共享 UI
- 能力、设置与联系人等管理页面共用 `shared/ui/layout/workspace-content-layout.ts` 定义的内容面；设置正文由 `SETTINGS_CONTENT_BODY_CLASS_NAME` 统一居中并限制为 1200px，页头及其他管理页面铺满可用宽度，并由单一 `--workspace-content-gutter` 在 20–32px 间随屏幕平滑调整；正文、共享 Surface Header、Agent 内联详情和横向滚动区必须保持同一左右基线。页面用 `workspace-content-header.tsx` 统一标题与动作，会影响识别、比较或决策的用途说明必须保留；能力目录由 `features/capability/shared/capability-page-layout.tsx` 组合用途说明、筛选、分区节奏、三列间距、可见条目边框与无品牌资源时的方形身份图标，工作循环条目按稳定 `slug` 复用公共数学曲线头像。普通目录在桌面统一使用三列，窄窗逐级收拢；定时任务正式看板保持四列，宽度不足时横向滚动而不折成两列。能力标题使用名词或明确任务短语，单一目录不重复同名分区或结果计数，分类计数、装饰空态和默认事实不占用首屏；目录行保留真实用途摘要、状态和当前选择所需元数据，说明可最多两行。完整指令、协议实现、内部 Session/绑定键与诊断字段进入详情或折叠区；外部账号或配对标识若用于区分被管理对象则直接展示。详情页继续使用适合长文阅读的窄版心。当前规范见 `docs/specs/capability-page-design-spec.md`
- 所有主页面遵循 `docs/specs/web-surface-density-spec.md`：首层只回答页面身份、当前对象、状态和可执行动作；能力与管理目录没有真实摘要时不显示占位句，联系人侧栏保留“暂无描述”的稳定双行结构；候选配置不同时展开全部说明，Token、成本、模型、原始 ID 与诊断事实进入按需详情，但普通 Agent 身份页的 AGENTS.md 保持完整可审阅；移动端不得在应用栏和正文重复同一页面身份。
- 技能市场由 `features/capability/skills/controller/` 按目录、外部搜索、来源和操作拆分状态；Nexus 内置 Skill 的双语说明统一由 `lib/skill-description.ts` 做只读展示投影，并由目录、详情、Agent、Room 与 Composer 复用；能力页已安装、更新与社区结果共用 `features/capability/skills/shared/skill-directory-card.tsx`，但已安装目录卡只保留名称、说明和真实动作，来源、作用域、标签与启用位置进入详情；所有 Skill 资源头像只通过 `shared/ui/display/seeded-avatar.tsx` 按稳定名称生成跨目录、详情和预览一致、圆心固定的静态数学曲线身份；子视图只消费窄 Props，不得依赖完整控制器
- 频道连接与 IM 配对分别持有命令互斥入口；`channels/connection/login/` 独占扫码会话和串行轮询但复用连接命令锁，`channels/connection/view/` 按字段区、Footer 和展示投影拆分并由消费者定义窄接口；写操作后必须刷新当前服务端快照，视图不得复制协议字段别名
- 定时任务弹窗的表单和调度各自维护单一草稿对象，基础字段的目标/会话文案由纯模型投影，会话选择器复用外部 Session 真相源显示 `IM · 通道` 标识且不暴露 session key，只列当前 active pairing 与内部可用会话；已解绑、已删除或无法证明授权的外部会话不进入候选项，待重绑任务清空失效选择并显示状态提示。新建任务只展示独立运行/复用已有会话和保留/发送结果，main、dedicated、execution 等底层兼容模式仅在编辑使用这些模式的旧任务时出现；新建默认省略 permission_mode 以让后端原子复制当前 Session/Agent 权限，编辑只展示任务已持久化的具体 SDK mode；资源层按执行模式加载依赖并拒绝过期响应。Room 执行与投递都先绑定共享 Session，再分别选择其中的执行/回复 Agent，空选择由提交层解析为房主。Automation 投递消息只按结构化 metadata 渲染轻量来源徽标，不解析或改写正文
- 定时任务接收候选由 `task-dialog-resource-model.ts` 按 canonical 身份硬隔离：Agent/DM 只接受结构化 `chat_type=dm`，Room 只接受 `room_type=room` 并把 `chat_type=group` 成员投影成共享 Room Session；`room_id` 只是 Room-backed 存储事实，不能把真实 DM 错分为 Room。
- 定时任务时间选择器共用 `capability/scheduled/pickers/time-picker-column.tsx`，锚点浮层复用 `shared/ui/overlay/`，不得在 Daily/SingleRun 中复制选项按钮
- 定时任务目录只通过 `capability/scheduled/controller/` 读写任务；不得恢复混合 Heartbeat 的 Automation 控制器，命令结果必须先于后台刷新落地
- 定时任务运行历史由 `capability/scheduled/history/` 分离 Job 作用域资源、动作事务和纯视图；弹窗壳层不得直接请求 API 或维护单项命令状态
- Goal 面板只通过 `shared/goal/use-goal-controller.ts` 读写既有状态；资源快照必须绑定会话键，刷新拒绝过期响应，所有写命令共享互斥入口。Composer 创建使用独立 `set_goal`，并与文本 `/goal` 共用后端 host command、完成态控制记录与 ACK，不得复用普通 chat/runtime；状态条只显示实际 token 用量，预算只保留为编辑配置和运行限制，不投影为第二套用户用量。Goal 完成收据由宿主按 goal_id + round_id 附着到最终 assistant 并进入历史，但界面永不显示这两个 ID；只显示已知耗时和已 finalized 的 actual token，未知项直接省略，不显示结算中、不可用或伪造的 0
- 桌面运行时只通过 `config/desktop-runtime/index.ts` 暴露稳定门面，消费者不得读取宿主原始全局对象或复制 URL 协议判断
- 窗口手势面统一使用 `data-desktop-window-drag-region`。macOS 宿主以 4px 阈值仲裁短按与拖窗，让可见 Header、`/app` 主内容区顶部透明拖动面与原生 traffic lights 共面；Windows 使用 WebView2 原生 `app-region`，Header 空白区进入系统命中测试，标签、按钮、链接、编辑控件与显式排除项保持 `no-drag`。Windows 独立原生标题/菜单栏位于 WebView 上方，Web 不得为其预留右侧 caption 空域；除 macOS `/app` 的透明手势面外，页面不得重新添加顶部安全行或全宽点击遮罩。
- 根启动入口只编排运行时配置与渲染阶段；普通入口先加载受保护的运行时配置，OAuth 公开回调入口必须显式跳过该预取并直接渲染 token 交换页；失败视图、chunk/auth 恢复、一次性重载和空白 watchdog 各自拥有独立边界
- API/WebSocket 地址、用户作用域运行时快照和固定会话策略分别归 `config/runtime-endpoints.ts`、`config/runtime-options.ts` 与 `config/conversation-policy.ts`；配置层不得请求网络或依赖 Feature
- 认证 Provider 归 `app/auth/`，登录/登出后的运行时配置刷新只通过 `app/runtime-options-resource.ts`；`shared/auth/` 只暴露 Context 契约和消费 Hook
- Workspace Catalog 共享 UI 按卡片框架、内容结构、动作和图标容器分离；消费者直接导入职责模块，不恢复混合聚合出口
- Workspace Surface Header 固定为真实使用的单行布局，标题、导航和尾部动作按职责组合；工具栏动作从 Header 独立导入，不恢复无消费者的密度模式
- 技能详情按 route/controller/model/view 分离，详情资源用请求代次拒绝旧响应；更新和删除只复用市场命令的明确结果，不在视图重复调用 API
- 连接器目录卡片的尾部动作只由 `capability/connectors/catalog/connector-card-model.ts` 投影；已连接项必须提供可访问的断开入口并复用控制器断开事务，详情页保留同一动作；飞书云文档的连接入口统一先选择官方扫码或手工兜底，官方扫码可在飞书选择已有应用或创建新应用，桌面端通过原生宿主、Web 端通过收到 App ID 后的延迟弹窗尝试拉起当前用户授权链接，Web 被浏览器拦截时必须显示明确的主按钮，手工 App ID / Secret 不得成为断开后静默复用的固定状态
- Room 当前 Session 的 Agent execution 展示锚点只由 `hooks/agent/runtime/model/room-agent-execution-state.ts` 维护：首次批量恢复采用服务端 `display_order` 或 message/slot timestamp + index 建立 canonical 顺序，后续 permission、增量 slot、stream、status、message fallback 证据统一换算到同一时间尺度，只能追加并接管既有节点；只有 Room 订阅恢复的权威 `pending_snapshot` 可以收口其中缺失的非终态 execution，以中性 `done` 保留 shell/顺序并允许迟到 exact cancelled/error 单调修正，普通空 ACK 不得清理其他 slot。acknowledged tombstone 保持原 shell 但不再携带交互。精确停止由 runtime 易失层按 `agent_round_id` 维护 stopping，并由 terminal event / `interrupt_ack` 幂等收口；Timeline、Room Feed 与 Thread 只消费该投影，不得按完成顺序重排
- MessageItem 的 Assistant 内容模式只由 `features/conversation/shared/message/item/message-item-projection.ts` 的穷尽策略选择 direct/final 正文 surface；DM 与 Room 的人工介入统一由 Composer 输入壳上方的确认卡承载，输入壳常驻不隐藏，消息、Thread 与 ToolBlock 不接收权限响应命令，只保留不可操作的等待证据。DM live/archive 的最终正文必须保持同一 React 子树；`view/content/content-renderer-model.ts` 让 live 空文本先挂载 Markdown 身份以承接首批流式正文，历史空文本不得占位
- Composer 由 `features/conversation/shared/composer/controller/` 分离草稿、分阶段消息投递、Goal、Session Connector 与 DM Echo 显式开关、有序键盘守卫，以及输入/运行时/模式/动作视图投影；Echo override 只能由 DM scope 显式开放，Room 即使只有一个成员也不得按 targets 数量猜测。未发送的正文、图片/文件附件、Message/Goal 模式、Room Goal 负责人和 Mention 目标组成单一草稿胶囊，按包含 Session ID 的 Room/DM 内存作用域隔离，切换 Session 恢复各自待发送状态且不同聊天互相隔离；本地协议派发后立即认领并清空原修订草稿，Goal、普通消息、编辑重跑与队列输入都由 durable transport owner 在 Session 切换和新建后继续等待，页面级请求才取消；ACK/拒绝按本地拥有的 `client_request_id` 收口且只在原 Session 投影，发送前失败或后端明确拒绝只在没有新输入时恢复，受理未知绝不回填以免重复发送；Goal 的受理未知另在原 scope 显示确认中，并以提交前 Goal ID/version fence 或原 Session exact `client_message_id` durable 控制记录对账，期间禁止重复提交；textarea 高度只由浏览器真实排版在正文、原生 input/IME 与宽度变化时重测；输入历史仍按不含 Session ID 的逻辑聊天作用域共享；`components/footer/` 拥有展示和局部交互；待处理输入由 `shared/session/pending-input-rows.ts` 投影进时间线，面板只装配子域
- Composer 上方 WorkGraph 的展开宽度由活动 Dock 的本地空间约束，DAG 按自身实测宽度压缩层间距，只有低于最小可读间距时才横向滚动；禁止再用全窗口宽度推断被侧栏和辅助面板挤压后的聊天栏尺寸
- 会话底部工作区由 `conversation/shared/conversation-panel-layout.tsx` 统一组合为一个以 Composer 为底座的向上工作栈：Goal/告警紧贴 Composer 形成第一层，权威 Execution 存在时由 WorkGraph 胶囊占据工作栈顶边并替代 legacy Task，Task 仅在 `executor_agent_id + agent_round_id` 精确命中 WorkAttempt 时展开于对应节点内部；否则当前会话 Task 继续以“当前步骤/总步数 · 当前摘要”显示，缺失关联键不得猜挂。普通聊天和裸 `@` 不得因参与人数被推断成 Plan。回到底部在同一行相邻显示且进程缺席时单独居中。透明 Dock 与中间包装不接收指针，只有真实按钮拥有局部热区；禁止再用透明 runway 拉开 Goal 与 Composer。只有 Goal 或进程真实可见时才在消息尾部保留避让，隐藏时不制造空白；回到底部控件悬浮在正文之上、自身不占位；控件显隐和展开不得改变阅读 viewport 高度。进程数据沿 Room/DM 面板模型进入共享视图，不在 Room Surface 顶部另设状态条。Composer Footer 只分左侧动作与右侧提交两栏，不显示内核品牌标注，按输入壳容器宽度收敛动作；窄壳 Goal 模式必须重排为两行并保留负责人、取消和提交动作，不以全窗口断点推导壳内密度
- Composer 附件只由 `shared/composer/attachments/` 的有序规则表分类并生成文件选择过滤；剪贴板先投影为明确动作，整批校验必须先于上传，DM/Room 必须提供窄上传目标
- 停止动作按执行所有权归属：DM 可由 Composer 提供当前会话 `onStop`；Room Agent execution 常驻控制条通过自身 `agent_round_id` 定向中断，Composer 的“全部停止”只聚合点击瞬间仍 active 且尚未 stopping 的精确目标并逐个发送同一命令，禁止退化为无目标 session interrupt
- General 设置由 `features/settings/general/` 统一编排；独立模型设置由 `features/settings/default-models/` 拥有，默认模型值直接派生自用户偏好和可用 Provider 目录，不维护镜像选择状态
- Browser 设置归 `features/settings/browser/`；安装引导只打开宿主打包的固定扩展目录，连接状态来自 Browser 服务，完整 CDP 权限默认关闭并持久化到用户偏好
- 设置目录由 `features/settings/settings-navigation-model.ts` 定义，主应用侧栏与独立设置窗口必须复用 `settings-sidebar-navigation.tsx`；当前分区只由 URL 查询参数派生，不维护第二份选中状态；运营分区只对非桌面端 owner/admin 暴露，旧 `/operations` 入口必须收敛到设置目录
- 运营能力归 `features/settings/operations/`，可以组合设置域内的 Provider 与共享视图；不得恢复与 `settings` 双向依赖的顶层 `features/operations/`
- Personal 设置只通过 `features/settings/personal/use-personal-settings-controller.ts` 读写资料；密码规则由纯模型的有序规则表定义，区块视图不得直接调用 Auth API
- Provider 由 `features/settings/provider-settings/workspace/` 管理原子状态与请求代次，`actions/config/` 和 `actions/model/` 分离配置及模型事务，目录、格式和能力标志只由纯展示模型投影
- CC Switch 本地 Provider 导入归 `features/provider-imports/cc-switch/`；初始化向导与 Provider 设置只组合桌面入口、默认模型策略和同步完成回调，不复制预览、选择或同步状态机。导入弹窗使用内容高度的 plain 选择器，路径栏和空态不叠加装饰图标或向导式说明
- Agent 身份页由 `features/agents/options/components/identity/` 的单一布局结构组合；资料、标签和模型选择各自拥有窄接口，待添加标签草稿必须绑定编辑作用域
- 通用 Markdown 只归 `shared/ui/markdown/`；Conversation 的 `message/markdown-renderer.tsx` 只解释消息文件产物协议，不得成为其他 Feature 的渲染入口
- 通用 Mention 只归 `shared/ui/mention/`；目标分类和标记由消费者投影，共享视图不得解释 Agent 或 Room
- 锚定浮层共用 `shared/ui/overlay/` 的命名布局 preset、定位、Portal 和关闭生命周期；Feature 只提交 preset、方向、对齐和内容高度估算，不直接传 gap、viewport inset 或 min/max 窗口尺寸；Select/MultiSelect 在 `shared/ui/menu/` 复用内部开关、触发键盘协议和 listbox 框架，ActionMenu 保持外部受控，消费者直接导入具体组件
- 全局反馈只通过 `shared/ui/feedback/feedback-banner-viewport.tsx` 展示当前单条状态；内容流提示复用 `UiInlineNotice` 的 `full / compact` 共享宽度档位；tone 视觉与时长归纯定义表，业务消费者不得恢复单元素 Stack 数组或私有提示宽度
- 产品内不再提供独立 Launcher 页面；`/app` 是所有默认入口，旧 `nexus://launcher` 深链只唤起工作台
- Message item 的结构化内容关联只由 `view/content/content-renderer-model.ts` 建立；Assistant/User 视图不得再次扫描整轮内容或手写不完整的 Props 比较器。Artifact 与 Markdown 异步图片必须在请求前后复用同一有界媒体框，加载、成功和失败状态不得用 intrinsic image size 改写消息几何
- Office 预览下载与载荷上限只由 `conversation/shared/editor/office-preview-resource.ts` 管理；文档预览的加载生命周期、DOM 归一化与视图分别归属 `document/` 下的 Hook、DOM 模型和视图模块
- DM/Room 虚拟消息流共用 `features/conversation/shared/feed/` 的容器测量与轮次导航协议；高度估算必须响应容器宽度变化
- DM/Room canonical 根轮次只从 `features/conversation/shared/timeline/timeline-model.ts` 派生；隐藏消息、私域 Room execution 的 slot/permission/execution 证据及其 live round 在这个入口一次性过滤，Feed、Thread 与 navigator 不得再次解释可见性；Room Feed 再由 `room/group/chat/feed/group-agent-timeline-model.ts` 把各 `agent_round` 投影为保留根因果关系的稳定时间线节点，并在节点生成前移除明确无公开回复的 entry，Thread 仍使用 canonical root；浏览器驻留一段连续 round 窗口加实时尾部，Feed 不渲染未驻留 round 的占位节点；`timeline/window-loader/` 分离窗口边界决策和调度，按视口到窗口两端的距离扩展并从相反端淘汰，窗口加载必须用会话代次隔离在途请求，被淘汰的 round 靠近边界时重新开放
- Room 未读 Agent 队列只使用完成事件的精确消息身份、`room_seq` 和稳定 `room-agent-round` 节点；Agent 节点可能插入旧 root，标记必须以不改变测量高度的 overlay 随真实节点渲染，Composer 上方入口按目标相对视口显示向上或向下，static/virtual Feed 共用同一状态且不得改变 DM 的回到底部控件
- 对话滚动只通过 `features/conversation/shared/timeline/scroll/` 协调；FOLLOW、READING、Virtualizer、历史前插、轮次导航和局部展开任一几何提交都必须以具名写入者经 `scroll/scroll-controller.ts` 提交并服从单一 `scrollTop` owner，面板不得复制底部阈值、RAF 动画、历史前插锚点或轮次 DOM 标记；Feed 使用真实内容高度，禁止保留历史最大高度制造空白；Composer 的交互高度保护只允许原子释放，禁止连续高度动画形成 ResizeObserver 反馈
- 对话历史与轮次导航请求直接返回完整结果：会话第一次被读取时后端在请求内同步回填，前端不轮询、不解释 `indexing`，并以 `message-page-model.ts` 的 `CONVERSATION_HISTORY_REQUEST_TIMEOUT_MS` 覆盖默认 30s 超时；所有首屏/向前/around 请求必须持有可在切换会话或重置分页时 abort 的请求信号
- 浏览器消息集合按完整 root round 同时受 round 数与估算驻留字节预算约束；淘汰不得拆开 round，只从加载方向的相反端淘汰并保持窗口连续（至多一个通往最新内容的 gap），around 窗口保留目标锚点，实时/乐观消息优先于可重取的历史。超过阈值的历史 Tool result 与内联图片只在消息页保留当前 generation 引用和有界预览，展开 Tool 或挂载图片时才通过带认证、可取消的 detail 请求读取完整内容
- DM/Room Todo 只从 `features/conversation/shared/todos/` 的单遍轮次投影派生，并由拥有消息的面板直接消费，不得经 effect 回传页面状态再逐层下发；只有跨兄弟面板消费的 TaskRun 才按 Session 键上提到 Surface；计划、运行时任务和状态别名不得在面板中重复推导
- 会话导航由 `shared/session-navigator/` 分离时间线数据投影、刻度视觉模型、纯 DOM 定位和活动轮同步，`session-navigator/jump/` 分离 exact 索引目标、串行加载与落点确认；缺失窗口加载必须绑定会话键和请求代次，落点前导航独占滚动且不得提前切换活动态，DOM 确认可见后立即交还 Virtualizer/READING，失效目标不得产生副作用
- 消息项由 `features/conversation/shared/message/item/controller/` 统一完成顺序、权限、过程链和最终回复投影，`controller/display/` 分离纯显示状态、结果元数据结算资格与展开生命周期；Assistant 视图按模型、内容、头部、过程和权限适配分工，受信 `metadata.source=echo` 只在头部显示轻量 Echo 标识，不进入正文。不得根据 streaming 自行隐藏或恢复模型与统计，DM live 的连续普通工具由 `item/process/dm-tool-run-segments.ts` 以首个 `tool_use.id` 稳定成段，未解析或新增长段保持展开，已解析段在叙事/final 恢复边界后折叠，Room 与人工交互工具不进入该压缩路径；User 视图按展示模型、头部、正文和编辑器分工，未匹配权限只进入 Composer 队列，不得在消息正文恢复独立操作面
- `MessageItem` 直接从 `message/item/message-item.tsx` 导入；消息目录不提供只做转发的聚合出口
- 消息内容块按 `blocks/{question,code,artifact,tool}/` 分域；Question 的卡片展示与草稿/提交控制分别归 `question/{card,controller}/`，跨消息项的工具名称与输入摘要归消息域 `tool-activity.ts`，Tool 的执行阶段与权限详情只由 `tool/tool-block-model.ts` 派生，头部交互由 `tool/header/` 的纯投影解释
- Artifact 文件和图片分别归 `blocks/artifact/{file,image}/`，路径解析与浏览器下载/桌面 reveal 只由 Artifact 根域实现，消息渲染器不得直接调用文件动作 API
- Room 桌面布局由 `features/conversation/room/surface/layout/` 分离 Header、辅助面板、Thread 和布局控制；移动端与桌面端共用 Surface 纯派生
- Room Group Header 按成员头像、指南菜单和主装配分离；异步弹窗状态必须绑定 Room 身份，不能跨路由复用布尔状态
- DM/Group Header 共用 `surface/header/` 的 Tab 定义与指南菜单；移动端只在 `surface/mobile/` 组合头部、会话 Sheet 和 Overlay，聊天主体必须复用 `room-chat-surface.tsx`
- 聊天渲染错误边界归 Room Surface，并以会话身份作为 reset key；错误状态和硬编码回退文案不得跨会话、跨布局复制
- Room 会话历史由 `features/conversation/room/surface/history/` 统一排序、外部 Session 能力、删除资格和标题编辑状态；长标题与 IM 账号身份保持单行完整内容，由列表正文底部横向滚动承载，基础协议层不保存展示专属规则
- 子智能体列表与线程资源必须绑定来源/任务作用域并拒绝旧请求写回；Room 调用者切换必须同步清理不属于新 Agent 的详情选择；任务详情只读展示 transcript，不提供发送或停止动作
- 环境变量统一使用 `VITE_*` 前缀，通过 `import.meta.env` 读取

## 配置文件

- `env.example` - 环境变量模板（开发/生产/域名）
- `vite.config.ts` - Vite 构建与别名配置
- `postcss.config.mjs` - PostCSS + Tailwind 4
- `tsconfig.json` - TypeScript 配置
- `Dockerfile` - 生产容器构建

聊天排版由 `shared/theme/chat-typography.ts` 统一清洗、持久化并跨窗口同步；ThemeProvider 应用 CSS 变量，DM/Room 虚拟 Feed 在排版变化后清除旧测量。代码和公式保留专用字体。
