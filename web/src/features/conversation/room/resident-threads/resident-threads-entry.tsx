/**
 * INPUT: 打开任务面板的命令与主窗口任务快照。
 * OUTPUT: 主窗口的「后台任务」入口与任务活动圆点：有任务等你回复亮品牌蓝点，有任务在跑亮成功绿点，都没有时不亮。
 *         入口在 DM Header 尾部；工作台打开时 Header 让出尾部，由工作台顶栏的同一入口或「任务」标签上的圆点接替。
 * POS: 主窗口后台任务的入口与提醒；圆点规则归 resident-thread-model，与侧栏 Nexus 行同读一份快照。
 */
import { ListChecks } from "lucide-react";

import { getThreadsActivity } from "@/features/conversation/shared/resident-threads/resident-thread-model";
import { useResidentThreads } from "@/features/conversation/shared/resident-threads/resident-threads-resource";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import type { ThreadScope } from "@/types/conversation/conversation";

const MAIN_SCOPE: ThreadScope = { kind: "main" };

function useScopedThreadsActivity(scope: ThreadScope = MAIN_SCOPE) {
  return getThreadsActivity(useResidentThreads(scope).threads);
}

export function ResidentThreadsEntry({
  onOpen,
  scope = MAIN_SCOPE,
}: {
  onOpen: () => void;
  scope?: ThreadScope;
}) {
  const { t } = useI18n();
  const activity = useScopedThreadsActivity(scope);
  const label = activity === "waiting"
    ? `${t("thread.open_panel")} · ${t("home.launch.status_waiting")}`
    : activity === "working"
    ? `${t("thread.open_panel")} · ${t("thread.status_working")}`
    : t("thread.open_panel");
  return (
    <UiIconButton aria-label={label} className="relative" onClick={onOpen} size="sm" tooltip={label} variant="ghost">
      <ListChecks aria-hidden="true" className="h-4 w-4" />
      <ActivityDot activity={activity} className="right-1 top-1" />
    </UiIconButton>
  );
}

/** 叠在「任务」标签图标右上角的活动圆点；父元素需 relative。 */
export function ResidentThreadsActivityDot({
  className,
  scope = MAIN_SCOPE,
}: {
  className?: string;
  scope?: ThreadScope;
}) {
  return <ActivityDot activity={useScopedThreadsActivity(scope)} className={className} />;
}

function ActivityDot({ activity, className }: { activity: ReturnType<typeof getThreadsActivity>; className?: string }) {
  if (!activity) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute h-1.5 w-1.5 rounded-full ring-[1.5px] ring-(--background)",
        activity === "waiting" ? "bg-(--primary)" : "bg-(--success)",
        className,
      )}
    />
  );
}
