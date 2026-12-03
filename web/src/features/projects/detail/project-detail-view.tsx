/**
 * INPUT: 路由 projectId 与导航。
 * OUTPUT: 项目详情页：头部（名称、状态、工作目录、概览开关、设置齿轮）、目录失效 / 暂停 / 归档提示，左侧协调者对话、右侧可开关概览面板，以及设置与重新指定目录弹窗。
 * POS: 项目详情编排层；项目资源归 use-project-detail，对话、概览与设置各自独立。
 */
import { CircleAlert, FolderSearch, PanelRight, RefreshCw, Settings } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useI18n } from "@/shared/i18n/i18n-context";
import { useMediaQuery } from "@/shared/lib/react/use-media-query";
import { AppRouteBuilders } from "@/shared/navigation/route-paths";
import { UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { APP_NARROW_VIEWPORT_MEDIA_QUERY } from "@/shared/ui/layout/home-layout";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { WORKSPACE_HEADER_HEIGHT_CLASS } from "@/shared/ui/workspace/surface/workspace-header-layout";
import type { Project } from "@/types/project/project";

import { ProjectStateBadge } from "../directory/project-state-badge";
import { ProjectSettingsDialog } from "../settings/project-settings-dialog";
import { ProjectWorkDirRepickDialog } from "../work-dir/project-work-dir-repick-dialog";
import { ProjectOverviewPanel } from "./overview/project-overview-panel";
import { ProjectCoordinatorPanel } from "./project-coordinator-panel";
import { useProjectDetail } from "./use-project-detail";

export function ProjectDetailView({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const detail = useProjectDetail(projectId);

  if (!detail.project) {
    return detail.errorKey ? (
      <UiResourceState
        className="min-h-0 flex-1"
        icon={<CircleAlert className="h-4 w-4 text-(--destructive)" />}
        impact={t(detail.errorKey)}
        primaryAction={detail.errorKey === "project.error_not_found" ? {
          label: t("project.back_to_list"),
          onClick: () => navigate(AppRouteBuilders.projects()),
        } : {
          icon: <RefreshCw className="h-3.5 w-3.5" />,
          label: t("state.retry"),
          onClick: () => void detail.reload(),
        }}
        state="error"
        title={t("project.detail_failed")}
      />
    ) : (
      <UiResourceState className="min-h-0 flex-1" state="loading" title={t("common.loading")} variant="plain" />
    );
  }
  return (
    <ProjectDetailLayout
      key={detail.project.project_id}
      onDeleted={() => navigate(AppRouteBuilders.projects(), { replace: true })}
      onUpdated={detail.replace}
      project={detail.project}
    />
  );
}

function ProjectDetailLayout({
  onDeleted,
  onUpdated,
  project,
}: {
  onDeleted: () => void;
  onUpdated: (project: Project) => void;
  project: Project;
}) {
  const { t } = useI18n();
  const narrow = useMediaQuery(APP_NARROW_VIEWPORT_MEDIA_QUERY);
  const [overviewPreference, setOverviewPreference] = useState<boolean | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [repicking, setRepicking] = useState(false);
  // 宽屏默认展开概览，窄屏默认只看对话；用户切换后以用户选择为准。
  const overviewOpen = overviewPreference ?? !narrow;
  const workDirMissing = project.work_dir_state === "missing";
  const notice = workDirMissing
    ? { message: t("project.work_dir_missing_impact"), title: t("project.state_work_dir_missing"), tone: "danger" as const }
    : project.status === "paused"
      ? { message: t("project.paused_notice"), title: t("project.state_paused"), tone: "warning" as const }
      : project.status === "archived"
        ? { message: t("project.archived_notice"), title: t("project.state_archived"), tone: "neutral" as const }
        : null;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header
        className={cn("flex shrink-0 items-center gap-3 px-[var(--workspace-content-gutter)]", WORKSPACE_HEADER_HEIGHT_CLASS)}
        data-desktop-window-drag-region
      >
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className={cn("min-w-0 truncate", getUiTypographyClassName({ role: "objectTitle", tone: "strong" }))}>
              {project.name}
            </h1>
            <ProjectStateBadge project={project} />
          </div>
          <p
            className={cn("truncate font-mono", getUiTypographyClassName({ role: "caption", tone: "muted" }))}
            title={project.work_dir}
          >
            {project.work_dir}
          </p>
        </div>
        <UiIconButton
          aria-label={t(overviewOpen ? "project.overview_close" : "project.overview_open")}
          aria-pressed={overviewOpen}
          onClick={() => setOverviewPreference(!overviewOpen)}
          size="sm"
          tooltip={t(overviewOpen ? "project.overview_close" : "project.overview_open")}
          variant="ghost"
        >
          <PanelRight aria-hidden className="h-4 w-4" />
        </UiIconButton>
        <UiIconButton
          aria-label={t("project.settings_title")}
          onClick={() => setSettingsOpen(true)}
          size="sm"
          tooltip={t("project.settings_title")}
          variant="ghost"
        >
          <Settings aria-hidden className="h-4 w-4" />
        </UiIconButton>
      </header>
      {notice ? (
        <div className="shrink-0 px-[var(--workspace-content-gutter)] pb-2">
          <UiInlineNotice
            action={workDirMissing ? {
              icon: <FolderSearch className="h-3.5 w-3.5" />,
              label: t("project.work_dir_repick"),
              onClick: () => setRepicking(true),
            } : undefined}
            message={notice.message}
            title={notice.title}
            tone={notice.tone}
          />
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        {narrow && overviewOpen ? null : (
          <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={t("project.coordinator_title")}>
            <ProjectCoordinatorPanel sessionKey={project.coordinator_session_key} />
          </section>
        )}
        {overviewOpen ? (
          <div className={cn(
            "flex min-h-0 flex-col",
            narrow ? "flex-1" : "w-[min(420px,40%)] shrink-0 border-l border-(--divider-subtle-color)",
          )}>
            <ProjectOverviewPanel onRepickWorkDir={() => setRepicking(true)} project={project} />
          </div>
        ) : null}
      </div>
      <ProjectSettingsDialog
        onClose={() => setSettingsOpen(false)}
        onDeleted={onDeleted}
        onRepickWorkDir={() => {
          setSettingsOpen(false);
          setRepicking(true);
        }}
        onUpdated={onUpdated}
        open={settingsOpen}
        project={project}
      />
      <ProjectWorkDirRepickDialog
        onClose={() => setRepicking(false)}
        onUpdated={onUpdated}
        project={repicking ? project : null}
      />
    </div>
  );
}
