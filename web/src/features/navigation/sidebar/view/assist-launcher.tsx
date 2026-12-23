// INPUT: active macOS private chat registration.
// OUTPUT: the single companion switch on the navigation rail, reflecting whether the panel is shown.
// POS: delegates launch to the signed desktop host.
import { MonitorPlay } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { canLaunchAssist, getAssistPanel, hasAssistDelegate, hideAssist, launchAssist, subscribeAssist } from "@/lib/desktop-bridge/assist";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";

import { SidebarRailAction } from "./sidebar-rail-action";

export function AssistLauncher() {
  const available = useSyncExternalStore(subscribeAssist, canLaunchAssist, () => false);
  return available ? <LaunchButton /> : null;
}

function LaunchButton() {
  const delegated = useSyncExternalStore(subscribeAssist, hasAssistDelegate, () => false);
  const panel = useSyncExternalStore(subscribeAssist, getAssistPanel, () => "closed" as const);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const fail = () => setFailed(true);
    window.addEventListener("nexus-assist-failed", fail);
    return () => window.removeEventListener("nexus-assist-failed", fail);
  }, []);
  const { t } = useI18n();
  const shown = panel === "visible";
  const name = delegated && panel === "closed" ? t("nav.desktop_assist_delegate") : t("nav.desktop_assist");
  const hint = failed ? t("nav.desktop_assist_failed")
    : shown ? t("nav.desktop_assist_hide")
    : panel === "hidden" ? t("nav.desktop_assist_show") : name;
  return (
    <SidebarRailAction active={false} aria-pressed={shown} layout="primary"
      iconContent={<MonitorPlay className={cn("h-[18px] w-[18px]", shown && "text-(--primary)")} />}
      label={failed ? hint : name} title={hint}
      onClick={() => {
        setFailed(false);
        void (shown ? hideAssist() : launchAssist(!delegated)).catch(() => setFailed(true));
      }}
    />
  );
}
