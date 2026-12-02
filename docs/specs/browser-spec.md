# Browser 能力规范

Nexus Browser 的跨进程合同。Browser 是该能力在设置、MCP、后端与 Chromium 扩展中的唯一名称。

## 后端与 target

`browser` 工具有两个后端，由 `target` 参数显式选择：

| target | 驱动对象 | 适用 |
| --- | --- | --- |
| `workbench` | 桌面 App 工作台里的内置浏览器（macOS `WKWebView` / Windows `WebView2`，隔离存储，用户在同一面板可见） | 默认：查资料、看本地开发页、给用户演示 |
| `extension` | 用户自己的 Chrome（Browser 扩展，带登录态与完整 CDP） | 需要用户登录态、下载/上传、网络调试或 `cdp` |

- 默认 target 按部署固定：桌面宿主允许时为 `workbench`，否则为 `extension`；只有一个后端时省略 `target` 参数。
- 工具描述在每轮构建时写明函数清单、两个后端的当前连接状态与默认值，以及各后端专属函数。
- **所选后端不可用或动作不受支持时直接报错，从不静默改用另一个后端**：两个后端的登录态、可见性与隐私边界不同，切换必须由模型先告诉用户并询问。

## 架构边界

```text
runtime MCP browser
  -> internal/mcp/browser                 （target 路由、schema、结果渲染）
     -> internal/service/browsercode      （代码模式：持久 JS 运行时、页面运行时、动作语义）
     -> internal/service/browser          （extension）
        -> internal/handler/browser
        -> desktop/browser-extension
     -> internal/service/workbenchbrowser （workbench）
        -> internal/handler/workbenchbrowser  /ws/workbench-browser
        -> web relay（features/conversation/shared/browser/workbench-browser-relay.ts）
        -> desktop 原生窗格（BrowserPaneManager，macOS/Windows）
```

- `internal/mcp/browser` 只暴露一个 `browser` 工具，按 `target` 路由，把代码交给 `browsercode`，并把文本与截图转成 MCP content。
- `internal/service/browsercode` 是模型可见动作语义的唯一真相源；两个后端只实现 `Host` 原语（见「代码模式」）。
- `internal/service/browser` 是扩展 action、输入校验、扩展连接和 Session 标签页归属的业务真相源。
- `internal/handler/browser` 只处理状态查询、扩展身份校验和 WebSocket 消息。
- `desktop/browser-extension` 是 Chromium Manifest V3 扩展，负责调用 Chrome API 与 Chrome DevTools Protocol。
- `web/src/features/settings/browser` 只负责安装引导、连接状态与完整 CDP 开关，不承载浏览器数据或动作。

## 安装与状态

- 桌面构建把扩展放在应用资源目录；设置页不下载或复制第二份扩展。
- 安装入口优先打开已安装的 Google Chrome，其次 Microsoft Edge 的扩展程序页面，并在 Finder 或 Explorer 中定位同一扩展目录。
- 状态接口区分未连接、已连接和协议不兼容；不兼容握手保留扩展版本与协议版本，成功连接后立即清除。
- 扩展弹窗显示当前活动页与控制状态。弹窗按钮和网页右键菜单通过 `nexus://launcher?initial=...` 交给桌面宿主，宿主目前只唤起 `/app` 工作台，暂不携带页面草稿。
- `status.connected` 只表示连接对象存在，不能当作执行健康证明。
  - `execution_state` 独立返回 `unverified`/`ready`/`busy`/`recovery_required`/`unresponsive`。
  - `last_seen_at` 来自已验证连接的进度或 pong；超过 45 秒无新观测标记 `unresponsive`。

## 连接协议

- WebSocket 路由固定为 `/nexus/v1/internal/browser/ws`，子协议为 `nexus.browser.v1`。
- 消息类型：`browser.ready`、`browser.accepted`、`browser.command`、`browser.cancel`、`browser.progress`、`browser.result`、`browser.event`、`browser.ping`、`browser.pong`。
- Handler 只接受 manifest 固定 ID 对应的 `chrome-extension://` Origin。
- `browser.ready` 携带浏览器名称、稳定浏览器实例 ID、当前扩展进程代次，以及用户在扩展弹窗里设置的可选配置名称 `browser_label`（最多 40 字）；代次变化时宿主只废弃该实例的会话与标签页引用。

### 多 Chrome 配置

- 每个 Chrome 配置（profile）里的扩展各自持有稳定实例 ID，宿主按实例并存连接；新连接只替换同一实例的旧连接，并只结束该实例上的等待请求。不同配置互不挤占，不再出现互相替换后反复重连。
- 扩展在 `windows.onFocusChanged` 与连接建立时发送 `browser.event focus`，宿主据此记录每个配置最近一次获得焦点的时间。
- 命令路由：Session 已有标签页时固定发往标签页所在配置；否则用 Session 绑定的配置（`chrome('use_profile', 名称)` 显式选择，或第一次拿到标签时所在的配置）；再否则用用户最近在用（最近获得焦点，并列取最近连接）的配置。绑定独立于标签状态，标签关光或扩展重启（代次变化）后仍保留，避免会话漂到另一个登录态；绑定配置断开时直接报错，不静默改发到其他配置。
- `chrome('profiles')` 列出已连接配置（`id`、显示名、`default`、`current`）；`use_profile` 先按 id、显示名精确匹配，再按原始名称或至少 4 位 id 前缀匹配（多个命中时报错并列出带后缀的显示名），Session 仍持有其他已连接配置的标签页时拒绝切换并提示先 `close_session`。
- 显示名优先使用 `browser_label`，否则用浏览器名称；重名时追加 id 前 4 位。`status` 顶层字段取默认配置，`profiles` 列出全部连接。
- 当前协议版本为 `7`（配套扩展 `0.9.0`：`evaluate` 增加 `world: page|isolated`），命令生命周期保护自 `0.8.5` 起提供。旧协议必须更新扩展，不能静默降级。
- 扩展 0.8.6 起，原生鼠标、滚轮、键盘输入以及原始 `Input.*` CDP 动作先执行 `Page.bringToFront` 激活目标标签，再计算位置、显示光标并派发输入；激活失败直接结束，不发送原生输入，也不能向后台页发滚轮后依赖超时重试。

### 预算与队列

- `browser.command` 的 `budget_ms` 是剩余毫秒预算；扩展以本地单调时钟累计排队和执行耗时。两端不比较墙上时钟，网络传输延迟由宿主取消补足。
- 默认整条调用最多 90 秒；显式 `timeout_ms` 同时收紧宿主和扩展总预算；round 收尾最多 15 秒。
- 扩展使用容量 64 的显式顺序队列；`list_tabs` 与健康消息绕过动作队列。
- 原生 Chrome 调用一般最多 15 秒；脚本执行、截图与 PDF 调用受剩余总预算约束。
- 光标发送与补注入共用 1.5 秒预算，隐藏也最多 1.5 秒；视觉反馈失败时降级，迟到注入不再继续发光标消息。

### 取消与隔离

- 宿主超时、取消或发送失败后，向原连接独立发送最多 1 秒的 `browser.cancel`；写锁等待也受调用 context 与写超时约束。取消不能撤销已交给 Chrome 的原生操作。
- 扩展在出队、方法进入、Chrome 调用及返回后检查命令生命周期；取消后不能继续后续副作用；断线使旧命令和异步事件处理失效。
- 回执、阶段事件与标签事件在宿主按精确连接 ID 校验，旧连接不能改写新状态。
- 未开始的命令取消后不执行。已开始的命令被取消或底层等待超时时：
  - 报告结果未知，隔离该 Session 与已知关联标签，后续冲突动作立即拒绝；
  - 隔离页尝试有界 debugger detach 以释放输入/调试状态，detach 成功也不自动清除隔离；
  - 其他 Session 可在调度器推进后继续，目录查询保持可用；
  - 用户核对页面并重新加载扩展后才恢复隔离会话，不自动重放原动作。

### 诊断

- `browser.progress` 独立发送 `queued`/`running`/`api_start`/`api_end`/`api_error`/`completed`/`cancelled`/`unknown`。
- 宿主通过装配注入的持久化 logger 记录请求 ID、连接 ID、阶段、Chrome 方法与耗时，不记录参数、页面正文或脚本；另记录发送开始/结束、回执与超时。
- 响应发送异常不能破坏调度器。

## Session 与标签页

- 每个 runtime Session 保存自己的活动标签页与已归属标签页集合；宿主只复用扩展签发的 `tab_ref`，整数 `tab_id` 仅作结果展示。
- `tab_ref` 同时绑定浏览器实例、扩展进程代次、标签页 ID 和标签页实例 token；关闭后复用的整数 ID、扩展重启前的引用或模型自行构造的引用都会失败关闭。
- `navigate`、`find_tab`、`attach_active` 和 `attach_tab` 建立 Session 归属；后续页面动作只能使用该 Session 的活动标签页。
- `list_tabs scope=session` 只列出本 Session 标签页；`scope=all` 只用于发现，模型必须把结果中的 `tab_ref` 交给 `attach_tab` 后才能操作发现的标签页。
- 扩展监听 `webNavigation.onCreatedNavigationTarget`：已归属标签页创建的新标签页继承来源 Session 和标签组，并以 `browser.event/tab_created` 主动更新宿主活动页；事件丢失时，扩展侧 Session 租约在下一次 `list_tabs` 中补回。
- 扩展通过 `tab_updated`、`tab_activated` 与 `tab_removed` 事件同步受控页的导航、激活和关闭；宿主只接受当前 Session 已持有的不透明引用。
- 新建标签页按 Session 放入独立 Chrome 标签组；`close_session` 只关闭该 Session 已归属的标签页。
- 标签页租约绑定当前 runtime round。round 结束时：
  - 关闭本轮 Agent 新建且未标记的临时页；
  - 对借用的用户页或 `deliverable` 结果页解除调试连接；Agent 新建的 `deliverable` 页同时移出 Nexus 临时标签组，借用页保留用户原有分组；
  - `handoff` 页保留 Session 归属，供下一轮继续控制。

## 代码模式

`browser` 工具只有 `{code, target, timeout_ms}` 三个参数：模型提交 JavaScript，在每个 (后端, 会话) 一个的持久 goja 运行时里执行。

- 变量跨调用保留（顶层 `let`/`const`/`class` 改写为全局）；最后一个表达式的值会输出；运行时空闲 30 分钟回收。
- 浏览器函数是同步的 Go 函数，阻塞到宿主往返完成；`await` 可写可不写。没有事件循环与定时器，永远不结算的 Promise 直接报错。
- 单次调用默认 60 秒、最多 170 秒；超时同时打断 JS 循环与阻塞中的宿主调用，已完成的页面动作不回滚。
- 宿主错误是可 `try/catch` 的 JS 异常；未捕获时输出 `Error: …` 并把结果标为失败。
- 输出：每个动作一行结果（如 `[ok] click [5] button "Search" -> page changed`）、`print`/`console.log`、截图附件；`chrome('screenshot')` / `chrome('save_as_pdf')` 的二进制内容分别作为图片与资源附件返回，JS 只拿到元数据；动作之后没有再看页面时自动附上最新 `state`（后端专属函数由 `ExtraResult.MutatesPage` 声明是否算动作，`logs()`、`close()`、`chrome('profiles')` 等只读调用不触发）；总文本超过 30,000 字符时截掉中段。

| 函数 | 语义 |
| --- | --- |
| `goto(url)`、`back()`、`forward()`、`reload()` | 导航并等待稳定 |
| `state({max}?)` | 标题、URL、可见文本与 `[id] role "name" = value`；`*[id]` 表示上次 `state` 之后新出现 |
| `text(id?, {max}?)` | 整页或元素完整正文 |
| `click(id)` | 取元素中心做真实鼠标点击；落点被其他元素遮挡时报错 |
| `type(id, text, {enter}?)` | 点击聚焦、全选后真实插入文本；select 与日期类控件直接设值 |
| `press(key)` | 真实按键，`Mod` 在 macOS 为 Cmd、其他平台为 Ctrl |
| `scroll()`/`scroll('up')`/`scroll(id, dy?)`/`scroll({dy})` | 页面或元素滚动；数字参数总是元素 id |
| `waitFor(css \| {text}, {gone, timeout}?)` | 等元素出现/消失 |
| `js(expr \| fn)` | 页面世界执行并返回 JSON 值；函数只传源码 |
| `screenshot()`、`cdp(method, params)`、`sleep(ms)`、`print(...)` | 截图附件、原始 CDP、有界等待、输出 |

- 后端专属函数：extension 提供 `chrome(action, params)`，白名单透传 Chrome 配置选择、标签页管理、`mark_tab`、历史、下载、上传、PDF、网络、控制台、对话框、剪贴板、拖拽与悬停；`point(id)` 返回元素中心视口坐标，供 `chrome('hover', point(4))`、`chrome('drag', {from: point(3), to: point(8)})` 使用；workbench 提供 `logs(filter?)` 与 `close()`。
- 扩展不再提供 AX 快照、`@e` ref、正文提取、元素等待、selector 点击/填表或按键字符串解析：这些都由代码模式的页面运行时与 Host 原语承担，扩展只保留坐标级真实输入和浏览器专属能力。
- 元素编号、可见性、遮挡检测与事件驱动的稳定等待（文档 ID、DOM 变更计数、空闲时长、readyState）都由注入隔离脚本世界的 `page_runtime.js` 完成，与页面 JS 全局互不可见但共享 DOM；编号用 WeakRef 映射，元素离开页面后报错而不是点到别处。
- 页面点击与输入不得用 `js()` 调用 `element.click()` 或改 `value` 绕过真实输入。

### Host 原语

两个后端只实现：`Navigate`、`History(back|forward|reload)`、`Evaluate(body, page|isolated)`、`Click(x, y)`、`Key(KeySpec)`、`InsertText`、`Screenshot`、`CDP`。`KeySpec` 在服务端一次解析，携带 DOM key/code、Windows VK、macOS keyCode 与字符，宿主不再自行解析按键。

## 扩展 action

`chrome()` 与 Host 原语最终都落到扩展 action；Browser service 仍对每个 action 做输入校验与 Session 标签页归属。

| 能力 | action |
| --- | --- |
| 配置与标签页 | `profiles`、`use_profile`（宿主处理，不下发扩展）、`status`、`navigate`、`find_tab`、`list_tabs`、`attach_active`、`attach_tab`、`mark_tab`、`back`、`forward`、`reload`、`close_tab`、`close_session` |
| 页面读取 | `history`、`evaluate` |
| 页面调试 | `network`、`console`、`dialog`、`cdp` |
| 真实输入（视口坐标） | `click{x,y}`、`hover{x,y}`、`drag{from,to,steps}`、`insert_text{text}`、`key{key: KeySpec}` |
| 文件与剪贴板 | `upload{selector,files}`（CSS selector，文件框常为隐藏元素）、`clipboard` |
| 文件与图像 | `download`、`downloads`、`screenshot`、`save_as_pdf` |

- 需要 `cmd` 的 action 使用判别式输入：`network` 只接受 `start|stop|list|detail`，`console` 只接受 `start|stop|list`，`dialog` 只接受 `get|accept|dismiss`，`downloads` 只接受 `list|wait|show`，`clipboard` 只接受 `read|write`；Browser service 执行前校验。
- `evaluate` 的 `world=isolated` 在名为 `nexus-agent` 的 CDP 隔离世界执行；contextId 按标签缓存，上下文清空时失效并重试一次。
- `mark_tab` 的 `mark` 取值：`deliverable`（本轮结束后保留页面并交还用户）、`handoff`（保留控制权供下一轮继续）、`none`（恢复默认收尾策略）。
- 宿主等待结束不证明 Chrome 已停止或副作用未发生。

### 可见指针

- 扩展按需向网页顶层文档注入封闭 Shadow DOM，只在当前可见标签页显示不可交互的 Nexus 指针；安装前已打开的标签页无需刷新。
- 标签页进入后台时立即隐藏指针，后台收到动作也不显示。
- 首次操作从视口中部起步；普通移动与点击沿平滑弧线，指针抵达后再发送 CDP 输入，随后轻微左右摆动并保持到本轮结束；拖拽只在起点和释放前同步。
- 指针脚本不可用或 1.5 秒内未响应时，继续执行原始 CDP 操作。

## 完整 CDP

普通 action 使用扩展内部固定的 CDP 方法。用户在 Browser 设置中显式开启完整 CDP 后，extension 后端的 `cdp()` 才能调用任意方法；该偏好默认关闭，按用户持久化。

## Workbench 后端

- 连接：桌面前端在应用壳层常驻连接 `/ws/workbench-browser`（仅桌面宿主注册，子协议 `nexus.desktop.v1`，owner 只取自认证上下文）。握手 `workbench_browser.ready{protocol_version:"2"}` → `workbench_browser.accepted`；同一 owner 的最新连接为活动宿主，断开时其在途指令立即以"结果未知"失败。
- 指令：`workbench_browser.command{id, op, room_id, agent_id, params, budget_ms}`，回执 `workbench_browser.result{id, result | error}`。op 与 Host 原语一一对应：`navigate`、`history{direction}`、`evaluate{script, world}`、`click{x,y}`、`key{key: KeySpec}`、`text{text}`、`screenshot{format}`、`cdp{method, params}`、`state`、`close`。
- 可信输入：macOS 向 `WKWebView` 发送 `NSEvent` 鼠标/键盘事件与 `insertText`（窗格隐藏时同样有效，点击后恢复原第一响应者，Cmd 组合键先走 `performKeyEquivalent`），`cdp` 不支持；Windows 通过 WebView2 CDP `Input.dispatchMouseEvent`/`dispatchKeyEvent`/`insertText`，并透传任意 CDP。
- 隔离世界：macOS `WKContentWorld`，Windows CDP isolated world。控制台由宿主在 document-start 注入只读缓冲，`logs()` 读取。
- 窗格归属：每个 (Room, Agent) 一个确定 ID 的工作台浏览器标签，ID 同时是原生窗格 ID。`goto` 会把该标签带到前台；用户切走或面板卸载时窗格只隐藏并按最近可见尺寸离屏布局，关闭标签或 `close()` 才回收。
- 不支持（改用 `target=extension`）：多标签管理、网络记录、对话框、上传、下载、PDF、剪贴板、用户登录态。
- 网页端与旧宿主不连接中继，workbench 后端如实报告为未连接。

[PROTOCOL]: 变更函数、Host 原语、路由、消息类型、Session 归属或 CDP 开关时，必须同步更新本文、Browser 相关包 L2 头、扩展 README 与相关测试。
