/**
 * INPUT: 共享项目目录、当前语言与导航。
 * OUTPUT: `/projects` 管理页：带 Beta 标记的标题，搜索、归档筛选、新建；每行名称、工作目录、目标、最近活动与状态，目录失效行提供「重新指定目录」。
 * POS: 项目列表正文；目录读取归 project-directory-resource，新建与重选目录复用各自弹窗。
 */
import { CircleAlert, FolderSearch, Plus, RefreshCw, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { formatRelativeTime } from "@/lib/format/relative-time";
import { useI18n } from "@/shared/i18n/i18n-context";
import { AppRouteBuilders } from "@/shared/navigation/route-paths";
import { UiButton } from "@/shared/ui/button/button";
import { UiBadge } from "@/shared/ui/display/badge";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiSearchInput } from "@/shared/ui/form/form-control";
import { UiSegmentedControl } from "@/shared/ui/form/segmented-control";
import { WorkspaceContentHeader } from "@/shared/ui/layout/workspace-content-header";
import { WORKSPACE_CONTENT_PAGE_CLASS_NAME } from "@/shared/ui/layout/workspace-content-layout";
import { UiListRow } from "@/shared/ui/list/list-row";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { Project } from "@/types/project/project";

import { ProjectCreateDialog } from "../create/project-create-dialog";
import { filterProjects } from "../directory/project-display-model";
import {
  refreshProjectDirectory,
  useProjectDirectory,
} from "../directory/project-directory-resource";
import { ProjectStateBadge } from "../directory/project-state-badge";
import { ProjectWorkDirRepickDialog } from "../work-dir/project-work-dir-repick-dialog";
import { ProjectsEmptyState } from "./projects-empty-state";

type ProjectListFilter = "current" | "all";

export function ProjectsListView() {
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const directory = useProjectDirectory();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ProjectListFilter>("current");
  const [creating, setCreating] = useState(false);
  const [repickTarget, setRepickTarget] = useState<Project | null>(null);
  const hasArchived = directory.projects.some((project) => project.status === "archived");
  const projects = useMemo(
    () => filterProjects(directory.projects, { includeArchived: filter === "all", query }),
    [directory.projects, filter, query],
  );

  const actions = (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <UiSearchInput
        className="min-w-0 flex-1 sm:w-[240px] sm:flex-none"
        onChange={setQuery}
        placeholder={t("project.search")}
        value={query}
      />
      {hasArchived ? (
        <UiSegmentedControl
          onChange={setFilter}
          options={[
            { label: t("project.filter_current"), value: "current" },
            { label: t("project.filter_all"), value: "all" },
          ]}
          title={t("project.filter_title")}
          value={filter}
        />
      ) : null}
      <UiButton className="shrink-0" onClick={() => setCreating(true)} size="md" variant="outline">
        <Plus aria-hidden className="h-4 w-4" />
        {t("project.create")}
      </UiButton>
    </div>
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="soft-scrollbar scrollbar-stable-gutter min-h-0 flex-1 overflow-y-auto">
        <div className={WORKSPACE_CONTENT_PAGE_CLASS_NAME}>
          <WorkspaceContentHeader
            actions={actions}
            title={(
              <span className="inline-flex items-center gap-2">
                {t("project.title")}
                <UiBadge shape="pill" size="sm">{t("project.beta")}</UiBadge>
              </span>
            )}
          />
          {!directory.loaded && directory.loading ? (
            <UiResourceState state="loading" title={t("common.loading")} variant="plain" />
          ) : directory.error && !directory.loaded ? (
            <UiResourceState
              icon={<CircleAlert className="h-4 w-4 text-(--destructive)" />}
              impact={t("project.directory_failed_impact")}
              primaryAction={{
                icon: <RefreshCw className="h-3.5 w-3.5" />,
                label: t("state.retry"),
                onClick: () => void refreshProjectDirectory(),
              }}
              state="error"
              title={t("project.directory_failed")}
            />
          ) : projects.length === 0 && query ? (
            <UiResourceState
              description={t("project.search_empty")}
              icon={<SearchX className="h-5 w-5 text-(--icon-default)" />}
              state="empty"
              title={t("project.search_empty_title")}
              variant="plain"
            />
          ) : projects.length === 0 ? (
            <ProjectsEmptyState />
          ) : (
            <div className="flex flex-col gap-1">
              {projects.map((project) => (
                <UiListRow
                  description={(
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate">{project.goal || t("project.goal_empty")}</span>
                      <span
                        className={cn("truncate font-mono", getUiTypographyClassName({ role: "caption", tone: "muted" }))}
                        title={project.work_dir}
                      >
                        {project.work_dir}
                      </span>
                    </span>
                  )}
                  key={project.project_id}
                  meta={(
                    <span className={cn("shrink-0", getUiTypographyClassName({ role: "caption", tone: "muted" }))}>
                      {formatRelativeTime(Date.parse(project.updated_at), locale)}
                    </span>
                  )}
                  muted={project.status === "archived"}
                  onClick={() => navigate(AppRouteBuilders.projectDetail(project.project_id))}
                  right={project.work_dir_state === "missing" ? (
                    <UiButton
                      onClick={(event) => {
                        event.stopPropagation();
                        setRepickTarget(project);
                      }}
                      size="sm"
                      variant="outline"
                    >
                      <FolderSearch aria-hidden className="h-4 w-4" />
                      {t("project.work_dir_repick")}
                    </UiButton>
                  ) : null}
                  subtitleTrailing={<ProjectStateBadge project={project} />}
                  title={project.name}
                  variant="outlined"
                />
              ))}
            </div>
          )}
        </div>
      </div>
      <ProjectCreateDialog
        onClose={() => setCreating(false)}
        onCreated={(project) => {
          setCreating(false);
          navigate(AppRouteBuilders.projectDetail(project.project_id));
        }}
        open={creating}
      />
      <ProjectWorkDirRepickDialog
        onClose={() => setRepickTarget(null)}
        onUpdated={() => undefined}
        project={repickTarget}
      />
    </div>
  );
}
