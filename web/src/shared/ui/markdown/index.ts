/**
 * Shared Markdown
 *
 * 本目录拥有跨 Feature 复用的 Markdown 渲染能力，不解释 Conversation 轮次或消息内容块协议。
 *
 * - `markdown-content.tsx` 是静态、流式、正文和摘要的公共入口。
 * - `markdown-plain-summary.tsx` 是常驻列表（侧栏会话摘要）的零解析器单行摘要：经 `markdown-plain-preview.ts` 去标记并把显式公式替换为调用方注入的本地化标记，不 import 解析器，首页因此不请求 Markdown/KaTeX 分块；需要强调、链接或代码样式的摘要不得用它冒充完整渲染。
 * - `lazy-markdown-content.tsx` 是需要完整排版但不应阻塞壳层首包的表面（设置阅读预览）的懒加载入口：解析器/KaTeX 分块到达前在同一表面配方上显示去标记纯文本占位（摘要中的显式公式直接显示本地化标记），到达后替换为 `UiMarkdownContent`；不进入壳层首包。消息流等本就需要解析器的路由继续直接使用 `markdown-content.tsx`。
 * - `markdown-surface-class-names.ts` 只保存正文/摘要表面配方，供懒加载占位与最终渲染共用，不依赖解析器。
 * - `summary` 使用语法树公式标记且跳过 KaTeX，调用方通过 `summaryMathLabel` 注入当前语言（未注入时为 `[Formula]`）；该入口不读取语言或业务 Store。正文与摘要共享识别规则，但摘要不继承正文公式视口。
 * - 文件索引、预览 URL 和打开动作仅通过 `resolveFilePath`、`getFilePreviewUrl` 与单路径 `onOpenWorkspaceFile` 注入；共享入口没有当前 Agent、Session、owner 或 Store 订阅。消费侧必须在能力闭包中固定资源作用域。
 * - 组件表身份只由静态展示选项决定并按选项缓存；文件能力与 `renderLink` 经 `core/markdown-capabilities-context.ts` 的 Provider 在渲染时读取。react-markdown 把组件函数当作元素类型，能力闭包一旦进入组件表，任一父级回调身份变化都会卸载重建整段正文，重建期间的高度塌陷会让 WebKit 夹紧会话 scrollTop 并画出跳动帧。
 * - `core/` 负责元素语义、链接、插件和 Fence。
 * - `streaming/` 负责增量分块与平滑显示。
 * - `workspace/` 负责文件路径解析和通用文件链接交互；Agent 工作区资源由 `hooks/agent/use-workspace-markdown.ts` 在业务消费侧读取并绑定。
 * - `mermaid/` 负责图表渲染与预览；标题栏的复制动作和源码/预览模式固定复用 `UiIconButton` 与 `UiSegmentedControl`，不得保留 Mermaid 专属按钮。整张已渲染图是图形几何命中区，但仍使用原生 button 承载点击与键盘，不得用 `div role=button` 和手写 Enter/Space 模拟。
 * - `code/` 负责静态和流式代码块。
 * - `code/code-block-content.tsx` 同时导出无壳语法高亮内容供工作区源码预览复用；语义色板、主题选择和等宽字体只保留一份，业务预览不得复制 Prism 配方。
 *
 * 正文 Grid 必须以内容高度逐行顶部排列；外层预览即使提供满高，也只能把剩余空间留在正文末尾，不得把空白平均分配到段落、标题或列表之间。
 *
 * Markdown `hr` 是正文内部的语义分隔，保持内容列宽度；Conversation 的轮次或说话人边界不得复用它的配方。
 *
 * Markdown `strong` 统一使用 600 字重；聊天中文正文所用字体只有常规字重，因此只在 `strong` 内允许合成 weight，普通正文继续禁止合成粗体。
 *
 * 会增量追加的段落和引用使用普通换行，禁止 `text-wrap: pretty/balance`；这类算法会随尾部字符到达重新平衡已经展示的行，造成 live 卡片高度反复增减。静态与流式组件保持同一换行契约，terminal 不得再切换排版算法。
 *
 * Feature 只能通过这里消费通用 Markdown。Conversation 对文件产物、Agent mention/handoff 与 Slash URI 的解释留在自己的适配器中；`MarkdownCapabilities.renderLink` 槽只接收 href/children，返回空值时继续通用安全链接渲染，不得回流领域解释到共享入口。
 *
 * L2 | 父级: shared/ui/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 shared/ui/index.ts（L2）
 */
export {};
