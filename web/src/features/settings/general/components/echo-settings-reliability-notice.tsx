/**
 * INPUT: Echo Problem/Impact/Recovery 文案与当前可安全执行的领域恢复动作。
 * OUTPUT: 持续可发现、窄屏不截断且不会自动重放 PUT 的设置提示。
 * POS: 主动跟进恢复动作投影；卡片视图复用 UiReliabilityNotice，不推断保存结果。
 */
"use client";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiReliabilityNotice } from "@/shared/ui/feedback/reliability-notice";

import type { EchoSettingsFeedback, EchoSettingsRecoveryControls } from "../model/echo-settings-reliability-model";

export function EchoSettingsReliabilityNotice({
  feedback,
  recovery,
}: {
  feedback: EchoSettingsFeedback | null;
  recovery: EchoSettingsRecoveryControls;
}) {
  const { t } = useI18n();
  if (!feedback) return null;
  const isError = feedback.tone !== "success";
  return (
    <UiReliabilityNotice
      dataAttributes={{ "data-echo-reliability": feedback.tone }}
      description={isError ? undefined : feedback.message}
      impact={isError ? feedback.impact : undefined}
      primaryAction={isError && recovery.canCompare
        ? { disabled: recovery.checking, label: t("settings.general.echo_reapply"), onClick: recovery.reapplyChange }
        : undefined}
      refreshAction={isError && !recovery.canCompare && recovery.canCheckLatest
        ? {
            busy: recovery.checking, busyLabel: t("settings.general.echo_checking"),
            label: t("settings.general.echo_check_latest"), onClick: recovery.checkLatest,
          }
        : undefined}
      title={feedback.title}
      tone={feedback.tone}
      urgency="polite"
    />
  );
}
