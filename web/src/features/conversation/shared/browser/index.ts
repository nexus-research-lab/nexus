/**
 * Workbench Browser
 *
 * - `browser-url-model.ts` 是纯函数模型：地址归一化只放行 `http:`/`https:`，回环检测、标签标题派生与 iframe sandbox 计算；与 Nexus 页面同源的地址不得同时获得 `allow-scripts` 与 `allow-same-origin`。
 * - `browser-toolbar.tsx` 是 40px 导航条：后退、前进、刷新/停止、Omnibox、复制链接与系统浏览器打开。不常驻破坏性的“清除站点数据”按钮：macOS 为非持久存储，Windows 的隔离目录与主窗口分离；宿主 `browser.clear_data` 桥接保留，需要时再从低频入口接回。
 * - `workbench-browser-view.tsx` 是双引擎面板：桌面端经 `lib/desktop-bridge/desktop-browser-pane.ts` 驱动隔离原生 `WKWebView`/`WebView2`，单实例创建并以 `ResizeObserver` 同步矩形；与之相交的模态层（`aria-modal` 或 dialog 语义）出现时自动隐藏原生窗格；可见的原生视口带 `data-ui-native-surface` 标记，Tooltip 自动方向据此翻到另一侧，避免提示被原生视图盖住。Web 或旧宿主回落到带独立导航栈的 `<iframe>`。已由 Agent 中继创建的窗格在挂载时直接接管；`keepNativeAlive`（Agent 标签）卸载时只隐藏，由关闭标签回收。
 * - `workbench-browser-relay.ts` 是 `browser` 工具 workbench 后端的桌面宿主：连接 `/ws/workbench-browser`，把服务端的 navigate/history/evaluate/screenshot/state/close 原语落到 (Room, Agent) 确定 ID 的工作台标签与原生窗格上；动作语义、页面运行时与快照差异都在服务端，这里不解释页面。失败只回执 error，不重试、不改用其他后端。
 * - `use-workbench-browser-relay.ts` 是中继的挂载点，由 `app/layout/app-layout.tsx` 常驻调用；仅桌面 App 且宿主支持原生窗格时连接。
 *
 * L2 | 父级: features/conversation/shared/index.ts
 *
 * [PROTOCOL]: 变更时更新此头部，然后检查父级 features/conversation/shared/index.ts（L2）
 */
export {};
