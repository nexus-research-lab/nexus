// INPUT: 已投影的触发事实（runtime 自唤醒、定时任务或跟进到点、Nexus 交给线程的任务或补充、线程回报）与紧凑/展开阅读布局。
// OUTPUT: 位于 Assistant 阅读轴上的单行触发分隔条：无框图标、触发文案、宿主 run 结局、可截断的任务摘要，时间悬停才显示；
//         主窗口里线程回报的任务标题可点，打开右侧对应任务。
// POS: 非用户输入的 round 起点；替代用户气泡，不提供编辑、重跑或复制动作。
import { AlarmClock, BellRing, Hourglass, Split, SquareCheckBig } from "lucide-react";

import { useConversationPresentation } from "@/features/conversation/shared/conversation-presentation";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { UiTooltip } from "@/shared/ui/overlay/tooltip";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { resolveAssistantMessageLayout } from "../message-reading-layout";
import type { RuntimeWakePresentation } from "./user-message-model";

// 触发来源到图标的完整映射。
const TRIGGER_ICONS = {
  coordinator_message: SquareCheckBig,
  follow_up: Hourglass,
  runtime_wake: BellRing,
  scheduled_task: AlarmClock,
  thread_update: Split,
} as const;

// 触发来源到 DOM 标记的完整映射，供滚动锚点与测试定位。
const TRIGGER_KINDS = {
  coordinator_message: "coordinator-message",
  follow_up: "follow-up",
  runtime_wake: "runtime-wake",
  scheduled_task: "scheduled-task",
  thread_update: "thread-update",
} as const;

interface UserRuntimeWakeTriggerProps {
  compact: boolean;
  presentation: RuntimeWakePresentation;
}

export function UserRuntimeWakeTrigger({ compact, presentation }: UserRuntimeWakeTriggerProps) {
  const { t } = useI18n();
  const { onOpenThread } = useConversationPresentation();
  const openThreadId = onOpenThread && presentation.threadId ? presentation.threadId : null;
  // 复用 Assistant 的外侧节奏与阅读轴，让图标槽与 Agent 头像、正文左缘同列。
  const layout = resolveAssistantMessageLayout(compact);
  const Icon = TRIGGER_ICONS[presentation.source];
  return (
    <div
      className={cn("nexus-chat-message-section w-full", layout.section)}
      data-conversation-round-user-anchor="true"
      data-message-kind={TRIGGER_KINDS[presentation.source]}
    >
      <div className={cn("w-full", layout.inner)}>
        <div className="group flex min-h-6 min-w-0 items-center gap-2" role="note">
          <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-(--icon-muted)" />
          <span className={cn("shrink-0", getUiTypographyClassName({ role: "metadata", tone: "default", weight: "medium" }))}>
            {t(presentation.labelKey)}
          </span>
          {presentation.outcomeKey ? (
            <span
              className={cn("shrink-0", getUiTypographyClassName({ role: "metadata", tone: "soft" }))}
              data-host-run-outcome="true"
            >
              {t(presentation.outcomeKey)}
            </span>
          ) : null}
          {presentation.summary && openThreadId ? (
            <button
              aria-label={`${t("thread.reference_open")}：${presentation.summary}`}
              className={cn(
                "min-w-0 truncate rounded-sm text-left underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--ring)",
                getUiTypographyClassName({ role: "metadata", tone: "muted" }),
              )}
              onClick={() => onOpenThread?.(openThreadId)}
              type="button"
            >
              {presentation.summary}
            </button>
          ) : presentation.summary ? (
            <UiTooltip label={presentation.summary}>
              <span className={cn("min-w-0 truncate", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
                {presentation.summary}
              </span>
            </UiTooltip>
          ) : null}
          {/* 时间与消息动作一样悬停才显示；触屏常显。 */}
          <span className={cn("nexus-chat-meta ml-auto shrink-0 pl-2 transition-opacity duration-(--motion-duration-fast) sm:opacity-0 sm:group-hover:opacity-100 [@media(hover:none)]:opacity-100", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
            {presentation.timestamp}
          </span>
        </div>
      </div>
    </div>
  );
}
