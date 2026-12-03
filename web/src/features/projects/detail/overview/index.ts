/**
 * 项目概览面板
 *
 * - `project-overview-panel.tsx`：顶栏用共享 `WorkspacePanelTabBar` / `WorkspacePanelTab`，与聊天工作台同高同行、同一标签外形；右端是展开 / 还原（仅宽屏）与收起。tab 首次打开才挂载，之后切换只隐藏，保留浏览与编辑状态。Threads tab 留给后续阶段。
 * - `project-context-tab.tsx`：「上下文」tab。顶栏是目录面包屑（根目录悬停显示工作目录路径）与上传 / 刷新；根目录下先是指令卡（点开进入设置的「指令」）与附加上下文（整个 tab 可拖入上传，空时是虚线投放区；`use-project-context-items.ts`），再是工作目录文件表（名称 / 修改时间，文件夹在前，点文件夹逐层进入、点文件只读预览；`use-project-work-dir-browser.ts`）。
 * - `project-scheduled-tab.tsx`：绑定到协调者对话的定时任务，只读，管理入口跳到定时任务页。
 * - `project-memory-source.ts`：项目记忆的 MemorySource，交给 `features/memory` 的 `MemoryView`；没有实时通道。
 *
 * L2 | 父级: features/projects/detail/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/projects/detail/index.ts（L2）
 */
export {};
