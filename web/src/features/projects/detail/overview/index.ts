/**
 * 项目概览面板
 *
 * - `project-overview-panel.tsx`：顶栏用共享 `WorkspacePanelTabBar` / `WorkspacePanelTab`，与聊天工作台同高同行、同一标签外形；右端是展开 / 还原（仅宽屏）与收起。tab 依次是线程、上下文、定时，默认线程；首次打开才挂载，之后切换只隐藏，保留浏览与编辑状态。
 * - `project-threads-tab.tsx`：「线程」tab。列表新开的在上，每行是标题与状态徽标、最近回复的第一句与更新时间；点开在本面板显示线程对话（返回、标题、状态、标为完成 / 停止，下面复用 `project-conversation-panel.tsx`），排队中的线程只显示说明。`use-project-threads.ts` 管列表与收尾，tab 可见时轮询（有线程在推进时 5 秒，否则 20 秒）。
 * - `project-context-tab.tsx`：「上下文」tab，没有顶栏。根目录下先是项目指令（一行预览，点开进入设置的「记忆」栏）与附加上下文（整个 tab 可拖入上传，空时是虚线投放区，有文件后标题旁 + 上传；`use-project-context-items.ts`），再是工作目录文件表（名称 / 修改时间的单行表，文件夹在前，点文件夹逐层进入，子目录与预览顶部有返回；点文件只读预览；`use-project-work-dir-browser.ts`）。
 * - `project-scheduled-tab.tsx`：绑定到协调者对话的定时任务，只读，管理入口跳到定时任务页。
 *
 * L2 | 父级: features/projects/detail/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/projects/detail/index.ts（L2）
 */
export {};
