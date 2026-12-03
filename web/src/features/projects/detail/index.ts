/**
 * 项目详情
 *
 * - `use-project-detail.ts`：绑定 owner 代次 + projectId 的项目资源，旧响应丢弃，写命令结果经 replace 提交。
 * - `project-conversation-panel.tsx`：协调者与线程共用的对话装配——以主智能体 + 项目对话 session key 复用主窗口 DM 面板，输入经 inbox，执行过程默认收起、进度条在 Composer 上方。
- `project-coordinator-panel.tsx`：协调者对话；空态经 DM 面板的 `introduction` 换成项目语境（标题、工作目录说明与三条起手建议），不改通用 DM 空态。
 * - `project-detail-view.tsx`：与聊天页同构的两列——左列是共享 `WorkspaceSurfaceHeader`（项目图标、名称、状态、设置、概览开关）、状态提示与协调者对话；右列是整高概览，复用 Room 的 `RoomSidePanelContainer`（hairline 分隔条、宽度上下限、展开档位）并与聊天工作台共用 `store/workbench` 的宽度偏好。概览打开时开关交给概览顶栏右上角；窄屏概览与对话二选一。
 * - `overview/`：线程 / 上下文 / 定时 tab；线程在概览面板里打开。
 *
 * L2 | 父级: features/projects/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/projects/index.ts（L2）
 */
export {};
