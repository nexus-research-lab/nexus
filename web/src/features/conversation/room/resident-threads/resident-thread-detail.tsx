/**
 * INPUT: 线程作用域、一条任务视图、返回命令与可选的打开工作区文件回调（交付文件卡的「预览」）。
 * OUTPUT: 任务详情：顶行是返回、状态图标、标题、状态文字与收尾图标动作（标为完成 / 停止），下面是该任务的对话
 *         （独立输入框，可追问、补充与原位审批）；排队中的任务只显示排队说明。
 * POS: 任务面板的详情面；对话复用主智能体常驻对话面板，主窗口与项目的任务同用个人助理呈现（保留执行过程），转发标注按作用域区分。
 */
import { ArrowLeft, CircleCheck, ListChecks, Square } from "lucide-react";
import { useState } from "react";

import { MainAgentSessionPanel } from "@/features/conversation/room/dm/main-agent-session-panel";
import {
  getThreadErrorKey,
  getThreadStatusLabelKey,
  isThreadClosed,
} from "@/features/conversation/shared/resident-threads/resident-thread-model";
import { closeResidentThread } from "@/features/conversation/shared/resident-threads/resident-threads-resource";
import { ThreadStatusIcon } from "@/features/conversation/shared/resident-threads/thread-status-icon";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { ThreadOutcome, ThreadScope, ThreadView } from "@/types/conversation/conversation";

interface ResidentThreadDetailProps {
  onBack: () => void;
  onOpenWorkspaceFile?: (path: string, workspaceAgentId?: string | null) => void;
  scope: ThreadScope;
  thread: ThreadView;
}

export function ResidentThreadDetail({ onBack, onOpenWorkspaceFile, scope, thread }: ResidentThreadDetailProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
  const closed = isThreadClosed(thread.status);

  const close = async (outcome: ThreadOutcome) => {
    setBusy(true);
    setErrorKey(null);
    try {
      await closeResidentThread(scope, thread.thread_id, outcome);
    } catch (error) {
      setErrorKey(getThreadErrorKey(error, "thread.close_failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-w-0 items-center gap-2 border-b divider-subtle px-2 py-1.5">
        <UiIconButton aria-label={t("thread.back")} onClick={onBack} size="xs" tooltip={t("thread.back")} variant="ghost">
          <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
        </UiIconButton>
        <ThreadStatusIcon status={thread.status} />
        <span className={cn("min-w-0 flex-1 truncate", getUiTypographyClassName({ role: "body", tone: "strong", weight: "medium" }))}>
          {thread.title}
        </span>
        <span className={cn("shrink-0", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
          {t(getThreadStatusLabelKey(thread.status))}
        </span>
        {closed ? null : (
          <>
            {thread.status === "queued" ? null : (
              <UiIconButton
                aria-label={t("thread.mark_done")}
                disabled={busy}
                onClick={() => void close("done")}
                size="xs"
                tooltip={t("thread.mark_done")}
                variant="ghost"
              >
                <CircleCheck aria-hidden className="h-3.5 w-3.5" />
              </UiIconButton>
            )}
            <UiIconButton
              aria-label={t("thread.stop")}
              disabled={busy}
              onClick={() => void close("stopped")}
              size="xs"
              tooltip={t("thread.stop")}
              variant="ghost"
            >
              <Square aria-hidden className="h-3.5 w-3.5" />
            </UiIconButton>
          </>
        )}
      </div>
      {errorKey ? <div className="px-3 pt-2"><UiInlineNotice message={t(errorKey)} tone="danger" /></div> : null}
      {thread.status === "queued" ? (
        <UiResourceState
          className="min-h-0 flex-1"
          description={t("thread.queued_description")}
          icon={<ListChecks className="h-5 w-5 text-(--icon-default)" />}
          size="sm"
          state="empty"
          title={t("thread.queued_title")}
          variant="plain"
        />
      ) : thread.session_key ? (
        <MainAgentSessionPanel
          onOpenWorkspaceFile={onOpenWorkspaceFile}
          personal
          sessionKey={thread.session_key}
          threadScope={scope}
        />
      ) : (
        <UiResourceState className="min-h-0 flex-1" size="sm" state="empty" title={t("thread.unavailable")} variant="plain" />
      )}
    </div>
  );
}
