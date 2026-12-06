/**
 * INPUT: 交付文件、它的摘要（deliverable-snippet）与缩略图形态（deliverables-model）。
 * OUTPUT: 「产出」行左侧的纸张缩略图：图片显示原图，文档与文本显示开头几行，其余显示文件类型图标。
 * POS: 「产出」面板的缩略图视图；不读文件，摘要由行传入。
 */
import { useWorkspaceFileScope } from "@/hooks/agent/workspace-file-scope";
import { getWorkspaceFilePreviewUrl } from "@/lib/api/agent/agent-api";
import { getProjectWorkDirFilePreviewUrl } from "@/lib/api/project/project-api";
import { cn } from "@/shared/ui/class-name";
import { getWorkspaceFileVisual } from "@/shared/ui/workspace/tree/workspace-file-tree-model";
import type { DeliveryView } from "@/types/conversation/conversation";

import { type DeliverableSnippet, deliverableFileName, deliverableThumbnailKind } from "./deliverables-model";

// 纸张材质：白底细边，和 Make 的文档缩略图一样是「一页纸」，不是卡片。
const TILE_CLASS = "relative h-10 w-16 shrink-0 overflow-hidden rounded-md border border-(--material-paper-border) bg-(--material-paper-background)";

export function DeliverableThumbnail({ delivery, snippet }: { delivery: DeliveryView; snippet: DeliverableSnippet | null }) {
  const fileScope = useWorkspaceFileScope();
  const projectId = fileScope?.kind === "project" ? fileScope.projectId.trim() : "";
  const kind = deliverableThumbnailKind(delivery.path);
  if (kind === "image") {
    const src = projectId
      ? getProjectWorkDirFilePreviewUrl(projectId, delivery.path)
      : getWorkspaceFilePreviewUrl(delivery.agent_id, delivery.path);
    return (
      <span aria-hidden="true" className={TILE_CLASS}>
        <img alt="" className="h-full w-full object-cover" loading="lazy" src={src} />
      </span>
    );
  }
  if (kind === "snippet" && snippet && (snippet.heading || snippet.lines.length > 0)) {
    return <SnippetThumbnail snippet={snippet} />;
  }
  return (
    <span aria-hidden="true" className={cn(TILE_CLASS, "flex items-center justify-center")}>
      <img alt="" className="h-5 w-5" src={getWorkspaceFileVisual(deliverableFileName(delivery.path)).iconSrc} />
    </span>
  );
}

// 摘要按 4 倍尺寸排版再缩到 1/4，避开浏览器最小字号限制，缩略图里的字号与行距和真实文档成比例。
function SnippetThumbnail({ snippet }: { snippet: DeliverableSnippet }) {
  return (
    <span aria-hidden="true" className={TILE_CLASS}>
      <span className="absolute left-0 top-0 block w-64 origin-top-left scale-25 px-5 py-4 text-left text-[15px] leading-[1.5] text-(--material-paper-muted)">
        {snippet.heading ? (
          <span className="mb-2 line-clamp-2 block text-[18px] font-semibold leading-[1.3] text-(--material-paper-foreground)">{snippet.heading}</span>
        ) : null}
        {snippet.lines.map((line, index) => (
          <span className="block" key={index}>{line}</span>
        ))}
      </span>
    </span>
  );
}
