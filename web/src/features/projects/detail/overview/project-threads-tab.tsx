/**
 * INPUT: 无（线程后端尚未落地）。
 * OUTPUT: 「线程」tab 的空态：说明协调者派出的线程会按状态显示在这里。
 * POS: 线程 tab 的占位视图；#439 接入 thread 资源后在此按状态分组渲染。
 */
import { MessagesSquare } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiResourceState } from "@/shared/ui/display/resource-state";

export function ProjectThreadsTab() {
  const { t } = useI18n();
  return (
    <UiResourceState
      className="min-h-0 flex-1"
      description={t("project.threads_empty_description")}
      icon={<MessagesSquare className="h-5 w-5 text-(--icon-default)" />}
      size="sm"
      state="empty"
      title={t("project.threads_empty")}
      variant="plain"
    />
  );
}
