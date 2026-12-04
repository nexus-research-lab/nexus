/**
 * INPUT: 线程作用域、面板是否可见、受控的打开线程、可选的打开工作区文件回调与线程资源（resident-threads-resource）。
 * OUTPUT: 任务面板：按「待你处理 / 进行中 / 排队中 / 已完成」分组列出任务（标题、状态、最近回复首句、更新时间），
 *         主窗口作用域底部可直接新建任务；点开一条任务在本面板显示任务详情（resident-thread-detail）。
 * POS: 主窗口右侧「任务」标签与项目概览「任务」tab 共用的唯一任务面；打开哪条任务由宿主持有，这里不持久化，
 *      列表就绪后打开的任务已不存在（如持久化的标签指向被清理的任务）时退回列表。
 */
import { ArrowUp, ListChecks, RefreshCw } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import {
  firstReplyLine,
  getThreadErrorKey,
  groupThreads,
} from "@/features/conversation/shared/resident-threads/resident-thread-model";
import {
  startMainResidentThread,
  useResidentThreads,
} from "@/features/conversation/shared/resident-threads/resident-threads-resource";
import { formatRelativeTime } from "@/lib/format/relative-time";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiInput } from "@/shared/ui/form/form-control";
import { UiListRow } from "@/shared/ui/list/list-row";
import { UiListSectionDivider } from "@/shared/ui/list/list-section-divider";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { ThreadScope, ThreadView } from "@/types/conversation/thread";

import { ResidentThreadDetail, ThreadStatusBadge } from "./resident-thread-detail";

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
      description={t(scope.kind === "main" ? "thread.empty_main_description" : "thread.empty_project_description")}
      icon={<ListChecks className="h-5 w-5 text-(--icon-default)" />}
      size="sm"
      state="empty"
      title={t("thread.empty")}
      variant="plain"
    />
  ) : (
    <ThreadList onOpen={onOpenThread} threads={resource.threads} />
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {body}
      {scope.kind === "main" ? <NewTaskInput onStarted={onOpenThread} /> : null}
    </div>
  );
}

function ThreadList({ onOpen, threads }: { onOpen: (threadId: string) => void; threads: readonly ThreadView[] }) {
  const { locale, t } = useI18n();
  return (
    <div className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-3">
      {groupThreads(threads).map((group) => (
        <section aria-label={t(group.labelKey)} className="flex flex-col gap-0.5" key={group.key}>
          <UiListSectionDivider label={t(group.labelKey)} />
          {group.threads.map((thread) => (
            <UiListRow
              density="compact"
              description={firstReplyLine(thread.last_reply)}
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
        </section>
      ))}
    </div>
  );
}

// 用户直接交给后台的一件事：不经主聊，回车即开；标题由服务端取任务第一行。
function NewTaskInput({ onStarted }: { onStarted: (threadId: string) => void }) {
  const { t } = useI18n();
  const [task, setTask] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
  const trimmed = task.trim();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!trimmed || busy) return;
    setBusy(true);
    setErrorKey(null);
    try {
      const created = await startMainResidentThread({ task: trimmed });
      setTask("");
      onStarted(created.thread_id);
    } catch (error) {
      setErrorKey(getThreadErrorKey(error, "thread.start_failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="flex flex-col gap-2 border-t divider-subtle p-3" onSubmit={(event) => void submit(event)}>
      {errorKey ? <UiInlineNotice message={t(errorKey)} tone="danger" /> : null}
      <div className="flex min-w-0 items-center gap-2">
        <UiInput
          aria-label={t("thread.new_task_placeholder")}
          className="min-w-0 flex-1"
          controlSize="sm"
          disabled={busy}
          onChange={(event) => setTask(event.target.value)}
          placeholder={t("thread.new_task_placeholder")}
          value={task}
          variant="surface"
        />
        <UiIconButton
          aria-label={t("thread.new_task_submit")}
          disabled={!trimmed || busy}
          size="sm"
          tooltip={t("thread.new_task_submit")}
          type="submit"
          tone="primary"
          variant="solid"
        >
          <ArrowUp aria-hidden className="h-4 w-4" />
        </UiIconButton>
      </div>
    </form>
  );
}
