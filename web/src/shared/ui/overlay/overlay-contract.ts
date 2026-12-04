// INPUT: 共享浮层的打开状态语义、主题材质/进场动效及产品语义层级。
// OUTPUT: DOM 打开与原生视图占位标记、锚定浮层材质/动效 className 及主题 layer token 映射。
// POS: Overlay 可观察状态、视觉材质与语义层级合同；不替代关闭 runtime、定位或 Portal 生命周期。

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

export const OVERLAY_SURFACE_CLASS_NAME =
  "surface-popover surface-radius-lg";

export const ANCHORED_OVERLAY_MOTION_CLASS_NAME =
  "ui-anchored-overlay-motion";

export type UiOverlayLayer =
  | "selectMenu"
  | "actionMenu"
  | "popover"
  | "feedback"
  | "dialogUnderlay"
  | "dialog"
  | "dialogNested"
  | "dialogInteraction"
  | "tooltip"
  | "tour"
  | "tourDialog"
  | "systemDialog";

export type UiDialogLayer = Exclude<
  UiOverlayLayer,
  "selectMenu" | "actionMenu" | "popover" | "feedback" | "tooltip" | "tour"
>;

const UI_OVERLAY_LAYER_CLASS_MAP: Record<UiOverlayLayer, string> = {
  selectMenu: "ui-layer-select-menu",
  actionMenu: "ui-layer-action-menu",
  popover: "ui-layer-popover",
  feedback: "ui-layer-feedback",
  dialogUnderlay: "ui-layer-dialog-underlay",
  dialog: "ui-layer-dialog",
  dialogNested: "ui-layer-dialog-nested",
  dialogInteraction: "ui-layer-dialog-interaction",
  tooltip: "ui-layer-tooltip",
  tour: "ui-layer-tour",
  tourDialog: "ui-layer-tour-dialog",
  systemDialog: "ui-layer-system-dialog",
};

export function getUiOverlayLayerClassName(layer?: UiOverlayLayer): string | undefined {
  return layer ? UI_OVERLAY_LAYER_CLASS_MAP[layer] : undefined;
}
