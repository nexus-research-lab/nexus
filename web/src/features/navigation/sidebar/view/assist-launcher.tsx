// INPUT: active macOS private chat registration.
// OUTPUT: companion launcher on the chat navigation rail.
// POS: delegates launch to the signed desktop host.
import { MonitorPlay } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { assistBridge, canLaunchAssist, subscribeAssist } from "@/lib/desktop-bridge/assist";
import { useI18n } from "@/shared/i18n/i18n-context";

import { SidebarRailAction } from "./sidebar-rail-action";

export function AssistLauncher() {
  const available = useSyncExternalStore(subscribeAssist, canLaunchAssist, () => false);
  return available ? <LaunchButton /> : null;
}

function LaunchButton() {
  const [failed, setFailed] = useState(false);
  const { t } = useI18n();
  return (
    <SidebarRailAction active={false} icon={MonitorPlay} layout="primary"
      label={failed ? t("nav.desktop_assist_failed") : t("nav.desktop_assist")}
      onClick={() => { setFailed(false); void assistBridge({ op: "open" }).catch(() => setFailed(true)); }}
    />
  );
}
