// INPUT: active macOS private chat registration.
// OUTPUT: companion launcher on the chat navigation rail.
// POS: delegates launch to the signed desktop host.
import { MonitorPlay } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { canLaunchAssist, hasAssistDelegate, launchAssist, subscribeAssist } from "@/lib/desktop-bridge/assist";
import { useI18n } from "@/shared/i18n/i18n-context";

import { SidebarRailAction } from "./sidebar-rail-action";

export function AssistLauncher() {
  const available = useSyncExternalStore(subscribeAssist, canLaunchAssist, () => false);
  return available ? <LaunchButton /> : null;
}

function LaunchButton() {
  const delegated = useSyncExternalStore(subscribeAssist, hasAssistDelegate, () => false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const fail = () => setFailed(true);
    window.addEventListener("nexus-assist-failed", fail);
    return () => window.removeEventListener("nexus-assist-failed", fail);
  }, []);
  const { t } = useI18n();
  return (
    <SidebarRailAction active={false} icon={MonitorPlay} layout="primary"
      label={failed ? t("nav.desktop_assist_failed") : delegated ? t("nav.desktop_assist_delegate") : t("nav.desktop_assist")}
      onClick={() => { setFailed(false); void launchAssist(!delegated).catch(() => setFailed(true)); }}
    />
  );
}
