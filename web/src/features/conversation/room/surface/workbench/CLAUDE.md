# workbench/ - 聊天窗口右侧多标签工作台

## 职责边界

- `room-workbench-panel.tsx`：组合多标签顶栏与保活内容区；收起仅视觉隐藏，不销毁存活的 Files/Terminal/Browser 实例。
- `workbench-tab-bar.tsx`：44px 顶部标签栏（多标签切换、关闭、`+` 新标签、展开/还原与收起）。
- `workbench-launcher.tsx` 与 `workbench-omnibox-url.ts`：新标签启动页，整合工作区文件/URL Omnibox 与快捷键启动列表。
- `use-workbench-shortcuts.ts`：桌面聊天全局快捷键（`Mod+\`、`Mod+Shift+F`、`Mod+J`、`Mod+Shift+B`）。
- `workbench-placeholders.tsx`：Terminal（Phase 3）与 Browser（Phase 4）接入前的过渡挂载面。
- 标签状态集合归 `store/workbench.ts`，本目录不持久化布局或业务数据。
