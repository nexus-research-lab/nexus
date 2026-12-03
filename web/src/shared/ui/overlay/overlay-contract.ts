// INPUT: 共享浮层和所属模态使用的打开状态语义。
// OUTPUT: 同一 DOM 打开标记与查询选择器；原生视图占位区的 DOM 标记。
// POS: Overlay 可观察状态合同；不替代关闭 runtime 的节点身份仲裁。
export const OPEN_OVERLAY_DATA_ATTRIBUTES = {
  "data-ui-overlay-open": "true",
} as const;

export const OPEN_OVERLAY_SELECTOR = "[data-ui-overlay-open='true']";

/**
 * 宿主原生视图（桌面内置浏览器的 WKWebView/WebView2）绘制在整个 Web 内容之上，
 * 任何 DOM 浮层与其相交的部分都看不见。占位元素带此标记，轻量提示据此翻向另一侧。
 */
export const NATIVE_SURFACE_DATA_ATTRIBUTES = {
  "data-ui-native-surface": "true",
} as const;

export const NATIVE_SURFACE_SELECTOR = "[data-ui-native-surface='true']";
