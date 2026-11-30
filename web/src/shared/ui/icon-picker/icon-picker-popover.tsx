/**
 * INPUT: 图标族、当前值、锚点触发器与选择命令。
 * OUTPUT: 原图标网格与连续随机预览，关闭时提交最后选择并归还焦点。
 * POS: 共享图标选择浮层；不显示无语义的图标数量标题。
 */
"use client";

import { getLoadedHumationAvatars } from "@/shared/lib/humation/humation-avatar-loader";
import { useHumationAvatarsReady } from "@/shared/lib/humation/use-humation-avatars";
import { UiAgentAvatar } from "@/shared/ui/display/avatar";
import { UiButton } from "@/shared/ui/button/button";
import { useI18n } from "@/shared/i18n/i18n-context";
import { ChevronDown } from "lucide-react";
import {
  useCallback,
  useRef,
  useEffect,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { useResettableState } from "@/shared/lib/react/use-resettable-state";
import { isImeKeyboardEvent } from "@/shared/lib/browser/ime-keyboard-event";
import { getTabbableElements } from "@/shared/lib/browser/focus-navigation";
import { focusAfterAnchoredOverlayExit } from "@/shared/ui/overlay/overlay-focus-navigation";
import type { AvatarIconFamily } from "@/lib/avatar";
import { cn } from "@/shared/ui/class-name";
import { useAnchoredOverlayLayer } from "@/shared/ui/overlay/anchored-overlay-layer";
import { resolveAnchoredOverlayPosition } from "@/shared/ui/overlay/anchored-overlay-model";
import { OPEN_OVERLAY_DATA_ATTRIBUTES } from "@/shared/ui/overlay/overlay-contract";
import {
  ANCHORED_OVERLAY_MOTION_CLASS_NAME,
  OVERLAY_SURFACE_CLASS_NAME,
} from "@/shared/ui/overlay/overlay-styles";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { IconPicker } from "./icon-picker";
import type {
  IconPickerColumns,
  IconPickerSize,
} from "./icon-picker-model";

interface IconPickerPopoverProps {
  ariaLabel: string;
  columns?: IconPickerColumns;
  disabled?: boolean;
  iconFamily: AvatarIconFamily;
  iconSize?: IconPickerSize;
  maxIcons: number;
  onSelect: (iconId: string) => void;
  renderTrigger: (isOpen: boolean) => ReactNode;
  startIconId: number;
  triggerAlign?: "center" | "start";
  triggerGap?: "compact" | "default";
  triggerRadius?: "control" | "surface";
  value?: string;
}

interface IconPickerTriggerLabelProps {
  children: ReactNode;
  isOpen: boolean;
  showChevron?: boolean;
}

const ICON_PICKER_POPOVER_HEIGHT = 356;
const ICON_PICKER_POPOVER_WIDTH = 328;
const ICON_PICKER_POPOVER_VIEWPORT_GUTTER = 12;

export function IconPickerPopover({
  ariaLabel,
  columns = 5,
  disabled = false,
  iconFamily,
  iconSize = "lg",
  maxIcons,
  onSelect,
  renderTrigger,
  startIconId,
  triggerAlign = "center",
  triggerGap = "default",
  triggerRadius = "control",
  value,
}: IconPickerPopoverProps) {
  const { t } = useI18n();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useResettableState(false, JSON.stringify([disabled, iconFamily, startIconId, maxIcons, value]));
  // 连续随机只更新草稿，避免个人资料保存期间的禁用状态关闭浮层。
  const pendingAvatarRef = useRef<string | null>(null);
  const [randomAvatar, setRandomAvatar] = useResettableState<string | null>(null, isOpen);
  // 随机组合需要 Humation 素材；只在 Agent 浮层打开时按需加载，就绪前禁用随机动作。
  const humationReady = useHumationAvatarsReady(isOpen && iconFamily === "agent");
  const closePicker = useCallback(() => {
    const selected = pendingAvatarRef.current;
    pendingAvatarRef.current = null;
    setIsOpen(false);
    if (selected && !disabled) onSelect(selected);
  }, [disabled, onSelect, setIsOpen]);

  const estimatePosition = useCallback((anchor: HTMLButtonElement) => (
    resolveAnchoredOverlayPosition({
      anchor,
      estimatedHeight: ICON_PICKER_POPOVER_HEIGHT,
      gap: 8,
      maxHeight: ICON_PICKER_POPOVER_HEIGHT,
      minHeight: 0,
      minWidth: Math.min(
        ICON_PICKER_POPOVER_WIDTH,
        window.innerWidth - ICON_PICKER_POPOVER_VIEWPORT_GUTTER * 2,
      ),
      placement: "auto",
    })
  ), []);
  const {
    overlayId,
    overlayPosition,
    overlayRef,
    overlayStyle,
    portalContainer,
  } = useAnchoredOverlayLayer({
    anchorRef: triggerRef,
    disabled,
    estimatePosition,
    isOpen,
    onClose: closePicker,
  });

  const positioned = overlayPosition !== null;
  useEffect(() => {
    const root = overlayRef.current;
    if (!isOpen || disabled || !positioned || !root) return;
    const choices = getTabbableElements(root);
    (choices.find((choice) => choice.getAttribute("aria-pressed") === "true") ?? choices[0] ?? root).focus({ preventScroll: true });
    const handleTabBoundary = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented || isImeKeyboardEvent(event)) return;
      const currentChoices = getTabbableElements(root);
      const boundary = event.shiftKey ? currentChoices[0] : currentChoices.at(-1);
      if (currentChoices.length && document.activeElement !== boundary && document.activeElement !== root) return;
      event.preventDefault();
      event.stopPropagation();
      closePicker();
      triggerRef.current?.focus();
      focusAfterAnchoredOverlayExit([root], event.shiftKey);
    };
    root.addEventListener("keydown", handleTabBoundary);
    return () => root.removeEventListener("keydown", handleTabBoundary);
  }, [closePicker, disabled, isOpen, overlayRef, positioned]);

  const selectIcon = useCallback((iconId: string) => {
    pendingAvatarRef.current = null;
    onSelect(iconId);
    closePicker();
    triggerRef.current?.focus();
  }, [closePicker, onSelect]);

  return (
    <>
      <button
        ref={triggerRef}
        aria-controls={isOpen ? overlayId : undefined}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={ariaLabel}
        className={cn(
          "group group/icon-picker-trigger relative flex shrink-0 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-(--background) disabled:cursor-not-allowed disabled:opacity-(--disabled-opacity)",
          triggerAlign === "center" ? "items-center" : "items-start",
          triggerGap === "compact" ? "gap-1" : "gap-1.5",
          triggerRadius === "surface" ? "surface-radius-lg" : "radius-control-lg",
        )}
        disabled={disabled}
        onClick={() => {
          if (isOpen) closePicker();
          else {
            pendingAvatarRef.current = null;
            setIsOpen(true);
          }
        }}
        type="button"
      >
        {renderTrigger(isOpen)}
      </button>

      {isOpen && portalContainer ? createPortal(
        <div
          ref={overlayRef}
          aria-label={ariaLabel}
          className={cn(
            "fixed ui-layer-popover overflow-y-auto p-3",
            OVERLAY_SURFACE_CLASS_NAME,
            ANCHORED_OVERLAY_MOTION_CLASS_NAME,
          )}
          data-placement={overlayPosition?.placement ?? "bottom"}
          role="dialog"
          tabIndex={-1}
          style={overlayStyle}
          {...OPEN_OVERLAY_DATA_ATTRIBUTES}
        >
          <div className="mb-3 px-0.5">
            <span className={getUiTypographyClassName({
              role: "sectionTitle",
              tone: "strong",
            })}>
              {ariaLabel}
            </span>
          </div>
          {iconFamily === "agent" && <div className="mb-3 flex items-center gap-3">
            <UiAgentAvatar avatar={randomAvatar ?? value} name="" size="lg" />
            <UiButton className="flex-1" disabled={!humationReady} size="sm" variant="surface" onClick={(event) => {
              const humation = getLoadedHumationAvatars();
              if (!humation) return;
              event.currentTarget.focus({ preventScroll: true });
              const next = humation.getRandomHumationAvatar();
              pendingAvatarRef.current = next;
              setRandomAvatar(next);
            }}>
              {t("common.avatar_randomize")}
            </UiButton>
          </div>}
          <IconPicker
            columns={columns}
            disabled={disabled}
            iconFamily={iconFamily}
            iconSize={iconSize}
            layout="grid"
            maxIcons={maxIcons}
            onSelect={selectIcon}
            showClear={false}
            startIconId={startIconId}
            value={value}
          />
        </div>,
        portalContainer,
      ) : null}
    </>
  );
}

export function IconPickerTriggerLabel({
  children,
  isOpen,
  showChevron = true,
}: IconPickerTriggerLabelProps) {
  return (
    <span
      className={cn(
        "inline-flex min-h-7 items-center gap-1 radius-control-sm px-2 transition-[background,color] group-hover/icon-picker-trigger:bg-(--surface-interactive-hover-background) group-hover/icon-picker-trigger:text-(--text-strong)",
        getUiTypographyClassName({
          role: "metadata",
          tone: "muted",
          weight: "medium",
        }),
      )}
    >
      {children}
      {showChevron ? (
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "h-3 w-3 transition-transform duration-(--motion-duration-fast)",
            isOpen && "rotate-180",
          )}
        />
      ) : null}
    </span>
  );
}
