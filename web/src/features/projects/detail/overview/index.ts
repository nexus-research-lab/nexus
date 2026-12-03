/**
 * 项目概览面板
 *
 * - `project-overview-panel.tsx`：文件 / 定时 / 记忆 tab 切换；Threads tab 留给后续阶段。
 * - `use-project-work-dir-tree.ts` + `project-files-tab.tsx`：工作目录只读树（懒加载、只读预览）与附加上下文上传 / 删除（`use-project-context-items.ts`）。
 * - `project-scheduled-tab.tsx`：绑定到协调者对话的定时任务，只读，管理入口跳到定时任务页。
 * - `project-memory-source.ts`：项目记忆的 MemorySource，交给 `features/memory` 的 `MemoryView`；没有实时通道。
 *
 * L2 | 父级: features/projects/detail/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/projects/detail/index.ts（L2）
 */
export {};
