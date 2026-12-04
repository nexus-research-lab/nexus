/**
 * INPUT: 一条任务的状态。
 * OUTPUT: 任务状态图标：等你回复是品牌蓝半圆，进行中是转动的成功绿圈，有结果是成功绿点圈，其余为中性的空圈 / 虚线圈 / 勾 / 斜线。
 * POS: 任务列表、任务详情顶栏与流内任务卡共用的唯一状态图标；颜色语义与入口圆点一致。
 */
import {
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleSlash,
  Contrast,
  LoaderCircle,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/shared/ui/class-name";
import type { ThreadStatus } from "@/types/conversation/conversation";

const STATUS_ICONS: Record<ThreadStatus, { icon: LucideIcon; className: string }> = {
  done: { className: "text-(--icon-muted)", icon: CircleCheck },
  idle: { className: "text-(--icon-muted)", icon: Circle },
  queued: { className: "text-(--icon-muted)", icon: CircleDashed },
  ready: { className: "text-(--success)", icon: CircleDot },
  stopped: { className: "text-(--icon-muted)", icon: CircleSlash },
  waiting_on_you: { className: "text-(--primary)", icon: Contrast },
  working: { className: "text-(--success) animate-spin motion-reduce:animate-none", icon: LoaderCircle },
};

export function ThreadStatusIcon({ className, status }: { className?: string; status: ThreadStatus }) {
  const { className: tone, icon: Icon } = STATUS_ICONS[status] ?? STATUS_ICONS.idle;
  return <Icon aria-hidden className={cn("h-4 w-4 shrink-0", tone, className)} />;
}
