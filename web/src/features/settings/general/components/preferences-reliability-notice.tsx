/**
 * INPUT: Preferences 失败的 Problem/Impact/Recovery 文案和已确认安全的对账动作。
 * OUTPUT: 持续、可读、不自动消失的设置恢复提示。
 * POS: Preferences 恢复动作投影；卡片视图复用 UiReliabilityNotice，不推断结果或自动重放 PATCH。
 */
"use client";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiReliabilityNotice } from "@/shared/ui/feedback/reliability-notice";

import type { PreferenceFeedback, PreferenceRecoveryControls } from "../model/settings-preferences-model";

export function PreferencesReliabilityNotice({
  feedback,
  recovery,
}: {
  feedback: PreferenceFeedback | null;
  recovery?: PreferenceRecoveryControls;
}) {
  const { t } = useI18n();
  if (!feedback) return null;
  const activeRecovery = feedback.tone !== "success" ? recovery : undefined;
  const primaryAction = activeRecovery && !activeRecovery.canRepairProjection && activeRecovery.canCompare
    ? { disabled: activeRecovery.checking, label: t("settings.general.preferences_reapply_draft"), onClick: activeRecovery.reapplyDraft }
    : undefined;
  const refreshAction = activeRecovery && !primaryAction
    ? activeRecovery.canRepairProjection
      ? {
          busy: activeRecovery.repairing, busyLabel: t("settings.general.preferences_repairing_projection"),
          disabled: activeRecovery.checking, label: t("settings.general.preferences_repair_projection"),
          onClick: activeRecovery.repairProjection,
        }
      : {
          busy: activeRecovery.checking, busyLabel: t("settings.general.echo_checking"),
          label: t("settings.providers.ccswitch_refresh_settings"), onClick: activeRecovery.checkLatest,
        }
    : undefined;
  return (
    <UiReliabilityNotice
      dataAttributes={{ "data-preferences-reliability": feedback.tone }}
      description={feedback.tone === "success" ? feedback.message : undefined}
      impact={feedback.tone === "success" ? undefined : feedback.impact}
      primaryAction={primaryAction}
      refreshAction={refreshAction}
      title={feedback.title}
      tone={feedback.tone}
      urgency="polite"
    />
  );
}
