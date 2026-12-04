/**
 * INPUT: 面板是否可见、打开工作区文件回调与交付列表资源（deliverables-resource）。
 * OUTPUT: 「产出」面板：主窗口与其后台任务交付过的文件，最近的在上；每行是文件图标、文件名与时间，
 *         下面一行是来源：后台任务标题，主窗口自己交付的是「来自对话」。点一行在右侧打开预览。
 * POS: 主窗口右侧「产出」标签的唯一视图；不调用 API，不轮询。
 */
import { Package, RefreshCw } from "lucide-react";

import { formatRelativeTime } from "@/lib/format/relative-time";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiListRow } from "@/shared/ui/list/list-row";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { getWorkspaceFileVisual } from "@/shared/ui/workspace/tree/workspace-file-tree-model";
import type { DeliveryView } from "@/types/conversation/deliverable";

import { useDeliverables } from "./deliverables-resource";

interface DeliverablesPanelProps {
  onOpenWorkspaceFile: (path: string, workspaceAgentId?: string | null) => void;
  visible: boolean;
}

export function DeliverablesPanel({ onOpenWorkspaceFile, visible }: DeliverablesPanelProps) {
  const { t } = useI18n();
  const resource = useDeliverables(visible);
  const body = resource.status === "loading" ? (
    <UiResourceState className="min-h-0 flex-1" size="sm" state="loading" title={t("common.loading")} variant="plain" />
  ) : resource.status === "failed" ? (
    <UiResourceState
      className="min-h-0 flex-1"
      impact={t("state.read_failure_impact")}
      primaryAction={{
        icon: <RefreshCw className="h-3.5 w-3.5" />,
        label: t("state.retry"),
        onClick: resource.reload,
      }}
      size="sm"
      state="error"
      title={t("deliverables.list_failed")}
    />
  ) : resource.deliveries.length === 0 ? (
    <UiResourceState
      className="min-h-0 flex-1"
      icon={<Package className="h-5 w-5 text-(--icon-default)" />}
      size="sm"
      state="empty"
      title={t("deliverables.empty")}
      variant="plain"
    />
  ) : (
    <div className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-3">
      {resource.deliveries.map((delivery) => (
        <DeliveryRow
          delivery={delivery}
          key={`${delivery.agent_id}:${delivery.path}`}
          onOpen={() => onOpenWorkspaceFile(delivery.path, delivery.agent_id)}
        />
      ))}
    </div>
  );
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">{body}</div>;
}

function DeliveryRow({ delivery, onOpen }: { delivery: DeliveryView; onOpen: () => void }) {
  const { locale, t } = useI18n();
  const name = delivery.path.slice(delivery.path.lastIndexOf("/") + 1);
  return (
    <UiListRow
      className="items-start"
      density="compact"
      description={delivery.thread_title ?? t("deliverables.source_main")}
      leading={(
        <img
          alt=""
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0"
          src={getWorkspaceFileVisual(name).iconSrc}
        />
      )}
      meta={(
        <span className={cn("shrink-0", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
          {formatRelativeTime(Date.parse(delivery.delivered_at), locale, { compact: true })}
        </span>
      )}
      onClick={onOpen}
      title={name}
    />
  );
}
