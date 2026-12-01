/**
 * Room Workbench
 *
 * - `room-workbench-panel.tsx` 组合标签栏与保活内容区：收起或切换标签只视觉隐藏，不销毁已挂载的 Files/Terminal/Browser 实例；关闭 Terminal 标签以标签持久化的 `terminalId` 结束对应 PTY，不在视图里另存会话引用。
 * - `workbench-tab-bar.tsx` 只渲染 44px 标签、`+` 与展开/还原；收起入口唯一由 DM/Group Header 的工作台开关承载，标签栏不得重复。关闭 × 使用中性 ghost 色，非激活标签仅在 hover/focus 时显示。
 * - `workbench-launcher.tsx` 与 `workbench-omnibox-url.ts` 组成新标签启动页：同一 Omnibox 搜索工作区文件或打开 URL，下方列出 Files/Terminal/Browser 与快捷键。
 * - `use-workbench-shortcuts.ts` 只在桌面聊天注册 `Mod+\`、`Mod+Shift+F`、`Mod+J`、`Mod+Shift+B`。
 * - 标签集合、展开态与 Terminal 绑定归 `store/workbench.ts`；本目录不持久化布局或业务数据。
 *
 * L2 | 父级: features/conversation/room/surface/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/room/surface/index.ts（L2）
 */
export {};
