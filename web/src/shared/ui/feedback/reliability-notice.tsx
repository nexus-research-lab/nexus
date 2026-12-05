/**
 * INPUT: 已由业务投影的可靠性状态（成功/告警/错误/决策）、文案与可选安全恢复动作。
 * OUTPUT: 统一卡片几何与无自动消失语义的可靠性提示（基于 UiResourceState）。
 * POS: 跨特性共享的可靠性卡片视图；不解释失败原因、不推断结果或触发自动重试。
 */
"use client";

import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";

import { cn } from "@/shared/ui/class-name";
import {
  UiResourceState,
  type UiResourceStateAction,
} from "@/shared/ui/display/resource-state";

export type ReliabilityNoticeDataAttributes = {
  [key: `data-${string}`]: string | undefined;
};

export interface ReliabilityRefreshAction {
  busy?: boolean;
  busyLabel?: string;
  disabled?: boolean;
  label: string;
  onClick: () => void;
}

export interface UiReliabilityNoticeProps {
  "aria-label"?: string;
  className?: string;
  dataAttributes?: ReliabilityNoticeDataAttributes;
  description?: ReactNode;
  impact?: ReactNode;
  nextStep?: ReactNode;
  primaryAction?: UiResourceStateAction;
  /** 标准只读刷新动作快捷槽位（自动附带 RefreshCw 图标）；与 primaryAction 二选一。 */
  refreshAction?: ReliabilityRefreshAction;
  secondaryAction?: UiResourceStateAction;
  state?: "decision" | "error" | "success";
  title: ReactNode;
  tone?: "danger" | "error" | "info" | "success" | "warning";
  urgency?: "assertive" | "polite";
}

export function UiReliabilityNotice({
  "aria-label": ariaLabel,
  className,
  dataAttributes,
  description,
  impact,
  nextStep,
  primaryAction,
  refreshAction,
  secondaryAction,
  state,
  title,
  tone = "warning",
  urgency,
}: UiReliabilityNoticeProps) {
  const isSuccess = state === "success" || tone === "success" || tone === "info";
  const resolvedState = state ?? (isSuccess ? "success" : "error");
  const resolvedTone = tone === "danger" || tone === "error" ? "danger" : "warning";
  const resolvedPrimaryAction: UiResourceStateAction | undefined = primaryAction ?? (
    refreshAction
      ? { ...refreshAction, icon: <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" /> }
      : undefined
  );
  const shared = {
    ...dataAttributes,
    "aria-label": ariaLabel,
    className: cn("min-h-0 px-3 py-2.5", className),
    impact,
    nextStep,
    size: "sm" as const,
    title,
    urgency,
    variant: "card" as const,
  };

  if (resolvedState === "success") {
    return <UiResourceState {...shared} description={description} primaryAction={resolvedPrimaryAction} state="success" />;
  }
  if (resolvedState === "decision" && resolvedPrimaryAction && secondaryAction) {
    return <UiResourceState {...shared} primaryAction={resolvedPrimaryAction} secondaryAction={secondaryAction} state="decision" tone="warning" />;
  }
  return <UiResourceState {...shared} primaryAction={resolvedPrimaryAction} state="error" tone={resolvedTone} />;
}
