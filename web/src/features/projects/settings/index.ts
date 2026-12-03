/**
 * 项目设置
 *
 * - `project-profile-fields.tsx`：带图标预览的名称输入与指令字段；新建第二步整组使用，设置按栏目拆开使用。
 * - `use-project-update.ts`：revision 条件修改事务；冲突时读回最新项目。
 * - `project-settings-dialog.tsx`：左侧栏目（常规 / 记忆 / 工作目录）的设置弹窗：名称与指令保存、暂停 / 归档、二次确认删除、重新指定目录；记忆栏是项目指令加文件式的自动记忆列表（点开查看、编辑、删除）。
 * - `project-memory-source.ts`：项目记忆的 MemorySource，交给 `features/memory` 的 `MemoryView`；没有实时通道。
 *
 * L2 | 父级: features/projects/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/projects/index.ts（L2）
 */
export {};
