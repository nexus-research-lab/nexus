/**
 * 工具执行块
 *
 * - `tool-block-model.ts` 只组装唯一执行阶段、待确认提示和结果摘要，并向 Composer 紧凑确认面导出同一必要参数与可读权限建议投影；消息内工具块不再接收权限请求或允许/拒绝命令，待确认只显示静态证据与只读原因，决策唯一归 Composer；折叠态统一渲染为单行工具记录，以状态图标表达完成、运行或失败，成功态不再重复状态徽标，工具对象与动作保持同一阅读行。折叠摘要、展开输入与结果必须保持独立语义：展开时头部不再重复折叠摘要，完整输入转入明细区，与结果文本完全相同时只显示一份。工具标题只能调用 `tool-activity.ts` 的统一 i18n resolver，状态和权限字段也由 i18n 上下文一次投影，模型不得保存固定语言或回退显示 raw MCP 名，也不得为 `status` 再维护运行中、待确认等镜像布尔值。消息级执行已停止且缺少 provider `tool_result` 时必须显式投影 `stopped`，不得继续显示 running。
 * - `use-tool-block-controller.ts` 管理单条工具的展开与复制；主组件只编排头部与结果明细。
 * - `tool-block-detail.tsx` 保留代码、JSON、图片和普通文本结果的完整消息列宽；只有 rejected / superseded 这类短 mutation 状态复用 `UiInlineNotice width="compact"` 的共享阅读宽度，窄窗自然回落到可用宽度。不得把这一限制写入 `MessageDetailFrame` / `MessageDetailScroll`，也不得恢复私有错误框的圆角、边框、底色、宽度或字号。
 * - `tool-block-model.ts` 在纯投影层消除与工具可见标题相同的 input 摘要；视图层不得针对 operation 名称写特例，也不得重复渲染工具身份来制造伪详情。
 * - `header/` 直接从唯一 ToolBlock view model 解释可点击性和动作能力，不再维护第二套状态投影；工具与 Thought 行统一使用 20px 图标槽、14px 图标、常规字重、同一文字起点和紧凑行高，普通记录整行使用辅助灰阶。图标只表达读取、编辑、命令等动作语义，成功或失败由动作颜色表达，不得恢复满屏勾叉、重复失败文字或用粗体放大状态。展开保持单行工具头的图标、标题、状态、元信息与操作几何稳定，但隐藏已转入下方明细的折叠摘要；结果复制复用共享微型 `UiIconButton`，不得另建按钮样式状态机，也不得在头部恢复允许/拒绝按钮；复制动作只在详情展开后出现。
 * - `subagent-task-tool-entry.tsx` 只把 Agent/Task 启动投影成固定宽度的单行任务入口：头部用精确 `tool_use_id` 生成子智能体 Humation 头像，中间任务名必须截断，尾部只保留执行状态；点击把同一工具身份和调用者交给上游子智能体面板。不得重复通用工具卡的 Agent 标题、状态徽标、live tool 文案或蓝色进度面。待权限确认时继续复用完整 ToolBlock，不能绕开 Composer 的唯一决策面。
 * - `generative-ui-block.tsx`、`generative-ui-height-model.ts` 与 `generative-ui-document.ts` 把内建 `show_widget` 投影为对话内稳定 iframe；宿主只保留共享 Typography 标题和中性语义圆角表面，不显示工具图标、外边框或标题分隔线，流式空白占位必须复用 `UiSkeleton`，不得维护私有脉冲或颜色 recipe。iframe 注入 Nexus 三套主题及其图表色令牌。流式阶段增量解析并保持已完成 DOM 可交互，脚本开始生成后显示等待态；iframe 报告高度在 live 阶段只可单调增长，终态缩减需等待同一 Feed 的异步布局结算窗口再一次提交，不能让连续 resize 往返改变 Room 几何。终态在同一 iframe 内重建 DOM 并按顺序执行脚本，只有收到 ready 后才结束等待，语法、加载或运行错误必须回报宿主并原位展示。iframe 只允许脚本且不得获得宿主同源权限，网络与 CDN 资源保持开放。widget 中的 `nexus://workspace/<relative-path>` 图片引用由宿主通过当前 Agent 的鉴权预览接口物化为 Blob URL 后再交给 iframe；不向 iframe 授予同源权限，也不把本地绝对路径或图片 Base64 交给模型。Blob URL 缓存归单个已挂载 block，按 exact Agent + path 键控，同一 block 的并发更新共享一次在途读取；卸载时中止读取并撤销全部 URL，卸载后才返回的图片不得再创建 Blob URL。
 * - 权限字段标签由模型一次投影，头部色彩和详情滚动布局由具体视图持有，视图不得读取模型内部目录。Composer 持有操作时，DM/Room 正文里的待确认工具只使用中性静态证据样式，不得以 warning 色或脉冲争夺确认按钮的视觉焦点。
 * - 文件工具在折叠态只展示路径末级文件名，展开态与 Composer 权限确认保留完整路径，紧凑阅读不能牺牲授权判断所需上下文。
 * - 工具输入按 `unknown` 收窄，不把协议边界的动态值扩散为 `any`。
 * - 单行子智能体任务的运行态使用共享 `sm` Spinner 并继承状态色；状态表只表达是否旋转，不保存视觉 class。
 *
 * - 工具头通过 aria-expanded 表达展开状态；整行键盘动作只响应自身焦点，嵌套复制或权限按钮保留原生键盘行为，不触发父行折叠。
 *
 * 生成内容重试会创建全新隔离 iframe，避免相同 HTML 命中旧失败或复用半执行脚本；标题缺失时显示本地化内容类型。工具结果读取按 Session/detail ref 二元组隔离，已取消请求不得回写成功结果。工具头键盘展开忽略 IME 与已处理事件。
 *
 * 工具调用失败块复用公共 UiInlineNotice danger/compact，保留原始问题列表而不重建私有错误面板。
 *
 * L2 | 父级: features/conversation/shared/message/blocks/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/message/blocks/index.ts（L2）
 */
export {};
