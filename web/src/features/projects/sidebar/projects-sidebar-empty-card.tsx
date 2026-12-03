/**
 * INPUT: 新建项目命令。
 * OUTPUT: 侧栏项目目录为空时的引导卡：项目图标块 + 标题与一句说明，下面一个铺满卡片的「新建项目」主按钮。
 * POS: 项目侧栏空态视图；与聊天 / 联系人侧栏的队友引导卡同一卡片层级，是否展示由侧栏面板判断。
 */
import { FolderClosed, Plus } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton } from "@/shared/ui/button/button";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

export function ProjectsSidebarEmptyCard({ onCreate }: { onCreate: () => void }) {
  const { t } = useI18n();
  const title = t("project.sidebar_empty_title");
  return (
    <section
      aria-label={title}
      className="sidebar-teammate-card surface-radius-md mt-2 flex flex-col gap-2.5 py-2.5 pl-2 pr-[7px]"
    >
      <span className="flex min-w-0 items-center gap-2">
        <span aria-hidden className="project-empty-mark-tile project-empty-mark-tile-front project-sidebar-empty-icon radius-control-md">
          <FolderClosed className="h-4 w-4" strokeWidth={1.75} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className={`truncate ${getUiTypographyClassName({ role: "supporting", tone: "strong", weight: "regular" })}`}>
            {title}
          </span>
          <span className={`truncate ${getUiTypographyClassName({ role: "caption", tone: "soft" })}`}>
            {t("project.sidebar_empty_description")}
          </span>
        </span>
      </span>
      <UiButton className="w-full" onClick={onCreate} size="2xs" tone="primary" variant="solid">
        <Plus aria-hidden className="h-3.5 w-3.5" />
        {t("project.create")}
      </UiButton>
    </section>
  );
}
