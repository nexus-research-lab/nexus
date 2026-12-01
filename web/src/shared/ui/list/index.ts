/**
 * 列表原语
 *
 * - 本目录拥有通用列表行与行内动作的结构和样式。
 * - `list-row-styles.ts` 统一投影活动态、禁用态、交互语义和根样式；`list-row.tsx` 组合默认内容与调用方插槽，并导出 `UiListRowContent` 供复选、编辑等自定义根结构复用同一标题/时间/描述布局。侧栏消费者通过明确的 `activeTone="sidebar"` 选择共享侧栏状态，不在调用方覆盖默认活动类；异步命令期间通过 `disabled` 保留行级 button 语义并阻止鼠标和键盘重复触发。
 * - 普通资源目录使用默认密度；会话切换器等单一选择面使用 `density="compact"`。消费者不得以私有 `min-height / padding / radius` 复制紧凑列表几何。
 * - 侧栏与其加载骨架通过 `density="sidebar" / "sidebarCompact"` 共用窄屏尺寸、间距和圆角；默认/紧凑侧栏行分别保留 60/54px 桌面与 80/72px 窄屏命中区。`variant="flush"` 用于同一有边界容器内的连续行，`outlined` 用于需要独立边界的目录项，消费者不得重写边框和背景。
 * - `muted` 只弱化展示，仍可查看当前条目；`disabled` 才阻止行级操作。只读静态行和 disabled 行不显示 hover 反馈，不通过移除 onClick 或传入 aria-disabled 模拟禁用状态。
 * - 可交互行通过 ListRow 配方提供统一 focus-visible ring，采用内嵌几何保留在滚动或裁切容器内；active 行也保留焦点反馈，静态/disabled 行不新增焦点入口。
 * - 默认活动行与侧栏活动行都使用中性浅灰底面和强文字，不绘制边框、阴影、品牌色侧标或“当前”徽标。普通行保持透明且不绘制边界，hover 只增加更轻的中性底并提升文字；目录消费面可显式选择 `muted` 非活动文字层级，其他列表不得被连带降权。
 * - 默认双行标题与摘要总高必须落在 40px 身份头像边界内，不能让文字从头像上下两端溢出；时间等短元数据使用 `meta` 固定在标题行尾，来源等次级身份使用 `description` 进入第二行，不能把可变宽标签塞进标题行或使用 `max-content` 让时间列逐项跳动。需要更复杂内容的目录使用 `children` 明确自定义，其中仍符合标题/元信息/描述结构的部分必须复用 `UiListRowContent`。
 * - 默认内容的标题固定使用 `sectionTitle`，摘要固定使用 `metadata`；业务调用方只传内容，不得通过 `text-* / font-* / leading-*` 改写默认排版。
 * - 行内图标动作统一使用 `UiListActionButton`，它组合 `UiIconButton`，只增加事件隔离与 `visible / subtle / hover` 可见性；按钮 DOM、尺寸、tone、disabled、焦点和 Tooltip 只有 IconButton 一个所有者。`hover` 在 `group/item` 的 hover/focus-within 或自身键盘焦点时展示，无 hover 的触摸设备常显；业务不得再复制尺寸、圆角、hover、focus 或危险色。
 * - 不同来源或类型的条目需要在同一滚动列表中分区时，使用 `UiListSectionDivider` 的弱标签加水平线；默认以可见标签命名 separator，显式 aria-label/aria-labelledby 优先；长分组名可换行。业务层负责分组和顺序，不得用空白高度、私有 border 或彩色 Badge 假装分区。
 * - 列表资源、选择状态和命令生命周期由业务目录负责。
 *
 * L2 | 父级: shared/ui/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 shared/ui/index.ts（L2）
 */
export {};
