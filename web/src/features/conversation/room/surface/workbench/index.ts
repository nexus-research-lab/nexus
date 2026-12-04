/**
 * Room Workbench
 *
 * - `room-workbench-panel.tsx` 组合标签栏与保活内容区：收起或切换标签只视觉隐藏，不销毁已挂载的 Files/Terminal/Browser 实例；关闭 Terminal 标签以标签持久化的 `terminalId` 结束对应 PTY，不在视图里另存会话引用。
 * - 工作台是与聊天列并排的整高列，不压在会话 Header 下方；`workbench-tab-bar.tsx` 与会话 Header 共用 `WORKSPACE_HEADER_HEIGHT_CLASS` 同处顶行，并作为桌面拖窗手势面。顶栏只含标签、`+` 视图菜单、展开/还原与右上角工作台开关：打开时会话 Header 让出开关，由顶栏在同一位置接管。关闭 × 使用中性 ghost 色，非激活标签仅在 hover/focus 时显示。
 * - 主窗口（主智能体 DM）另有唯一的「任务」标签（`tasks`，记住打开的任务 `threadId`），懒加载 `room/resident-threads/` 的共享任务面板；顶栏入口、流内任务卡与回报分隔条都经 `openTasksTab` 打开它；同样唯一的「产出」标签（`deliverables`）懒加载 `room/deliverables/` 的交付文件列表，点一行在「文件」标签打开预览。
 * - `workbench-launch-actions.ts` 是启动页列表与 `+` 菜单共用的唯一视图目录（图标、名称、快捷键；主窗口的「任务」「产出」排在最前）；Terminal 只在桌面 App（`isTerminalDesktopRuntime`）进入目录，网页端没有终端入口；打开命令由 `room-workbench-panel.tsx` 统一派发。
 * - `workbench-launcher.tsx` 与 `workbench-omnibox-url.ts` 组成空工作台的启动页：同一 Omnibox 搜索工作区文件或打开 URL，下方每行只有图标、名称与快捷键。
 * - `use-workbench-shortcuts.ts` 只在桌面聊天注册 `Mod+\`、`Mod+Shift+F`、`Mod+J`（仅桌面 App）、`Mod+Shift+B`。
 * - 标签集合、展开态与 Terminal 绑定归 `store/workbench.ts`，网页端既不创建也不恢复 Terminal 标签；本目录不持久化布局或业务数据。
 *
 * L2 | 父级: features/conversation/room/surface/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/room/surface/index.ts（L2）
 */
export {};
