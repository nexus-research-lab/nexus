/**
 * INPUT: projectId、tab 是否可见，以及线程资源（use-project-threads）。
 * OUTPUT: 「线程」tab：按开线程先后列出线程（状态、标题、最近回复的一行摘要、更新时间）；点开后在本面板里显示线程对话——
 * 顶部是返回、标题、状态与收尾动作（标为完成 / 停止），下面复用项目对话面板（进度条与默认收起的执行过程），排队中的线程只显示说明。
 * POS: 项目概览的线程面；线程由 Nexus（协调者）经工具开出，这里只看、对话与收尾。
 */
import { ArrowLeft, CircleCheck, RefreshCw, Split, Square } from "lucide-react";
import { useState } from "react";

import { formatRelativeTime } from "@/lib/format/relative-time";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiBadge } from "@/shared/ui/display/badge";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiListRow } from "@/shared/ui/list/list-row";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { ProjectThread, ProjectThreadStatus } from "@/types/project/project";

import { getProjectThreadStatusBadge } from "../../directory/project-display-model";
import { ProjectConversationPanel } from "../project-conversation-panel";
import { useProjectThreads } from "./use-project-threads";

interface ProjectThreadsTabProps {
  projectId: string;
  visible: boolean;
}

export function ProjectThreadsTab({ projectId, visible }: ProjectThreadsTabProps) {
  const { t } = useI18n();
  const resource = useProjectThreads(projectId, visible);
  const [openThreadId, setOpenThreadId] = useState<string | null>(null);
  const openThread = resource.threads.find((thread) => thread.thread_id === openThreadId) ?? null;

  if (openThread) {
    return (
      <ThreadView
        busy={resource.busy}
        errorKey={resource.errorKey}
        onBack={() => setOpenThreadId(null)}
        onClose={(outcome) => void resource.close(openThread.thread_id, outcome)}
        thread={openThread}
      />
    );
  }
  if (resource.loading) {
    return <UiResourceState className="min-h-0 flex-1" size="sm" state="loading" title={t("common.loading")} variant="plain" />;
  }
  if (resource.loadFailed) {
    return (
      <UiResourceState
        className="min-h-0 flex-1"
        impact={t("state.read_failure_impact")}
        primaryAction={{
          icon: <RefreshCw className="h-3.5 w-3.5" />,
          label: t("state.retry"),
          onClick: () => void resource.reload(),
        }}
        size="sm"
        state="error"
        title={t("project.threads_failed")}
      />
    );
  }
  if (resource.threads.length === 0) {
    return (
      <UiResourceState
        className="min-h-0 flex-1"
        description={t("project.threads_empty_description")}
        icon={<Split className="h-5 w-5 text-(--icon-default)" />}
        size="sm"
        state="empty"
        title={t("project.threads_empty")}
        variant="plain"
      />
    );
  }
  return (
    <ThreadList onOpen={setOpenThreadId} threads={resource.threads} />
  );
}

function ThreadList({ onOpen, threads }: { onOpen: (threadId: string) => void; threads: readonly ProjectThread[] }) {
  const { locale } = useI18n();
  // 新开的线程在上：用户回来先看到最近的工作。
  const ordered = [...threads].reverse();
  return (
    <div className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-3">
      {ordered.map((thread) => (
        <UiListRow
          density="compact"
          description={firstLine(thread.last_reply)}
          key={thread.thread_id}
          meta={<ThreadStatusBadge status={thread.status} />}
          onClick={() => onOpen(thread.thread_id)}
          subtitleTrailing={(
            <span className={cn("shrink-0", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
              {formatRelativeTime(Date.parse(thread.updated_at), locale, { compact: true })}
            </span>
          )}
          title={thread.title}
        />
      ))}
    </div>
  );
}

interface ThreadViewProps {
  busy: boolean;
  errorKey: ReturnType<typeof useProjectThreads>["errorKey"];
  onBack: () => void;
  onClose: (outcome: "done" | "stopped") => void;
  thread: ProjectThread;
}

function ThreadView({ busy, errorKey, onBack, onClose, thread }: ThreadViewProps) {
  const { t } = useI18n();
  const closed = thread.status === "done" || thread.status === "stopped";
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-w-0 items-center gap-2 border-b divider-subtle px-2 py-1.5">
        <UiIconButton aria-label={t("project.thread_back")} onClick={onBack} size="xs" tooltip={t("project.thread_back")} variant="ghost">
          <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
        </UiIconButton>
        <span className={cn("min-w-0 flex-1 truncate", getUiTypographyClassName({ role: "body", tone: "strong", weight: "medium" }))}>
          {thread.title}
        </span>
        <ThreadStatusBadge status={thread.status} />
        {closed ? null : (
          <>
            {thread.status === "queued" ? null : (
              <UiButton disabled={busy} onClick={() => onClose("done")} size="xs" variant="ghost">
                <CircleCheck aria-hidden className="h-3.5 w-3.5" />
                {t("project.thread_mark_done")}
              </UiButton>
            )}
            <UiButton disabled={busy} onClick={() => onClose("stopped")} size="xs" variant="ghost">
              <Square aria-hidden className="h-3.5 w-3.5" />
              {t("project.thread_stop")}
            </UiButton>
          </>
        )}
      </div>
      {errorKey ? <div className="px-3 pt-2"><UiInlineNotice message={t(errorKey)} tone="danger" /></div> : null}
      {thread.status === "queued" ? (
        <UiResourceState
          className="min-h-0 flex-1"
          description={t("project.thread_queued_description")}
          icon={<Split className="h-5 w-5 text-(--icon-default)" />}
          size="sm"
          state="empty"
          title={t("project.thread_queued_title")}
          variant="plain"
        />
      ) : thread.session_key ? (
        <ProjectConversationPanel sessionKey={thread.session_key} />
      ) : (
        <UiResourceState className="min-h-0 flex-1" size="sm" state="empty" title={t("project.thread_unavailable")} variant="plain" />
      )}
    </div>
  );
}

function ThreadStatusBadge({ status }: { status: ProjectThreadStatus }) {
  const { t } = useI18n();
  const badge = getProjectThreadStatusBadge(status);
  return (
    <UiBadge className="shrink-0" showDot size="sm" tone={badge.tone}>
      {t(badge.labelKey)}
    </UiBadge>
  );
}

// 列表只给最近回复的第一句正文：跳过 Markdown 标题，去掉列表与引用记号。
function firstLine(text: string | undefined): string | undefined {
  const line = text?.split("\n")
    .filter((value) => !value.trim().startsWith("#"))
    .map((value) => value.replace(/^[>*\-\s]+/, "").trim())
    .find(Boolean);
  return line || undefined;
}
