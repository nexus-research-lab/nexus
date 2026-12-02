/**
 * INPUT: 宿主更新状态（可用 / 已下载待重启 / 启动中）与当前天空变体。
 * OUTPUT: 目录列底部的单行更新提示条：一小片与品牌栏同源的天空（星点、光晕、云），左侧版本说明，右侧动作胶囊；整条可点。
 * POS: 侧栏唯一的桌面更新入口；无更新或非桌面宿主时不渲染，天空关闭时退回中性底面。
 */
import { CloudDownload, MoonStar } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import type { SidebarSkyVariant } from "@/shared/theme/sidebar-sky-preference";
import { cn } from "@/shared/ui/class-name";

import { SidebarNightSky } from "./sidebar-night-sky";
import type { SidebarDesktopUpdate } from "./use-sidebar-update-version";

export function SidebarUpdateCard({
  skyVariant,
  update,
}: {
  skyVariant: SidebarSkyVariant | null;
  update: SidebarDesktopUpdate;
}) {
  const { t } = useI18n();
  if (!update.state) return null;

  const { ready, version } = update.state;
  const sky = skyVariant !== null;
  const label = ready
    ? t("sidebar.update_card_ready", { version })
    : t("sidebar.update_card_available", { version });
  const action = ready ? t("sidebar.update_card_restart") : t("sidebar.update_card_update");

  return (
    <button
      aria-busy={update.starting || undefined}
      className={cn("sidebar-update-card group", !sky && "sidebar-update-card-plain")}
      data-sky-variant={skyVariant ?? undefined}
      disabled={update.starting}
      onClick={update.start}
      title={label}
      type="button"
    >
      {sky ? (
        <span aria-hidden="true" className="sidebar-update-card-sky">
          <SidebarNightSky align="bottom" variant={skyVariant} />
        </span>
      ) : null}
      <span className="relative flex min-w-0 flex-1 items-center gap-0.5">
        <span aria-hidden="true" className="sidebar-update-card-icon">
          {ready ? <MoonStar className="h-4 w-4" /> : <CloudDownload className="h-4 w-4" />}
        </span>
        <span className="truncate">{label}</span>
      </span>
      <span className="sidebar-update-card-action">
        {update.starting ? t("sidebar.update_card_starting") : action}
      </span>
    </button>
  );
}
