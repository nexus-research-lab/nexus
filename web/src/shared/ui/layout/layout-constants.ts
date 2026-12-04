// INPUT: 首页舞台/侧栏几何、管理页工作面留白、窄窗壳层页头与只读预览视口约束。
// OUTPUT: 跨页面共享的布局常量、响应式媒体查询、工作面网格/留白与预览视口 className。
// POS: shared/ui 通用布局常量与配方真相源；不包含 React 上下文、返回行为或业务内容。

/**
 * 首页舞台顶部与桌面窗口齐平，消除旧标题栏留下的悬空间隙；
 * 左右与底部仍保留薄边距，避免内容整体贴满窗口。
 */
const HOME_STAGE_BOTTOM_PADDING_CLASS = "pb-1.5";
export const HOME_PAGE_PADDING_CLASS = `pr-1.5 ${HOME_STAGE_BOTTOM_PADDING_CLASS}`;
export const HOME_SIDEBAR_PADDING_CLASS =
  `pl-[var(--sidebar-shell-leading-padding,4px)] pr-1.5 ${HOME_STAGE_BOTTOM_PADDING_CLASS}`;

/** 仅在真正窄屏切换单窗专注模式；中等宽度继续使用可渐进压缩的桌面工具栏。 */
export const APP_NARROW_VIEWPORT_MEDIA_QUERY = "(max-width: 559px)";
export const APP_NARROW_VIEWPORT_HIDDEN_CLASS_NAME = "max-[559px]:hidden";

export const HOME_SIDE_PANEL_DEFAULT_WIDTH_PERCENT = 56;
export const HOME_SIDE_PANEL_MIN_WIDTH_PERCENT = 30;
export const HOME_SIDE_PANEL_MAX_WIDTH_PERCENT = 56;
export const HOME_SIDE_PANEL_EXPANDED_WIDTH_PERCENT = 72;

export function clampHomeSidePanelWidthPercent(widthPercent: number): number {
  return Math.min(
    Math.max(widthPercent, HOME_SIDE_PANEL_MIN_WIDTH_PERCENT),
    HOME_SIDE_PANEL_MAX_WIDTH_PERCENT,
  );
}

/** 管理型页面铺满可用工作面，只由共享页面留白控制左右边界。 */
export const WORKSPACE_CONTENT_MAX_WIDTH_CLASS_NAME = "max-w-none";

/** 所有工作面正文与 Header 共用同一个响应式水平留白。 */
export const WORKSPACE_CONTENT_GUTTER_CLASS_NAME =
  "px-[var(--workspace-content-gutter)]";

/** 横向滚动区抵消页面留白后，仍用同一变量恢复内部内容基线。 */
export const WORKSPACE_CONTENT_BLEED_CLASS_NAME =
  "-mx-[var(--workspace-content-gutter)] px-[var(--workspace-content-gutter)]";

/** 目录条目在桌面工作面统一使用三列，窄窗按可读宽度逐级收拢。 */
export const WORKSPACE_CATALOG_GRID_CLASS_NAME =
  "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3";

export const WORKSPACE_CONTENT_PAGE_CLASS_NAME = [
  "w-full",
  WORKSPACE_CONTENT_MAX_WIDTH_CLASS_NAME,
  WORKSPACE_CONTENT_GUTTER_CLASS_NAME,
  "py-5",
].join(" ");

/** 窄窗页头统一读取平台投影变量，避免 Feature 各自写死高度。 */
export const MOBILE_SHELL_HEADER_HEIGHT_CLASS_NAME =
  "h-[var(--mobile-shell-header-height,52px)]";

/** 从页头下缘展开的内容共享同一偏移，macOS 不会留下 4px 空隙。 */
export const MOBILE_SHELL_HEADER_OFFSET_CLASS_NAME =
  "top-[var(--mobile-shell-header-height,52px)]";

/** 窄窗页头两侧留白保持一致，页面动作不得另建自己的内容轴。 */
export const MOBILE_SHELL_HEADER_GUTTER_CLASS_NAME = "px-2 sm:px-3";

/** 只读预览视口的有限空间滚动、overscroll 隔离与内嵌焦点环配方。 */
export const UI_PREVIEW_VIEWPORT_CLASS_NAME =
  "soft-scrollbar min-h-0 min-w-0 overflow-auto overscroll-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--ring)]";
