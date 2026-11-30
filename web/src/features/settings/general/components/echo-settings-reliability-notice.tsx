/**
 * INPUT: Echo Problem/Impact/Recovery 文案与当前可安全执行的领域恢复动作。
 * OUTPUT: 持续可发现、窄屏不截断且不会自动重放 PUT 的设置提示。
 * POS: 主动跟进恢复动作投影；卡片视图复用 settings/shared，不推断保存结果。
 */
"use client";

import { RefreshCw } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { SettingsReliabilityNotice } from "../../shared/settings-reliability-notice";

import type {
  EchoSettingsFeedback,
  EchoSettingsRecoveryControls,
} from "../model/echo-settings-reliability-model";

export function EchoSettingsReliabilityNotice({
  feedback,
  recovery,
}: {
  feedback: EchoSettingsFeedback | null;
  recovery: EchoSettingsRecoveryControls;
}) {
  const { t } = useI18n();
  if (!feedback) {
    return null;
  }
  const success = feedback.tone === "success";
  const primaryAction = success
    ? undefined
    : recovery.canCompare
      ? {
          disabled: recovery.checking,
          label: t("settings.general.echo_reapply"),
          onClick: recovery.reapplyChange,
        }
      : recovery.canCheckLatest
        ? {
            busy: recovery.checking,
            busyLabel: t("settings.general.echo_checking"),
            icon: <RefreshCw className="h-3.5 w-3.5" />,
            label: t("settings.general.echo_check_latest"),
            onClick: recovery.checkLatest,
          }
        : undefined;
  return (
    <SettingsReliabilityNotice
      dataAttributes={{ "data-echo-reliability": feedback.tone }}
      feedback={feedback}
      primaryAction={primaryAction}
    />
  );
}
