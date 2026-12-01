# browser/ - 工作台内置浏览器视图

## 职责边界

- `browser-url-model.ts`：纯函数 URL 归一化、协议白名单校验（仅允许 `http:` / `https:`）、回环开发地址检测与标签标题派生。
- `browser-toolbar.tsx`：40px 顶部导航控制条（后退、前进、刷新/停止、地址 Omnibox、复制链接、清理隔离站点数据与系统浏览器打开）。
- `workbench-browser-view.tsx`：双引擎浏览器面板，桌面端优先复用 `lib/desktop-bridge/desktop-browser-pane.ts` 驱动隔离原生子 `WKWebView` / `WebView2`（含 `ResizeObserver` 矩形同步与 React 弹窗遮挡自动隐藏），Web 端或旧版宿主自动回落到带独立导航栈的安全 `<iframe>` 预览。
