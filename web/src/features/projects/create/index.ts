/**
 * 新建项目
 *
 * - `project-create-form-model.ts`：草稿不变量（目录名默认填名称、用户改过不覆盖、无目录不可提交）。
 * - `use-project-create-form.ts`：两步表单状态与提交；目录类错误回到第一步就地提示。
 * - `use-project-goal-draft.ts`：「转为项目」时用来源对话草拟目标；失败不阻塞创建，只填空的目标框。
 * - `project-create-dialog.tsx`：弹窗视图，侧栏、列表与主窗口「转为项目」共用。
 * - `project-convert-action.tsx`：主窗口头部的「转为项目」按钮；原对话不迁移、不改 inbox。
 *
 * L2 | 父级: features/projects/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/projects/index.ts（L2）
 */
export {};
