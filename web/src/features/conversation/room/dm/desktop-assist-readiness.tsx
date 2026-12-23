// INPUT: each explicit opening of the desktop assistant.
// OUTPUT: Computer Use installed, enabled and permission-checked, or one recoverable notice.
// POS: runs beside the floating panel, so typing never waits for setup.
import { useEffect, useState } from "react";

import { useComputerUseSettingsController } from "@/hooks/settings/use-computer-use-settings-controller";
import { useI18n } from "@/shared/i18n/i18n-context";
import { FeedbackBannerViewport } from "@/shared/ui/feedback/feedback-banner-viewport";

export default function DesktopAssistReadiness({ openings }: { openings: number }) {
  const { locale, t } = useI18n();
  const { busy, ensureReady, error, status } = useComputerUseSettingsController(locale, { readOnMount: false });
  const [dismissed, setDismissed] = useState(0);
  useEffect(() => { void ensureReady(); }, [ensureReady, openings]);
  if (dismissed === openings) return null;
  const onDismiss = () => setDismissed(openings);
  if (error) {
    return <FeedbackBannerViewport item={{
      tone: "error", title: t("nav.desktop_assist_setup_failed"), impact: t("nav.desktop_assist_setup_impact"),
      action: { label: t("state.retry"), onClick: () => { void ensureReady(); } }, onDismiss,
    }} />;
  }
  return busy && status && !status.installed ? <FeedbackBannerViewport item={{
    tone: "info", title: t("settings.computer_use.working"), message: t("nav.desktop_assist_setup_download"), onDismiss,
  }} /> : null;
}
