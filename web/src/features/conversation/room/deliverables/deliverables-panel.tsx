/**
 * INPUT: 面板是否可见、打开工作区文件回调与交付列表资源（deliverables-resource）。
 * OUTPUT: 「产出」面板：主窗口与其后台任务交付过的文件，最近的在上；每行是纸张缩略图与标题（文档用开头的 Markdown 标题、网页用 `<title>`，其余用去掉扩展名的文件名），
 *         下面一行是「类型 · 时间」，来自后台任务的悬停时提示任务标题。点一行在右侧打开预览。
 * POS: 主窗口右侧「产出」标签的唯一视图；不调用 API，不轮询。
 */
import { Package, RefreshCw } from "lucide-react";

import { formatRelativeTime } from "@/lib/format/relative-time";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiListRow } from "@/shared/ui/list/list-row";
import type { DeliveryView } from "@/types/conversation/conversation";

import { useDeliverableSnippet } from "./deliverable-snippet";
import { DeliverableThumbnail } from "./deliverable-thumbnail";
import { deliverableTitle, deliverableTypeLabel } from "./deliverables-model";
import {
  MAIN_DELIVERABLES_SCOPE,
  useDeliverables,
  type DeliverablesScope,
} from "./deliverables-resource";

interface DeliverablesPanelProps {
  onOpenWorkspaceFile: (path: string, workspaceAgentId?: string | null) => void;
  scope?: DeliverablesScope;
  visible: boolean;
}

export function DeliverablesPanel({
  onOpenWorkspaceFile,
  scope = MAIN_DELIVERABLES_SCOPE,
  visible,
}: DeliverablesPanelProps) {
  const { t } = useI18n();
  const resource = useDeliverables(visible, scope);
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
    <div className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-3">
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
  const type = deliverableTypeLabel(delivery.path);
  const snippet = useDeliverableSnippet(delivery);
  return (
    <UiListRow
      description={`${"key" in type ? t(type.key) : type.text} · ${formatRelativeTime(Date.parse(delivery.delivered_at), locale)}`}
      leading={<DeliverableThumbnail delivery={delivery} snippet={snippet} />}
      onClick={onOpen}
      title={snippet?.heading ?? deliverableTitle(delivery.path)}
      tooltip={delivery.thread_title ? t("deliverables.from_task", { title: delivery.thread_title }) : undefined}
    />
  );
}
