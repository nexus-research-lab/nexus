// INPUT: Dialog 的标题注册上下文、视口模式语义与专属结构样式约束。
// OUTPUT: 实例内标题上下文、响应式视口 recipe 及标题/图标/遮罩的稳定 className。
// POS: Dialog 非组件原语与视觉几何入口；不处理焦点、modal 栈或业务提交。

import { createContext, type Dispatch, type SetStateAction } from "react";

export const DIALOG_TITLE_CONTEXT = createContext<Dispatch<SetStateAction<string | undefined>> | null>(null);

export const DIALOG_HEADER_LEADING_CLASS_NAME = "flex min-w-0 items-center gap-2.5";

/** 统一弹窗遮罩 */
export const DIALOG_BACKDROP_CLASS_NAME =
  "dialog-backdrop animate-in fade-in duration-(--motion-duration-fast)";

export const DIALOG_HEADER_ICON_CLASS_NAME =
  "flex h-8 w-8 shrink-0 items-center justify-center radius-control-sm bg-(--surface-interactive-hover-background) text-(--icon-default)";

export type UiDialogViewport =
  | "content"
  | "compact"
  | "compactMax"
  | "adaptive"
  | "adaptiveMax"
  | "visualPreview"
  | "documentPreview"
  | "workbench";

const DIALOG_VIEWPORT_CLASS_MAP: Record<UiDialogViewport, string> = {
  content: "",
  compact: "ui-dialog-viewport-compact",
  compactMax: "ui-dialog-viewport-compact-max",
  adaptive: "ui-dialog-viewport-adaptive",
  adaptiveMax: "ui-dialog-viewport-adaptive-max",
  visualPreview: "ui-dialog-viewport-visual-preview",
  documentPreview: "ui-dialog-viewport-document-preview",
  workbench: "ui-dialog-viewport-workbench",
};

export function getUiDialogViewportClassName(viewport: UiDialogViewport): string {
  return DIALOG_VIEWPORT_CLASS_MAP[viewport];
}
