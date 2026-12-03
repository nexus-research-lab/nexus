/**
 * 项目详情
 *
 * - `use-project-detail.ts`：绑定 owner 代次 + projectId 的项目资源，旧响应丢弃，写命令结果经 replace 提交。
 * - `project-coordinator-panel.tsx`：以主智能体 + 协调者 session key 装配 DM 面板，输入经 inbox。
 * - `project-detail-view.tsx`：头部、状态提示、对话 / 概览分栏与设置、重新指定目录弹窗的编排。
 * - `overview/`：文件 / 定时 / 记忆 tab。
 *
 * L2 | 父级: features/projects/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/projects/index.ts（L2）
 */
export {};
