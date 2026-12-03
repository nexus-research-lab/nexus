// INPUT: 稳定资源种子、共享尺寸、填充 / 线条色调、瞬时运行状态与标准 span 属性。
// OUTPUT: 确定性数学曲线或 Humation 头像，并统一投影视觉尺寸、圆角和运行态外环；line 色调只画彩色线条，不带底色、边框与阴影，底色由消费者决定。
// POS: 稳定种子头像的唯一 DOM/视觉 owner；业务层只传身份和语义状态。

"use client";

import { UiTooltip } from "@/shared/ui/overlay/tooltip";
import { type HTMLAttributes, useMemo } from "react";

import {
  createSeededHumationAvatarId,
  resolveHumationAvatarSrc,
} from "@/shared/lib/humation/humation-avatar-loader";
import { useHumationAvatarsReady } from "@/shared/lib/humation/use-humation-avatars";
import { getSeededAvatarAppearance } from "@/shared/lib/seeded-avatar";
import { cn } from "@/shared/ui/class-name";

type UiSeededAvatarSize = "2xs" | "xs" | "sm" | "md" | "lg";
type UiSeededAvatarState = "default" | "running";
type UiSeededAvatarTone = "filled" | "line";

interface UiSeededAvatarProps extends HTMLAttributes<HTMLSpanElement> {
  seed: string;
  variant?: "curve" | "humation";
  size?: UiSeededAvatarSize;
  state?: UiSeededAvatarState;
  /** 只对 curve 生效：filled 是彩色底 + 深色线条，line 是透明底 + 彩色线条。 */
  tone?: UiSeededAvatarTone;
}

const SEEDED_AVATAR_SIZE_CLASS_NAME: Readonly<
  Record<UiSeededAvatarSize, string>
> = {
  "2xs": "h-6 w-6",
  xs: "h-8 w-8",
  sm: "h-9 w-9",
  md: "h-10 w-10",
  lg: "h-12 w-12",
};

const SEEDED_AVATAR_RADIUS_CLASS_NAME: Readonly<
  Record<UiSeededAvatarSize, string>
> = {
  "2xs": "radius-control-xs",
  xs: "radius-control-sm",
  sm: "radius-control-sm",
  md: "radius-control-md",
  lg: "radius-control-lg",
};

const SEEDED_AVATAR_STATE_CLASS_NAME: Readonly<
  Record<UiSeededAvatarState, string>
> = {
  default: "",
  running:
    "ring-1 ring-[color:var(--status-running-soft-border)] ring-offset-1 ring-offset-(--background)",
};

export function UiSeededAvatar({
  className,
  seed,
  variant = "curve",
  size = "md",
  state = "default",
  style,
  tone = "filled",
  title,
  ...props
}: UiSeededAvatarProps) {
  const appearance = useMemo(
    () => variant === "curve" ? getSeededAvatarAppearance(seed) : null,
    [seed, variant],
  );

  // Humation 素材按需加载；就绪前保持同尺寸空壳，就绪后同步解析。
  const humationReady = useHumationAvatarsReady(variant === "humation");
  const imageSrc = useMemo(
    () => variant === "humation" && humationReady
      ? resolveHumationAvatarSrc(createSeededHumationAvatarId(seed)) ?? undefined
      : undefined,
    [humationReady, seed, variant],
  );

  const line = tone === "line" && variant === "curve";
  const content = (
    <span
      {...props}
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden",
        line ? null : "border border-(--surface-avatar-border) shadow-(--surface-avatar-shadow)",
        SEEDED_AVATAR_SIZE_CLASS_NAME[size],
        SEEDED_AVATAR_RADIUS_CLASS_NAME[size],
        SEEDED_AVATAR_STATE_CLASS_NAME[state],
        className,
      )}
      style={{
        backgroundColor: line ? undefined : appearance?.backgroundColor,
        color: line ? appearance?.lineColor : appearance?.foregroundColor,
        ...style,
      }}
    >
      {imageSrc ? (
        <img alt="" className="block h-full w-full" src={imageSrc} />
      ) : (
        <svg aria-hidden="true" className="block h-full w-full" fill="none" viewBox="0 0 100 100">
          <path
            d={appearance?.pathData}
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={line ? "3.25" : "3.75"}
          />
        </svg>
      )}
    </span>
  );
  return title ? <UiTooltip label={title}>{content}</UiTooltip> : content;
}
