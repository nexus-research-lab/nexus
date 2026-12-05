// INPUT: 二元 checked/disabled 状态、可访问名称/说明引用、尺寸与变更命令。
// OUTPUT: 单一原生 button/role=switch 的键盘、指针、禁用与液态玻璃视觉合同。
// POS: Shared Switch primitive；不拥有业务校验、确认弹窗或状态提交。

import { UiTooltip } from "@/shared/ui/overlay/tooltip";
import type { CSSProperties } from "react";

import { cn } from "@/shared/ui/class-name";

import { LiquidGlassFilter } from "./liquid-glass-filter";
import { useGlassSwitchInteraction } from "./use-glass-switch-interaction";
import {
  useLiquidGlassFilterId,
  useSupportsTrueLiquidGlass,
} from "./use-liquid-glass-support";

interface GlassSwitchProps {
  "aria-label": string;
  "aria-describedby"?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
  size?: "xs" | "sm" | "md";
  title?: string;
}

const SOURCE_TRACK_WIDTH = 160;
const SOURCE_TRACK_HEIGHT = 67;
const SOURCE_THUMB_WIDTH = 146;
const SOURCE_THUMB_HEIGHT = 92;
const SOURCE_THUMB_RADIUS = 46;
const SOURCE_THUMB_OFFSET_X = -21.95;
const SOURCE_STATIC_THUMB_TRAVEL_X = 57.9;
const SOURCE_STATIC_THUMB_SCALE = 0.65;
const SOURCE_THUMB_TRAVEL_X = 40.9;
const SOURCE_THUMB_SCALE = 0.9;
const TARGET_TRACK_HEIGHT_BY_SIZE = {
  xs: 18,
  sm: 22,
  md: 28,
} as const;

interface GlassSwitchPresentation {
  dynamicThumbStyle: CSSProperties;
  showFilterResource: boolean;
  staticThumbStyle: CSSProperties;
  thumbHeight: number;
  thumbWidth: number;
  trackStyle: CSSProperties;
}

function getGlassSwitchPresentation({
  canUseTrueGlass,
  checked,
  filterId,
  isPressed,
  isTransitioning,
  size,
}: {
  canUseTrueGlass: boolean;
  checked: boolean;
  filterId: string;
  isPressed: boolean;
  isTransitioning: boolean;
  size: NonNullable<GlassSwitchProps["size"]>;
}): GlassSwitchPresentation {
  const trackHeight = TARGET_TRACK_HEIGHT_BY_SIZE[size];
  const scaleRatio = trackHeight / SOURCE_TRACK_HEIGHT;
  const trackWidth = Math.round(SOURCE_TRACK_WIDTH * scaleRatio);
  const thumbWidth = SOURCE_THUMB_WIDTH * scaleRatio;
  const thumbHeight = SOURCE_THUMB_HEIGHT * scaleRatio;
  const thumbRadius = SOURCE_THUMB_RADIUS * scaleRatio;
  const thumbOffsetX = SOURCE_THUMB_OFFSET_X * scaleRatio;
  const staticThumbTravelX = SOURCE_STATIC_THUMB_TRAVEL_X * scaleRatio;
  const thumbTravelX = SOURCE_THUMB_TRAVEL_X * scaleRatio;
  const showInteractionFilter = canUseTrueGlass && (isPressed || isTransitioning);
  const filterValue = showInteractionFilter ? `url(#${filterId})` : undefined;

  return {
    dynamicThumbStyle: {
      WebkitBackdropFilter: filterValue,
      backdropFilter: filterValue,
      backgroundColor: "rgba(255, 255, 255, 0.098)",
      borderRadius: `${thumbRadius}px`,
      boxShadow: "0 4px 22px rgba(0, 0, 0, 0.1), 2px 7px 24px rgba(0, 0, 0, 0.09) inset, -2px -7px 24px rgba(255, 255, 255, 0.09) inset",
      height: `${thumbHeight}px`,
      marginLeft: `${thumbOffsetX}px`,
      opacity: showInteractionFilter ? 1 : 0,
      top: `${trackHeight / 2}px`,
      transform: `translateX(${checked ? thumbTravelX : 0}px) translateY(-50%) scale(${SOURCE_THUMB_SCALE})`,
      width: `${thumbWidth}px`,
    },
    showFilterResource: canUseTrueGlass,
    staticThumbStyle: {
      backgroundColor: "rgb(255, 255, 255)",
      borderRadius: `${thumbRadius}px`,
      boxShadow: "0 4px 22px rgba(0, 0, 0, 0.1)",
      height: `${thumbHeight}px`,
      marginLeft: `${thumbOffsetX}px`,
      opacity: showInteractionFilter ? 0 : 1,
      top: `${trackHeight / 2}px`,
      transform: `translateX(${checked ? staticThumbTravelX : 0}px) translateY(-50%) scale(${SOURCE_STATIC_THUMB_SCALE})`,
      width: `${thumbWidth}px`,
    },
    thumbHeight,
    thumbWidth,
    trackStyle: {
      backgroundColor: checked ? "var(--brand-action)" : "rgba(198,201,210,0.82)",
      height: `${trackHeight}px`,
      width: `${trackWidth}px`,
    },
  };
}

/** 开关保留专用折射几何，避免通用面板材质抹平 thumb 的曲面和高光。 */
export function GlassSwitch({
  "aria-describedby": ariaDescribedBy,
  "aria-label": ariaLabel,
  checked,
  disabled = false,
  onChange,
  className,
  size = "md",
  title,
}: GlassSwitchProps) {
  const filterId = useLiquidGlassFilterId("glass-switch-thumb");
  const canUseTrueGlass = useSupportsTrueLiquidGlass();
  const interaction = useGlassSwitchInteraction({ checked, disabled, onChange });
  const presentation = getGlassSwitchPresentation({
    canUseTrueGlass,
    checked,
    filterId,
    isPressed: interaction.isPressed,
    isTransitioning: interaction.isTransitioning,
    size,
  });

  return (
    <UiTooltip label={title}><button
      {...interaction.buttonHandlers}
      aria-checked={checked}
      aria-describedby={ariaDescribedBy}
      aria-label={ariaLabel}
      className={cn(
        "relative inline-flex shrink-0 items-center overflow-visible rounded-full transition-[background-color] duration-(--motion-duration-fast) ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-transparent",
        disabled && "cursor-not-allowed opacity-(--disabled-opacity)",
        className,
      )}
      disabled={disabled}
      role="switch"

      type="button"
      style={presentation.trackStyle}
    >
      {presentation.showFilterResource ? (
        <LiquidGlassFilter
          blur={0.2}
          className="pointer-events-none absolute h-0 w-0 overflow-hidden"
          displacementMapUrl="/liquid-glass/displacement-map.png"
          displacementScale={22.26064761799501}
          filterId={filterId}
          height={presentation.thumbHeight}
          saturation={6}
          specularMapUrl="/liquid-glass/specular-map.png"
          width={presentation.thumbWidth}
        />
      ) : null}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute rounded-full transition-[transform,opacity] duration-(--motion-duration-fast) ease-out will-change-transform"
        style={presentation.staticThumbStyle}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute rounded-full transition-[transform,opacity] duration-(--motion-duration-fast) ease-out will-change-transform"
        onTransitionEnd={interaction.onThumbTransitionEnd}
        style={presentation.dynamicThumbStyle}
      />
    </button></UiTooltip>
  );
}
