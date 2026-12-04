// INPUT: Select trigger 的开关/禁用事实、既有样式投影、内容与原生事件，以及 listbox/选项与多选语义。
// OUTPUT: 只显示选值/可选前导内容的稳定触发器、精确 Field 关联、可聚焦/委派键盘的 listbox 和 option button 语义 DOM。
// POS: Select Menu 视图原语；不管理开关、选值或定位计算。

import { UiTooltip } from "@/shared/ui/overlay/tooltip";
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  KeyboardEventHandler,
  ReactNode,
  RefObject,
} from "react";
import { ChevronDown } from "lucide-react";

import { cn } from "@/shared/ui/class-name";
import { useFieldControlAttributes } from "@/shared/ui/form/field-accessibility";

import type { UiAnchoredOverlayPosition } from "../overlay/anchored-overlay-model";
import { OPEN_OVERLAY_DATA_ATTRIBUTES } from "../overlay/overlay-contract";
import {
  ANCHORED_OVERLAY_MOTION_CLASS_NAME,
  OVERLAY_SURFACE_CLASS_NAME,
} from "../overlay/overlay-contract";
import type { UiSelectMenuSurface } from "./select-menu-model";
import { MENU_ITEM_BASE_CLASS_NAME } from "./menu-styles";
import {
  getSelectMenuButtonClassName,
  type SelectMenuStyleProjection,
} from "./select-menu-styles";

interface SelectMenuTriggerProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "aria-controls" | "aria-disabled" | "aria-expanded" | "aria-haspopup" | "aria-label" | "type"
> {
  ariaLabel: string;
  buttonRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
  disabled: boolean;
  isOpen: boolean;
  menuId: string;
  /** 触发器弹出的浮层语义；领域选择器（如双栏会话目标）弹出 dialog 时复用同一外观。 */
  popup?: "dialog" | "listbox";
  styles: Pick<SelectMenuStyleProjection, "roundedClassName" | "textClassName">;
  surface: UiSelectMenuSurface;
}

interface SelectMenuOptionRowProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "aria-selected" | "className" | "role" | "type"
> {
  active: boolean;
  className?: string;
}

/** 单选与领域多选共用的触发器 DOM；开关和键盘决策仍由上游控制器负责。 */
export function SelectMenuTrigger({
  ariaLabel,
  buttonRef,
  className,
  disabled,
  isOpen,
  menuId,
  popup = "listbox",
  styles,
  surface,
  title,
  ...props
}: SelectMenuTriggerProps) {
  const fieldAttributes = useFieldControlAttributes(props);
  const button = (
    <button
      {...props}
      {...fieldAttributes}
      ref={buttonRef}
      aria-controls={isOpen ? menuId : undefined}
      aria-disabled={disabled}
      aria-expanded={isOpen}
      aria-haspopup={popup}
      aria-label={ariaLabel}
      className={getSelectMenuButtonClassName({
        roundedClassName: styles.roundedClassName,
        surface,
        textClassName: styles.textClassName,
        className,
      })}
      disabled={disabled}
      type="button"
    />
  );
  return title ? <UiTooltip label={title} openOnFocus={false}>{button}</UiTooltip> : button;
}

export function SelectMenuTriggerContent({
  children,
  isOpen,
  leading,
}: {
  children: ReactNode;
  isOpen: boolean;
  leading?: ReactNode;
}) {
  return (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {leading ? (
          <span aria-hidden="true" className="shrink-0 text-(--icon-default)">{leading}</span>
        ) : null}
        {children}
      </span>
      <ChevronDown
        aria-hidden="true"
        className={cn(
          "h-4 w-4 shrink-0 text-(--icon-muted) transition-transform",
          isOpen && "rotate-180",
        )}
      />
    </>
  );
}

export function SelectMenuPanel({
  ariaLabel,
  children,
  id,
  layoutClassName,
  multiSelectable,
  onKeyDown,
  panelRef,
  placement,
  style,
  surface,
}: {
  ariaLabel: string;
  children: ReactNode;
  id: string;
  layoutClassName: string;
  multiSelectable?: boolean;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  panelRef: RefObject<HTMLDivElement | null>;
  placement?: UiAnchoredOverlayPosition["placement"];
  style: CSSProperties;
  surface: UiSelectMenuSurface;
}) {
  return (
    <div
      ref={panelRef}
      aria-label={ariaLabel}
      className={cn(
        "fixed ui-layer-select-menu",
        OVERLAY_SURFACE_CLASS_NAME,
        ANCHORED_OVERLAY_MOTION_CLASS_NAME,
        layoutClassName,
      )}
      data-placement={placement ?? "bottom"}
      data-state="open"
      data-surface={surface}
      id={id}
      role="listbox"
      aria-multiselectable={multiSelectable || undefined}
      onKeyDown={onKeyDown}
      tabIndex={-1}
      style={style}
      {...OPEN_OVERLAY_DATA_ATTRIBUTES}
    >
      {children}
    </div>
  );
}

/** Listbox 选项统一持有原生 button、选中语义和菜单交互底面。 */
export function SelectMenuOptionRow({
  active,
  className,
  ...props
}: SelectMenuOptionRowProps) {
  return (
    <button
      {...props}
      aria-selected={active}
      className={cn(MENU_ITEM_BASE_CLASS_NAME, className)}
      data-active={active ? "true" : undefined}
      role="option"
      type="button"
    />
  );
}
