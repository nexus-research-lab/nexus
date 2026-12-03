/**
 * 项目目录与展示派生
 *
 * - `project-directory-resource.ts`：含已归档项目的共享目录快照；首个订阅触发读取，写命令就地 upsert / remove，owner 切换时由 app/auth 清空。
 * - `project-display-model.ts`：状态徽标、筛选、目录名、文件体积与 `project.*` / `workspace.*` 错误码到文案键的唯一映射。
 * - `project-state-badge.tsx`：目录失效 / 暂停 / 已归档徽标。
 * - `project-icon.ts`：一级导航的项目图标（两道横线叠在圆角托盘上）。
 * - `project-avatar.tsx`：按项目名生成的曲线头像，侧栏、列表、详情头部、新建与设置共用。
 *
 * L2 | 父级: features/projects/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/projects/index.ts（L2）
 */
export {};
