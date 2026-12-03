/**
 * INPUT: 新建项目命令。
 * OUTPUT: 项目列表首次空态：叠放的项目标记、标题、一句说明、唯一主动作「新建项目」与项目包含的三项要点。
 * POS: 项目列表正文的空态视图；只在目录确认为空且没有搜索词时由列表页渲染，不读取数据。
 */
import { Brain, FolderClosed, FolderOpen, Plus, Sparkles } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton } from "@/shared/ui/button/button";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

/** 一个项目由什么组成：工作目录、协调者、项目记忆，与详情页的三块内容一一对应。 */
const PROJECT_POINTS = [
  { icon: FolderOpen, labelKey: "project.empty_point_work_dir" },
  { icon: Sparkles, labelKey: "project.empty_point_coordinator" },
  { icon: Brain, labelKey: "project.empty_point_memory" },
] as const;

export function ProjectsEmptyState({ onCreate }: { onCreate: () => void }) {
  const { t } = useI18n();
  return (
    <section className="flex flex-col items-center px-4 pb-12 pt-[12vh] text-center">
      {/* 三张圆角卡片扇形叠放：后两张向两侧倾斜，最前一张承载项目图标。 */}
      <span aria-hidden className="project-empty-mark">
        <span className="project-empty-mark-tile project-empty-mark-tile-left surface-radius-md" />
        <span className="project-empty-mark-tile project-empty-mark-tile-right surface-radius-md" />
        <span className="project-empty-mark-tile project-empty-mark-tile-front surface-radius-md">
          <FolderClosed className="h-7 w-7" strokeWidth={1.5} />
        </span>
      </span>
      <h2 className={`mt-6 ${getUiTypographyClassName({ role: "objectTitle", tone: "strong" })}`}>
        {t("project.empty_title")}
      </h2>
      <p className={`mt-2 max-w-[360px] ${getUiTypographyClassName({ role: "supporting", tone: "muted" })}`}>
        {t("project.empty_description")}
      </p>
      <UiButton className="mt-6" onClick={onCreate} size="md" tone="primary" variant="solid">
        <Plus aria-hidden className="h-4 w-4" />
        {t("project.create")}
      </UiButton>
      <ul className="mt-10 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
        {PROJECT_POINTS.map(({ icon: Icon, labelKey }) => (
          <li
            className={`flex items-center gap-1.5 ${getUiTypographyClassName({ role: "caption", tone: "soft" })}`}
            key={labelKey}
          >
            <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" />
            {t(labelKey)}
          </li>
        ))}
      </ul>
    </section>
  );
}
