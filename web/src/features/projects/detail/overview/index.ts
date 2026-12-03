/**
 * 项目概览面板
 *
 * - `project-overview-panel.tsx`：顶栏用共享 `WorkspacePanelTabBar` / `WorkspacePanelTab`，与聊天工作台同高同行、同一标签外形；右端是展开 / 还原（仅宽屏）与收起。tab 依次是任务、上下文、定时，默认任务；首次打开才挂载，之后切换只隐藏，保留浏览与编辑状态。
 * - `project-threads-tab.tsx`：「任务」tab，复用 `conversation/room/resident-threads/` 的共享任务面板（分组列表、详情、收尾，推送刷新不轮询），打开哪条任务只在本 tab 内记住。
 * - `project-context-tab.tsx`：「上下文」tab，没有顶栏。根目录下先是项目指令（一行预览，点开进入设置的「记忆」栏）与附加上下文（整个 tab 可拖入上传，空时是虚线投放区，有文件后标题旁 + 上传；`use-project-context-items.ts`），再是工作目录文件表（名称 / 修改时间的单行表，文件夹在前，点文件夹逐层进入，子目录与预览顶部有返回；点文件只读预览；`use-project-work-dir-browser.ts`）。
 * - `project-scheduled-tab.tsx`：绑定到协调者对话的定时任务，只读，管理入口跳到定时任务页。
 *
 * L2 | 父级: features/projects/detail/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/projects/detail/index.ts（L2）
 */
export {};
