/**
 * Workspace Surface
 *
 * - `workspace-surface-header.tsx` 只组合单行身份、导航和尾部插槽；不存在真实消费者的布局模式不得保留在公共契约中。
 * - `workspace-panel-tab-bar.tsx` 是右侧整高面板（聊天工作台、项目概览）唯一的顶栏：与会话 Header 同高同行、底部 hairline、拖窗手势面，左侧 tablist 横向滚动，右侧动作贴窗口右缘；`WorkspacePanelTab` 是不可关闭的固定标签。`workspace-panel-tab-styles.ts` 持有两类标签共用的外形、主按钮与图标 class，可关闭标签把关闭按钮放进同一外形，业务处不得重写颜色、圆角或高度。
 * - Header 只提供当前真实消费者需要的身份、返回动作、标题、会话/视图导航和尾部动作；不保留无消费者的窄窗模式、标题附加槽、组级 Tour anchor、副标题或任意 leading 外形覆盖。手机页面身份与返回语义由应用壳层和业务页面装配决定。
 * - Header 间距由共享样式统一表达两级节奏：身份、会话、工具和协作区之间使用稳定组距，组内动作使用 4px 紧凑控件距。历史固定在 Session 导航左端并作为唯一会话清单；右侧 View Tab、Room 成员和溢出动作不再套共享工具壳，只靠留白、悬停底色与当前项填色分组。历史、滚动标签带与新建入口组成一条无外框导航带，只在固定两端动作和中央滚动区之间使用低对比 hairline。业务 Header 不得额外包裹自定义 `gap` 改写节奏，桌面工具动作统一使用 36px 高度、10px 水平内边距，带头像的成员入口使用同高同内边距；带 Session 标签的会话 Header 中视图入口固定为方形纯图标、成员入口只显示头像，名称统一交给共享 Tooltip。
 * - 工作区视图标签遵循 Session 标签的状态层级：未选中透明且使用中灰文字，悬停轻微提亮，活动项使用低对比中性底色与文字权重区分，活动态悬停进一步加深，不恢复描边、下划线或阴影；页面栏目与 Session 视图保持同一表达，避免文案长度决定视觉重量。相邻 View Tab 之间固定保留 4px 缝隙，View Tab、历史、成员与溢出入口统一使用 8px 圆角矩形，只有状态点和真实徽标保留全圆。Room 活动视图不显示独立 `×`，再次点击同一标签即关闭。
 * - Header 身份插槽只保留 40px 对齐空间，传入公共 Avatar 持有完整尺寸、圆角、边框和阴影；不再套第二层头像基座。DM、群聊与联络 Header 直接选择各自 Avatar 的 md 档；联络窄屏仍在同一位置显示返回按钮。目录返回用 action 插槽，按钮本身持有尺寸与外观，不伪装成身份或图标框。
 * - Workspace Header 主标题使用 `sectionTitle` 并保留完整共享 Tooltip；视图条由 UiTabs 提供 metadata 排版，窄窗选择采用 UiSelectMenu 的 sm/supporting 档，普通工具沿公共 Button 档位，不重复写字体像素值。调用方只提供文本、节点和明确的 identity/action 语义。
 * - Workspace Header 与导航轨、目录栏共同消费主题壳层 token，通过 `#f0efec`、`#f6f6f4`、`#f9f9f7` 的中性明度阶梯区分区域；主工作区 Header 不绘制贯穿画布的底线或宽外投影，左侧品牌栏的横向 hairline 必须止于唯一侧栏外缘，业务 Header 不得自行恢复高对比分隔。
 * - Header 内容在浏览器 60px、macOS 原生红灯 Y 中心推导出的完整材质层内居中；壳层已不再预留 1px 分隔线，业务组件不得通过偏移补偿重新制造上下留白差。
 * - 带 Session 标签的 Room Header 保持正文左侧内容轴，但右侧末端只保留 12px 安全留白，避免最后一个视图或成员入口与窗口边缘之间出现正文级大空白。
 * - 普通 Header 的窄窗视图选择直接复用 UiSelectMenu；可访问名称含当前视图，未知当前值只显示选择提示。选项身份或当前值变化关闭旧菜单，名称/语言变化保留当前菜单；尺寸 observer 只读取 CSS 可见性，不复制 container 阈值，触发器隐藏后消费打开态。带 Session 导航的 Header 不挂载这个选择器，既有视图和 Group 成员入口继续按 container query 收为具名图标；移动端导航仍归 mobile Surface。
 * - Surface 与普通页面 Header 的文字动作直接使用 `UiButton size="2xs" variant="text"`，纯图标动作使用 `UiIconButton size="sm" variant="ghost"`；不得再增加 Header 专属 Button 适配器或在页面重写 hover、focus 和禁用态。
 * - Session 新建动作在等待事务完成时必须以共享 Spinner 替换加号并设置 `aria-busy`；不得旋转加号或让按钮私有定义加载动画。
 * - `workspace-task-strip-model.ts` 只从现有 Todo 状态选择运行中、下一项或最后完成项，计数和正文消费同一归一化列表，不创造第二套 Task 生命周期。
 * - `conversation-activity-chip-styles.ts` 是 Task、WorkGraph Dock 与 Room 协作状态的共用材质、排版与活动间距入口；这些入口统一使用控件表面，`toolbar` 只表达多动作 Dock 的 36px 内框，主题 recipe 持有背景不透明度、边框与阴影，具体几何与状态色只在 `design.md` 定义。
 * - `workspace-task-strip.tsx` 拥有只读摘要与明细：摘要的独立原生按钮负责外层命中区与内层可换行视觉行，不能在其中嵌入成员菜单；展开内容通过共享 Portal、reference-list 定位和非模态关闭仲裁覆盖正文。明细首焦点在具名根，Tab 按自然控件顺序进入/退出；共同的退出焦点续接归 `overlay-focus-navigation.ts`。窗口/滚动和摘要内容变化都使用同一定位入口，不能自己拼视口公式或复制关闭监听。
 * - DM/Room 生产装配必须传入精确 `scopeKey`。会话变化、任务清空或关闭时重置临时展开；来源和目录结构变化只清空单项详情，允许在已打开列表内换成员。没有持久任务 ID 时只为唯一名称保留 DOM 连续性，同名任务变化保守关闭；状态/进展刷新不重置正常阅读，被移除控件丢失的焦点回到明细根。
 * - `WorkspaceTaskSource.label` 可承载领域提供的去歧义名称，`name` 继续给头像缩写；摘要和展开头部使用相同身份，图片由公共 Avatar 处理，Task Strip 不读取 Room 目录。Room 的来源切换由业务适配层注入已有成员选择器，不把选择规则下沉到共享 UI。
 * - `workspace-header-layout.ts` 保存侧边栏与主内容区共用的桌面高度基线：浏览器回退 60px，macOS 消费原生红灯中心推导值；布局双方不得复制数值，会话标签和动作随基线同步变化，不能只给外层追加空白。
 * - 桌面右侧工作台、在线 Room 辅助面板（工作区、子智能体）与 Thread 共用 `workspace-header-layout.ts` 的 44px 头部、12px 横向内边距、28px 图标点击区和 14px 线性图标基线；移动端统一消费平台感知的窄窗 Header 高度和 gutter，macOS 跟随原生窗口控件中心，Windows/浏览器保持 52px。业务视图不得复制这些几何值，面板 Agent 筛选器统一使用固定 112×28px 的 Panel 变体。
 * - `workspace-surface-scaffold.tsx` 只提供 Header 与主画布骨架；业务滚动、状态和命令留在调用方。
 * - `workspace-surface-view.tsx` 只保留 `mobile` 与缺省无障碍标题两种产品使用模式；`mobile` 统一投影平台感知的标题栏、拖窗热区和语义排版，默认正文复用管理工作面的响应式水平 gutter。调用方可以显式取消留白，但不得复制断点数值；不得重新引入控制标题组合的布尔参数。
 * - 标题、标签和中部导航的可选组合在各自私有组件内收口，根 Header 不维护布尔状态矩阵。
 *
 * PageFrame 只提供可收缩 Flex 与留白；Scaffold 按显式 bodyScrollable 决定正文滚动，stableGutter 仅滚动模式有效。加载占位允许文案换行和横向收缩，不拥有固定业务宽度。
 *
 * 任务入口只消费自身声明的 `WorkspaceTaskItem` 形状（与会话 Todo 协议结构一致），调用方直接传入协议对象；不得重新导入 `types/conversation`。
 *
 * L2 | 父级: shared/ui/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 shared/ui/index.ts（L2）
 */
export {};
