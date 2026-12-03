/**
 * INPUT: 权威 Project。
 * OUTPUT: 目录失效 / 暂停 / 已归档的状态徽标；正常进行中不渲染。
 * POS: 项目状态的唯一徽标视图，列表卡片与详情头部共用；侧栏不显示状态。className 只用于与相邻控件对齐高度。
 */
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiBadge } from "@/shared/ui/display/badge";
import type { Project } from "@/types/project/project";

import { getProjectStateBadge } from "./project-display-model";

export function ProjectStateBadge({ className, project }: { className?: string; project: Project }) {
  const { t } = useI18n();
  const badge = getProjectStateBadge(project);
  if (!badge) return null;
  return (
    <UiBadge className={className} showDot size="sm" tone={badge.tone}>
      {t(badge.labelKey)}
    </UiBadge>
  );
}
