/**
 * INPUT: `/projects` 路由。
 * OUTPUT: 项目列表页。
 * POS: 薄页面入口；列表与新建全部归 features/projects。
 */
import { ProjectsListView } from "@/features/projects/list/projects-list-view";

export function ProjectsPage() {
  return <ProjectsListView />;
}
