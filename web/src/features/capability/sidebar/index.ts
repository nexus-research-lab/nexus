/**
 * 能力侧栏
 *
 * - `capability-sidebar-model.ts` 用定义表生成导航项，不读取 React 状态。
 * - `capability-sidebar-item.tsx` 只组合共享 `UiListRow` 与裸图标呈现能力导航项，图标不加描边方块或底色；不承载通用重命名、删除或业务外观扩展。
 * - `capability-sidebar-panel.tsx` 只组合固定入口与路由导航；入口数量少，不提供侧栏搜索，不得恢复页面私有字号或形状。
 * - 当前能力项复用共享侧栏中性浅灰选中态，图标同步提升到强中性色，不叠加蓝色、List Row 默认边框或浮起阴影。
 * - 本子域不提供旧路径转发；新增能力入口必须先进入导航定义表。
 *
 * - 能力行只显示图标和名称，不显示数量；侧栏不读取能力摘要接口。
 *
 * L2 | 父级: web/CLAUDE.md（L1）
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查 web/CLAUDE.md（L1）
 */
export {};
