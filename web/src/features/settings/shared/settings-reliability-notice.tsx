/**
 * INPUT: 设置子域已投影的 Problem/Impact/Recovery 文案与至多一个安全恢复动作。
 * OUTPUT: 持续、可读、不自动消失的设置恢复提示；成功与失败共用同一卡片几何。
 * POS: Preferences 与 Echo 等设置 CAS 提示的唯一视图；动作资格和对账规则留在各子域。
 */
"use client";

import { UiResourceState, type UiResourceStateAction } from "@/shared/ui/display/resource-state";

import type { SettingsReliabilityFeedback } from "./settings-reliability-feedback";

type SettingsReliabilityDataAttributes = { [key: `data-${string}`]: string };

export function SettingsReliabilityNotice({
  dataAttributes,
  feedback,
  primaryAction,
}: {
  /** 调用方的测试/样式钩子，例如 `data-preferences-reliability`；值固定为当前 tone。 */
  dataAttributes?: SettingsReliabilityDataAttributes;
  feedback: SettingsReliabilityFeedback | null;
  primaryAction?: UiResourceStateAction;
}) {
  if (!feedback) {
    return null;
  }
  if (feedback.tone === "success") {
    return (
      <UiResourceState
        {...dataAttributes}
        className="min-h-0 px-3 py-2.5"
        description={feedback.message}
        size="sm"
        state="success"
        title={feedback.title}
        urgency="polite"
        variant="card"
      />
    );
  }
  return (
    <UiResourceState
      {...dataAttributes}
      className="min-h-0 px-3 py-2.5"
      impact={feedback.impact}
      primaryAction={primaryAction}
      size="sm"
      state="error"
      title={feedback.title}
      tone={feedback.tone === "warning" ? "warning" : "danger"}
      urgency="polite"
      variant="card"
    />
  );
}
