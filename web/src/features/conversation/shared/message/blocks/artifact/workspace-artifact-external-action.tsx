/**
 * INPUT: 已验证的 workspace 外部动作、布局 class 与紧凑尺寸。
 * OUTPUT: 使用共享 Button 和公共反馈的下载或文件管理器定位动作；卡片有预览主操作时退为图标次操作。
 * POS: Workspace Artifact 内容适配器；文件动作生命周期归公共领域 Hook。
 */
import { Download, FolderOpen } from "lucide-react";

import { useWorkspaceFileExternalAction } from "@/hooks/agent/use-workspace-file-external-action";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
import { FeedbackBannerViewport } from "@/shared/ui/feedback/feedback-banner-viewport";
import type { WorkspaceArtifactExternalAction } from "./workspace-artifact-action-model";

const ACTION_ICON = {
  download: Download,
  reveal: FolderOpen,
} as const;

export function WorkspaceArtifactExternalActionButton({
  action,
  className,
  iconOnly = false,
  size = "xs",
}: {
  action: WorkspaceArtifactExternalAction | null;
  className?: string;
  /** 卡片已有「预览」主操作时，下载 / 定位退为只有图标的次操作。 */
  iconOnly?: boolean;
  size?: "2xs" | "xs";
}) {
  const { copy, disabled, failure, onAction } = useWorkspaceFileExternalAction({
    agentId: action?.agentId, path: action?.path, fileName: action?.fileName ?? "",
  });
  if (!action) {
    return null;
  }
  const ActionIcon = ACTION_ICON[copy.mode];
  if (iconOnly) {
    return (
      <>
        <UiIconButton
          aria-label={copy.ariaLabel}
          className={className}
          disabled={disabled}
          onClick={onAction}
          size={size}
          tooltip={copy.label}
          variant="ghost"
        >
          <ActionIcon className={size === "2xs" ? "h-3 w-3" : "h-3.5 w-3.5"} />
        </UiIconButton>
        <FeedbackBannerViewport item={failure} />
      </>
    );
  }
  return (
    <>
      <UiButton
        aria-label={copy.ariaLabel}
        className={className}
        disabled={disabled}
        onClick={onAction}
        size={size}
        variant="text"
      >
        <ActionIcon className={size === "2xs" ? "h-3 w-3" : "h-3.5 w-3.5"} />
        <span>{copy.label}</span>
      </UiButton>
      <FeedbackBannerViewport item={failure} />
    </>
  );
}
