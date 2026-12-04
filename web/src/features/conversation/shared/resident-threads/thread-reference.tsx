/**
 * INPUT: 一条回复的内容块、对话呈现（能否打开任务）与主窗口任务快照。
 * OUTPUT: 回复尾部的流内任务卡：每个本条回复开出的后台任务一行（↳、实时状态点、标题、状态），可点时打开右侧任务详情。
 * POS: 主窗口里 `start_thread` 工具调用的产品载体；状态以任务快照为准（推送实时更新），快照里还没有时用开出时的状态。
 */
import { CornerDownRight } from "lucide-react";
import { useMemo } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { ContentBlock } from "@/types/conversation/message/content";
import type { ThreadStatus } from "@/types/conversation/thread";

import { useConversationPresentation } from "../conversation-presentation";
import { getThreadStatusBadge } from "./resident-thread-model";
import { useResidentThreads } from "./resident-threads-resource";
import { collectThreadReferences } from "./thread-reference-model";

const MAIN_SCOPE = { kind: "main" } as const;

// 状态点只区分三种语义：等你（品牌蓝）、在跑（成功绿）、其余中性。
const DOT_CLASS: Record<ThreadStatus, string> = {
  done: "bg-(--icon-muted)",
  idle: "bg-(--icon-muted)",
  queued: "bg-(--icon-muted)",
  ready: "bg-(--success)",
  stopped: "bg-(--icon-muted)",
  waiting_on_you: "bg-(--primary)",
  working: "bg-(--success) animate-pulse motion-reduce:animate-none",
};

export function ThreadReferenceList({ className, content }: { className?: string; content: readonly ContentBlock[] }) {
  const { t } = useI18n();
  const { onOpenThread } = useConversationPresentation();
  const references = useMemo(() => collectThreadReferences(content), [content]);
  const { threads } = useResidentThreads(references.length > 0 ? MAIN_SCOPE : null);
  if (references.length === 0) return null;
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5", className)}>
      {references.map((reference) => {
        const live = threads.find((thread) => thread.thread_id === reference.threadId);
        const status = live?.status ?? reference.status;
        const title = live?.title ?? reference.title;
        const statusLabel = t(getThreadStatusBadge(status).labelKey);
        const body = (
          <>
            <CornerDownRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-(--icon-muted)" />
            <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT_CLASS[status])} />
            <span className={cn("min-w-0 truncate", getUiTypographyClassName({ role: "body", tone: "strong" }))}>{title}</span>
            <span className={cn("shrink-0", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>{statusLabel}</span>
          </>
        );
        const rowClass = "flex w-fit max-w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left";
        return onOpenThread ? (
          <button
            aria-label={`${t("thread.reference_open")}：${title}，${statusLabel}`}
            className={cn(rowClass, "hover:bg-(--surface-interactive-hover-background) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--ring)")}
            key={reference.threadId}
            onClick={() => onOpenThread(reference.threadId)}
            type="button"
          >
            {body}
          </button>
        ) : (
          <div aria-label={`${t("thread.reference_label")}：${title}，${statusLabel}`} className={rowClass} key={reference.threadId} role="group">
            {body}
          </div>
        );
      })}
    </div>
  );
}
