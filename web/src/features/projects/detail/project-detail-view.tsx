/**
 * INPUT: 路由 projectId 与导航。
 * OUTPUT: 项目详情页：左列是共享 Workspace Header（项目图标、名称、状态、设置齿轮、概览开关）、目录失效 / 暂停 / 归档提示与协调者对话；
 * 右列是与聊天工作台同构的整高概览面板（同一分隔条、宽度偏好与展开档位，顶栏与左列 Header 同行）；以及设置与重新指定目录弹窗。
 * POS: 项目详情编排层；项目资源归 use-project-detail，对话、概览与设置各自独立；右栏几何复用 Room 的 RoomSidePanelContainer，不另造宽度规则。
 */
import { CircleAlert, FolderSearch, PanelRight, RefreshCw, Settings } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { RoomSidePanelContainer } from "@/features/conversation/room/surface/layout/room-side-panel-container";
import { WorkspaceFileScopeProvider } from "@/hooks/agent/workspace-file-scope";
import { useI18n } from "@/shared/i18n/i18n-context";
import { useMediaQuery } from "@/shared/lib/react/dom-hooks";
import { AppRouteBuilders } from "@/shared/navigation/route-paths";
import { UiIconButton } from "@/shared/ui/button/button";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import {
  APP_NARROW_VIEWPORT_MEDIA_QUERY,
  HOME_SIDE_PANEL_EXPANDED_WIDTH_PERCENT,
} from "@/shared/ui/layout/layout-constants";
import { WorkspaceSurfaceHeader } from "@/shared/ui/workspace/surface/workspace-surface-header";
import { useWorkbenchStore } from "@/store/workbench";
import type { Project } from "@/types/project/project";

import { ProjectAvatar } from "../directory/project-avatar";
import { ProjectStateBadge } from "../directory/project-state-badge";
import { ProjectSettingsDialog, type ProjectSettingsSection } from "../settings/project-settings-dialog";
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
  // 右栏宽度与聊天工作台共用一份用户偏好：两处右栏是同一种面板，拖过一次两边一致。
  const widthPercent = useWorkbenchStore((state) => state.widthPercent);
  const setWidthPercent = useWorkbenchStore((state) => state.setWidthPercent);
  const [overviewPreference, setOverviewPreference] = useState<boolean | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [settingsSection, setSettingsSection] = useState<ProjectSettingsSection | null>(null);
  const [repicking, setRepicking] = useState(false);
  const [requestedFile, setRequestedFile] = useState<{ path: string; token: number } | null>(null);
  const fileScope = useMemo(
    () => ({ kind: "project" as const, projectId: project.project_id }),
    [project.project_id],
  );
  const handleOpenWorkDirFile = useCallback((rawPath: string) => {
    const normalizedWorkDir = project.work_dir.replace(/\\/g, "/").replace(/\/+$/, "");
    let nextPath = rawPath.trim().replace(/\\/g, "/");
    if (normalizedWorkDir && nextPath.startsWith(`${normalizedWorkDir}/`)) {
      nextPath = nextPath.slice(normalizedWorkDir.length + 1);
    }
    nextPath = nextPath.replace(/^\/+/, "");
    if (!nextPath) return;
    setOverviewPreference(true);
    setRequestedFile((current) => ({ path: nextPath, token: (current?.token ?? 0) + 1 }));
  }, [project.work_dir]);
  // 宽屏默认展开概览，窄屏默认只看对话；用户切换后以用户选择为准。
  const overviewOpen = overviewPreference ?? !narrow;
  const workDirMissing = project.work_dir_state === "missing";
  const notice = workDirMissing
    ? { message: t("project.work_dir_missing_impact"), title: t("project.state_work_dir_missing"), tone: "danger" as const }
    : project.status === "paused"
      ? { message: t("project.paused_notice"), title: t("team.agent_paused"), tone: "warning" as const }
      : project.status === "archived"
        ? { message: t("project.archived_notice"), title: t("project.state_archived"), tone: "neutral" as const }
        : null;
  const overview = (
    <ProjectOverviewPanel
      expanded={expanded}
      narrow={narrow}
      onClose={() => setOverviewPreference(false)}
      onEditInstructions={() => setSettingsSection("memory")}
      onOpenWorkspaceFile={handleOpenWorkDirFile}
      onRepickWorkDir={() => setRepicking(true)}
      onToggleExpand={() => setExpanded((value) => !value)}
      project={project}
      requestedFile={requestedFile}
    />
  );

  return (
    <WorkspaceFileScopeProvider scope={fileScope}>
    <div className="flex min-h-0 min-w-0 flex-1 bg-(--surface-canvas-background)">
      {narrow && overviewOpen ? null : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <WorkspaceSurfaceHeader
            leading={<ProjectAvatar bare name={project.name} size="2xs" />}
            title={project.name}
            trailing={(
              <>
                <ProjectStateBadge project={project} />
                <UiIconButton
                  aria-label={t("project.settings_title")}
                  onClick={() => setSettingsSection("general")}
                  size="sm"
                  tooltip={t("project.settings_title")}
                  variant="ghost"
                >
                  <Settings aria-hidden className="h-4 w-4" />
                </UiIconButton>
                {/* 概览打开后开关由概览顶栏右上角接管，与聊天工作台一致。 */}
                {overviewOpen ? null : (
                  <UiIconButton
                    aria-label={t("project.overview_open")}
                    onClick={() => setOverviewPreference(true)}
                    size="sm"
                    tooltip={t("project.overview_open")}
                    variant="ghost"
                  >
                    <PanelRight aria-hidden className="h-4 w-4" />
                  </UiIconButton>
                )}
              </>
            )}
          />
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
          <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={t("project.coordinator_title")}>
            <ProjectCoordinatorPanel onOpenWorkspaceFile={handleOpenWorkDirFile} project={project} />
          </section>
        </div>
      )}
      {!overviewOpen ? null : narrow ? (
        <section aria-label={t("project.overview_title")} className="flex min-h-0 min-w-0 flex-1 flex-col">
          {overview}
        </section>
      ) : (
        <RoomSidePanelContainer
          ariaLabel={t("project.overview_title")}
          kind={expanded ? "auxiliary-expanded" : "auxiliary"}
          onSidePanelWidthChange={setWidthPercent}
          sidePanelWidthPercent={expanded ? HOME_SIDE_PANEL_EXPANDED_WIDTH_PERCENT : widthPercent}
        >
          {overview}
        </RoomSidePanelContainer>
      )}
      <ProjectSettingsDialog
        initialSection={settingsSection ?? undefined}
        onClose={() => setSettingsSection(null)}
        onDeleted={onDeleted}
        onRepickWorkDir={() => {
          setSettingsSection(null);
          setRepicking(true);
        }}
        onUpdated={onUpdated}
        open={settingsSection !== null}
        project={project}
      />
      <ProjectWorkDirRepickDialog
        onClose={() => setRepicking(false)}
        onUpdated={onUpdated}
        project={repicking ? project : null}
      />
    </div>
    </WorkspaceFileScopeProvider>
  );
}
