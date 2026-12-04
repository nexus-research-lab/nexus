/**
 * INPUT: 线程作用域、面板是否可见、受控的打开线程、可选的打开工作区文件回调与线程资源（resident-threads-resource）。
 * OUTPUT: 任务面板：按今天 / 昨天 / 更早列出任务，每行是状态图标、标题与时间，下面一行是状态与最近回复首句；
 *         点开一条任务在本面板显示任务详情（resident-thread-detail）。任务只由 Nexus 开出，这里不新建。
 * POS: 主窗口右侧「任务」标签与项目概览「任务」tab 共用的唯一任务面；打开哪条任务由宿主持有，这里不持久化，
 *      列表就绪后打开的任务已不存在（如持久化的标签指向被清理的任务）时退回列表。
 */
import { ListChecks, RefreshCw } from "lucide-react";
import { useEffect } from "react";

import {
  firstReplyLine,
  getThreadStatusLabelKey,
  groupThreadsByDay,
  isThreadClosed,
} from "@/features/conversation/shared/resident-threads/resident-thread-model";
import { useResidentThreads } from "@/features/conversation/shared/resident-threads/resident-threads-resource";
import { ThreadStatusIcon } from "@/features/conversation/shared/resident-threads/thread-status-icon";
import { formatRelativeTime } from "@/lib/format/relative-time";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiListRow } from "@/shared/ui/list/list-row";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { ThreadScope, ThreadView } from "@/types/conversation/conversation";

import { ResidentThreadDetail } from "./resident-thread-detail";

interface ResidentThreadsPanelProps {
  onOpenThread: (threadId: string | null) => void;
  onOpenWorkspaceFile?: (path: string, workspaceAgentId?: string | null) => void;
  openThreadId: string | null;
  scope: ThreadScope;
  visible: boolean;
}

export function ResidentThreadsPanel({ onOpenThread, onOpenWorkspaceFile, openThreadId, scope, visible }: ResidentThreadsPanelProps) {
  const { t } = useI18n();
  const resource = useResidentThreads(scope, visible);
  const openThread = resource.threads.find((thread) => thread.thread_id === openThreadId) ?? null;
  const staleOpenThread = Boolean(openThreadId) && resource.status === "ready" && !openThread;

  useEffect(() => {
    if (staleOpenThread) onOpenThread(null);
  }, [onOpenThread, staleOpenThread]);

  if (openThread) {
    return (
      <ResidentThreadDetail
        onBack={() => onOpenThread(null)}
        onOpenWorkspaceFile={onOpenWorkspaceFile}
        scope={scope}
        thread={openThread}
      />
    );
  }
  const body = resource.status === "loading" ? (
    <UiResourceState className="min-h-0 flex-1" size="sm" state="loading" title={t("common.loading")} variant="plain" />
  ) : resource.status === "failed" ? (
    <UiResourceState
      className="min-h-0 flex-1"
      impact={t("state.read_failure_impact")}
      primaryAction={{
        icon: <RefreshCw className="h-3.5 w-3.5" />,
        label: t("state.retry"),
        onClick: resource.reload,
      }}
      size="sm"
      state="error"
      title={t("thread.list_failed")}
    />
  ) : resource.threads.length === 0 ? (
    <UiResourceState
      className="min-h-0 flex-1"
      description={t("thread.empty_description")}
      icon={<ListChecks className="h-5 w-5 text-(--icon-default)" />}
      size="sm"
      state="empty"
      title={t("thread.empty")}
      variant="plain"
    />
  ) : (
    <ThreadList onOpen={onOpenThread} threads={resource.threads} />
  );
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">{body}</div>;
}

function ThreadList({ onOpen, threads }: { onOpen: (threadId: string) => void; threads: readonly ThreadView[] }) {
  const { locale, t } = useI18n();
  return (
    <div className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
      {groupThreadsByDay(threads).map((group) => (
        <section aria-label={t(group.labelKey)} className="flex flex-col gap-0.5" key={group.key}>
          <h3 className={cn("px-2 pb-1", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
            {t(group.labelKey)} · {group.threads.length}
          </h3>
          {group.threads.map((thread) => (
            <UiListRow
              className="items-start"
              density="compact"
              description={<ThreadSummary thread={thread} />}
              key={thread.thread_id}
              leading={<ThreadStatusIcon className="mt-0.5" status={thread.status} />}
              meta={(
                <span className={cn("shrink-0", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
                  {formatRelativeTime(Date.parse(thread.updated_at), locale, { compact: true })}
                </span>
              )}
              onClick={() => onOpen(thread.thread_id)}
              title={thread.title}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

// 第二行：未收尾的任务先说状态（等你回复用品牌蓝），再接最近回复的第一句；已完成只留回复。
function ThreadSummary({ thread }: { thread: ThreadView }) {
  const { t } = useI18n();
  const reply = firstReplyLine(thread.last_reply);
  const status = isThreadClosed(thread.status) && reply ? null : t(getThreadStatusLabelKey(thread.status));
  return (
    <>
      {status ? <span className={thread.status === "waiting_on_you" ? "text-(--primary)" : undefined}>{status}</span> : null}
      {status && reply ? " · " : null}
      {reply}
    </>
  );
}
