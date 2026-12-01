/**
 * 能力页共享语法
 *
 * - `capability-page-layout.tsx` 只拥有能力域的页面编排、筛选节奏、目录网格、分区标题（不带下划线，靠字重与间距分组）、详情页内容轴/二级导航、对象身份区、阅读列/配置侧栏和无品牌身份框；不得解释 Skill、Connector、Channel、WorkGraph 或定时任务状态。
 * - 页面标题和主动作必须通过 `CapabilityPageLayout` 进入全站 `WorkspaceContentHeader`；目录页保持统一单标题，不展示冗余二级副标题；业务页面不得复制 Header、用绝对定位模拟右侧动作，或在移动端重复页面身份。
 * - `actions` 在桌面进入内容 Header 右侧，通过 `shared/lib/react/page-header-actions-context.ts` 读取宿主目标后由本页 Portal 投影到移动端页头；两种布局必须渲染同一个动作节点和业务行为。挂载点变化或消失时迁移当前动作，不保留旧目标内容，也不反向依赖 App Provider。
 * - 搜索与筛选只组合共享 Form/Menu/Navigation 原语；Skill、Connector 与 Pairing 等目录的内容模式和状态筛选统一使用跨领域 `UiDirectoryTabs`，由它固定单行、中性底线和自适应宽度，不得在业务页复制撑满规则、胶囊外观或带 Capability 名称的转发组件；目录只组合 `UiListRow` 或所属领域卡片，不在本文件保存请求和筛选状态。
 * - `CAPABILITY_DIRECTORY_ROW_CLASS_NAME` 只保留目录行的内容高度与内边距；独立目录边界通过 `UiListRow variant="outlined"` 选择。边框、表面和交互反馈仍归公共 ListRow，计划中等静态条目不显示可点击的 hover 状态。
 * - 分类、状态、渠道、来源与 Agent 下拉筛选直接使用跨领域 `shared/ui/menu/filter-select.tsx` 的 `UiFilterSelect`；本目录只拥有工具区布局，不保留领域命名的筛选转发层。选项和筛选状态留在业务页。
 * - App chrome 文字必须选择共享 Typography role；图标框和目录表面只使用语义圆角与边框，不得恢复页面私有字号、行高、字距、圆角或阴影。
 * - 具有长正文和独立配置集合的能力详情统一使用 `CapabilityDetailSplitLayout`：宽工作面保持受控正文列与配置侧栏，窄窗口按“配置在前、长正文在后”收为单列；分区标题、说明和计数使用 `CapabilityDetailSectionHeader`，业务页不得复制断点与列宽。
 * - Skill、Connector、自定义 MCP 与 WorkGraph 的二级页必须由 `CapabilityDetailPage` 持有内容轴、导航后的统一正文起点，并由内部唯一的 `CapabilityDetailHeader` 组合全站 `UiBreadcrumb` 渲染“返回目录 / 当前对象”；业务页不得直接引用 `WorkspaceContentDetailHeader`、复制箭头、正文顶距和间距，目录态 Header/搜索也不得残留在详情路由上。
 * - 上述详情页在导航下方的对象图标、标题、标题元数据、说明和动作必须交给 `CapabilityDetailIdentity`；业务页只投影领域内容和动作资格，不得手写 `objectTitle`、响应式动作容器，或把目录态 `WorkspaceContentHeader` 当成对象 Header。
 * - `CapabilityDetailIdentity` 按自身工作面宽度换行，不根据整窗断点强制标题与动作并排；长对象名和说明可换行，动作组保留公共按钮几何，并在空间不足时移到下一行。
 * - Connector 与 Channel 的品牌身份都通过 `CapabilityBrandIcon` 渲染：领域只选择准确 SVG 和名称，容器、尺寸、单色主题前景及回退字形由共享组件持有；不得在卡片中恢复平台色背景或通用占位图标。
 * - 修改布局、移动动作投影或分区层级时，必须同步维护同目录真实行为的 DOM 测试。
 *
 * - 详情分栏按命名容器 capability-detail 的960px实际可用宽度切换，不由全窗口断点决定；窄工作面配置先于正文，避免宽侧栏挤压正文。品牌mask与回退均在具名img语义内，装饰子项隐藏。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
