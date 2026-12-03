/**
 * INPUT: 协调者 session key 与主智能体的定时任务列表接口。
 * OUTPUT: 「定时」tab：绑定到本项目协调者对话的定时任务（名称、计划、启用状态、下次运行），以及去定时任务页管理的入口（空态时是居中空态的主动作）。
 * POS: 项目概览的只读定时任务面；创建与编辑沿用能力页，这里不复制任务表单。
 */
import { CalendarClock, RefreshCw, SquareArrowOutUpRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { getDefaultAgentId } from "@/config/runtime-options";
import { formatScheduledDatetime, formatScheduledTaskSchedule } from "@/features/capability/scheduled/scheduled-formatters";
import { listScheduledTasksApi } from "@/lib/api/capability/scheduled-task-api";
import { useI18n } from "@/shared/i18n/i18n-context";
import { getIntlLocale } from "@/shared/i18n/locale-settings";
import { AppRouteBuilders } from "@/shared/navigation/route-paths";
import { UiButton } from "@/shared/ui/button/button";
import { UiBadge } from "@/shared/ui/display/badge";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiListRow } from "@/shared/ui/list/list-row";
import type { ScheduledTaskItem } from "@/types/capability/scheduled-task/task";

export function ProjectScheduledTab({ sessionKey }: { sessionKey: string | undefined }) {
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const [tasks, setTasks] = useState<ScheduledTaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const aliveRef = useRef(true);
  const openScheduledPage = () => navigate(AppRouteBuilders.scheduledTasks());

  const reload = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const all = await listScheduledTasksApi({ agent_id: getDefaultAgentId() });
      if (!aliveRef.current) return;
      setTasks(all.filter((task) => (
        sessionKey !== undefined
        && task.session_target.kind === "bound"
        && task.session_target.bound_session_key === sessionKey
      )));
    } catch {
      if (aliveRef.current) setFailed(true);
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [sessionKey]);

  useEffect(() => {
    aliveRef.current = true;
    void reload();
    return () => {
      aliveRef.current = false;
    };
  }, [reload]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 soft-scrollbar">
      {loading ? (
        <UiResourceState size="sm" state="loading" title={t("common.loading")} variant="plain" />
      ) : failed ? (
        <UiResourceState
          impact={t("state.read_failure_impact")}
          primaryAction={{
            icon: <RefreshCw className="h-3.5 w-3.5" />,
            label: t("state.retry"),
            onClick: () => void reload(),
          }}
          size="sm"
          state="error"
          title={t("project.scheduled_failed")}
        />
      ) : tasks.length === 0 ? (
        // 空态整块居中，管理入口作为它的主动作，不再另起一行靠左。
        <UiResourceState
          className="min-h-0 flex-1"
          description={t("project.scheduled_empty_description")}
          icon={<CalendarClock className="h-5 w-5 text-(--icon-default)" />}
          primaryAction={{
            icon: <SquareArrowOutUpRight className="h-3.5 w-3.5" />,
            label: t("project.scheduled_manage"),
            onClick: openScheduledPage,
          }}
          size="sm"
          state="empty"
          title={t("project.scheduled_empty")}
          variant="plain"
        />
      ) : (
        <div className="flex flex-col gap-0.5">
          {tasks.map((task) => (
            <UiListRow
              density="compact"
              description={t("project.scheduled_next_run", {
                schedule: formatScheduledTaskSchedule(task.schedule, t, locale),
                time: formatScheduledDatetime(task.next_run_at, {
                  emptyLabel: t("project.scheduled_no_next_run"),
                  locale: getIntlLocale(locale),
                }),
              })}
              key={task.job_id}
              subtitleTrailing={task.enabled ? null : (
                <UiBadge size="sm">{t("project.scheduled_disabled")}</UiBadge>
              )}
              title={task.name}
            />
          ))}
        </div>
      )}
      {tasks.length > 0 ? (
        <div>
          <UiButton onClick={openScheduledPage} size="sm" variant="ghost">
            <SquareArrowOutUpRight aria-hidden className="h-4 w-4" />
            {t("project.scheduled_manage")}
          </UiButton>
        </div>
      ) : null}
    </div>
  );
}
