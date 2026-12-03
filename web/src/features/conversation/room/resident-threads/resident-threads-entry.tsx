/**
 * INPUT: 打开任务面板的命令与主窗口任务快照。
 * OUTPUT: 主窗口顶栏的「后台任务」入口；有任务等你回复时亮品牌蓝圆点，有任务在跑时亮成功绿圆点，都没有时不亮。
 * POS: 主窗口 DM Header 尾部动作；圆点规则归 resident-thread-model，与侧栏 Nexus 行同读一份快照。
 */
import { ListChecks } from "lucide-react";

import { getThreadsActivity } from "@/features/conversation/shared/resident-threads/resident-thread-model";
import { useResidentThreads } from "@/features/conversation/shared/resident-threads/resident-threads-resource";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";

const MAIN_SCOPE = { kind: "main" } as const;

export function ResidentThreadsEntry({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  const { threads } = useResidentThreads(MAIN_SCOPE);
  const activity = getThreadsActivity(threads);
  const label = activity === "waiting"
    ? `${t("thread.open_panel")} · ${t("thread.status_waiting_on_you")}`
    : activity === "working"
    ? `${t("thread.open_panel")} · ${t("thread.status_working")}`
    : t("thread.open_panel");
  return (
    <UiIconButton aria-label={label} className="relative" onClick={onOpen} size="sm" tooltip={label} variant="ghost">
      <ListChecks aria-hidden="true" className="h-4 w-4" />
      {activity ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-full ring-[1.5px] ring-(--background)",
            activity === "waiting" ? "bg-(--primary)" : "bg-(--success)",
          )}
        />
      ) : null}
    </UiIconButton>
  );
}
