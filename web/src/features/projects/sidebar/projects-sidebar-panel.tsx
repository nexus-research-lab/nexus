/**
 * INPUT: 共享项目目录、当前路由与新建入口。
 * OUTPUT: 主侧栏「项目」目录：搜索、新建、未归档项目行（含状态徽标）、读取失败 / 无搜索结果引导；没有项目时只留一行提示，新建走搜索栏的 + 按钮。
 * POS: 项目一级导航的侧栏内容；目录读取归 project-directory-resource，新建复用 ProjectCreateDialog。
 */
import { CircleAlert, CirclePlus, SearchX } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { SIDEBAR_TOUR_ANCHORS } from "@/features/onboarding/tours/sidebar-navigation-tour";
import { useI18n } from "@/shared/i18n/i18n-context";
import { useScrollFade } from "@/shared/lib/react/use-scroll-fade";
import { AppRouteBuilders } from "@/shared/navigation/route-paths";
import { UiSkeleton } from "@/shared/ui/display/skeleton";
import {
  SidebarSearchAction,
  SidebarSearchField,
} from "@/shared/ui/form/sidebar-search-field";
import { UiListRow } from "@/shared/ui/list/list-row";
import { SidebarEmptyGuide } from "@/shared/ui/sidebar/sidebar-empty-guide";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { ProjectCreateDialog } from "../create/project-create-dialog";
import { filterProjects, getWorkDirBaseName } from "../directory/project-display-model";
import {
  refreshProjectDirectory,
  useProjectDirectory,
} from "../directory/project-directory-resource";
import { ProjectStateBadge } from "../directory/project-state-badge";

export const ProjectsSidebarPanelContent = memo(function ProjectsSidebarPanelContent() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { scrollRef, fadeProps } = useScrollFade();
  const directory = useProjectDirectory();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const projects = useMemo(
    () => filterProjects(directory.projects, { includeArchived: false, query }),
    [directory.projects, query],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-tour-anchor={SIDEBAR_TOUR_ANCHORS.projects_list}>
      <SidebarSearchField
        action={(
          <SidebarSearchAction onClick={() => setCreating(true)} title={t("project.create")}>
            <CirclePlus />
          </SidebarSearchAction>
        )}
        label={t("project.search")}
        onChange={setQuery}
        value={query}
      />
      <div
        ref={scrollRef}
        {...fadeProps}
        className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pb-2 pl-2 pr-0.5 overscroll-contain max-[559px]:gap-1 max-[559px]:px-3"
      >
        {!directory.loaded && directory.loading ? (
          <div aria-busy="true" aria-label={t("common.loading")} className="flex flex-col gap-0.5" role="status">
            {Array.from({ length: 3 }, (_, index) => (
              <UiListRow density="sidebarCompact" key={index}>
                <UiSkeleton className="h-3.5 w-28" tone="strong" />
              </UiListRow>
            ))}
          </div>
        ) : directory.error && !directory.loaded ? (
          <SidebarEmptyGuide
            actionLabel={t("sidebar.retry")}
            icon={CircleAlert}
            impact={t("project.directory_failed_impact")}
            onAction={() => void refreshProjectDirectory()}
            title={t("project.directory_failed")}
          />
        ) : projects.length === 0 && query ? (
          <SidebarEmptyGuide
            description={t("project.search_empty")}
            icon={SearchX}
            title={t("project.search_empty_title")}
          />
        ) : projects.length === 0 ? (
          <p className={`px-2 py-1.5 ${getUiTypographyClassName({ role: "caption", tone: "soft" })}`}>
            {t("project.sidebar_empty")}
          </p>
        ) : projects.map((project) => {
          const route = AppRouteBuilders.projectDetail(project.project_id);
          const active = pathname === route;
          return (
            <UiListRow
              active={active}
              activeTone="sidebar"
              className="sidebar-row-divider"
              data-active={active}
              density="sidebarCompact"
              description={project.goal || getWorkDirBaseName(project.work_dir)}
              inactiveTone="muted"
              key={project.project_id}
              onClick={() => navigate(route)}
              subtitleTrailing={<ProjectStateBadge project={project} />}
              title={project.name}
            />
          );
        })}
      </div>
      <ProjectCreateDialog
        onClose={() => setCreating(false)}
        onCreated={(project) => {
          setCreating(false);
          navigate(AppRouteBuilders.projectDetail(project.project_id));
        }}
        open={creating}
      />
    </div>
  );
});
