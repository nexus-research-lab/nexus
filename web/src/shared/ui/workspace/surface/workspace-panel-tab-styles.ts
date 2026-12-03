// INPUT: 标签是否选中。
// OUTPUT: 右侧整高面板标签的外形、主按钮与图标 class：未选中透明、悬停暖中性底，选中用 active 中性底。
// POS: 聊天工作台与项目概览共用的唯一标签视觉；可关闭标签把关闭按钮放进同一外形，不在业务处重写颜色或几何。

import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { WORKSPACE_PANEL_HEADER_ICON_CLASS } from "@/shared/ui/workspace/surface/workspace-header-layout";

/** 标签外形：未选中透明、悬停暖中性底，选中用 active 中性底；可关闭标签把关闭按钮放在同一外形里。 */
export function getWorkspacePanelTabClassName(active: boolean): string {
  return cn(
    "group flex h-8 max-w-44 shrink-0 items-center gap-1 rounded-md transition-colors",
    active
      ? "bg-(--surface-interactive-active-background) text-(--text-strong)"
      : "text-(--text-muted) hover:bg-(--surface-interactive-hover-background) hover:text-(--text-strong)",
  );
}

/** 标签内的主按钮：命中区铺满外形，焦点环内嵌不被滚动区裁掉。 */
export function getWorkspacePanelTabButtonClassName(active: boolean): string {
  return cn(
    "flex h-full min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--ring)",
    getUiTypographyClassName({ role: "supporting", tone: active ? "strong" : "default" }),
  );
}

export function getWorkspacePanelTabIconClassName(active: boolean): string {
  return cn(WORKSPACE_PANEL_HEADER_ICON_CLASS, "shrink-0", active ? "text-(--icon-strong)" : "text-(--icon-muted)");
}
