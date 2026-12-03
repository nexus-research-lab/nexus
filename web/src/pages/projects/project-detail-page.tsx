/**
 * INPUT: `/projects/:projectId` 路由参数。
 * OUTPUT: 绑定 projectId 的项目详情页；换项目时整页按 projectId 重挂载。
 * POS: 薄页面入口；详情资源、对话与概览归 features/projects。
 */
import { useParams } from "react-router-dom";

import { ProjectDetailView } from "@/features/projects/detail/project-detail-view";

export function ProjectDetailPage() {
  const { projectId = "" } = useParams();
  return <ProjectDetailView key={projectId} projectId={projectId} />;
}
