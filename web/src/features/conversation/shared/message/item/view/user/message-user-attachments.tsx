// INPUT: User attachments, the current exact workspace Agent scope and the optional project file scope.
// OUTPUT: Shared attachment actions or static badges without cross-workspace opening.
// POS: User message attachment projection; callbacks retain workspace ownership.
import {
  File,
  FileText,
  Image as ImageIcon,
  type LucideIcon,
} from "lucide-react";

import { useWorkspaceFileScope } from "@/hooks/agent/workspace-file-scope";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { UiButton } from "@/shared/ui/button/button";
import { UiBadge } from "@/shared/ui/display/badge";
import { UiMiddleTruncate } from "@/shared/ui/display/middle-truncate";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { MessageAttachment } from "@/types/conversation/message/attachment";

const ATTACHMENT_PRESENTATION: Record<
  MessageAttachment["kind"],
  { icon: LucideIcon; labelKey: TranslationKey }
> = {
  file: { icon: File, labelKey: "deliverables.type_file" },
  image: { icon: ImageIcon, labelKey: "deliverables.type_image" },
  text: { icon: FileText, labelKey: "capability.parameter_string" },
};

interface MessageUserAttachmentsProps {
  onOpenAttachment?: (attachment: MessageAttachment) => void;
  attachments: MessageAttachment[];
  onOpenWorkspaceFile?: (path: string, workspaceAgentId?: string | null) => void;
  workspaceAgentId?: string | null;
}

export function MessageUserAttachments({
  onOpenAttachment,
  attachments,
  onOpenWorkspaceFile,
  workspaceAgentId,
}: MessageUserAttachmentsProps) {
  if (attachments.length === 0) {
    return null;
  }

  return (
    <div className="mt-2 flex flex-wrap justify-end gap-1.5">
      {attachments.map((attachment, index) => (
        <MessageUserAttachment
          onOpenAttachment={onOpenAttachment}
          attachment={attachment}
          key={`${attachment.workspace_path}-${index}`}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
          workspaceAgentId={workspaceAgentId}
        />
      ))}
    </div>
  );
}

function MessageUserAttachment({
  onOpenAttachment,
  attachment,
  onOpenWorkspaceFile,
  workspaceAgentId,
}: {
  onOpenAttachment?: (attachment: MessageAttachment) => void;
  attachment: MessageAttachment;
  onOpenWorkspaceFile?: (path: string, workspaceAgentId?: string | null) => void;
  workspaceAgentId?: string | null;
}) {
  const { t } = useI18n();
  // 项目页的文件标签只浏览项目工作目录；附件上传在 Agent workspace（tmp/attachments），在那里打开只会找不到。
  const inProjectFileScope = useWorkspaceFileScope()?.kind === "project";
  const presentation = ATTACHMENT_PRESENTATION[attachment.kind];
  const Icon = presentation.icon;
  const attachmentView = projectMessageUserAttachment(
    attachment,
    Boolean(onOpenWorkspaceFile) && !inProjectFileScope,
    workspaceAgentId,
  );
  const content = (
    <>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <UiMiddleTruncate text={attachmentView.displayName} />
      <span className={`shrink-0 ${getUiTypographyClassName({ role: "caption", tone: "soft" })}`}>
        {t(presentation.labelKey)}
      </span>
    </>
  );

  if (!attachmentView.canOpen && !onOpenAttachment) {
    return (
      <UiBadge className="max-w-[260px] min-w-0 gap-1.5" size="sm" title={attachmentView.title}>
        {content}
      </UiBadge>
    );
  }
  return (
    <UiButton
      size="xs"
      variant="outline"
      className="max-w-[260px] min-w-0 gap-1.5"
      onClick={() => onOpenAttachment ? onOpenAttachment(attachment) : openMessageUserAttachment(
        attachment,
        onOpenWorkspaceFile,
        workspaceAgentId,
      )}
      title={attachmentView.title}
      type="button"
    >
      {content}
    </UiButton>
  );
}

function projectMessageUserAttachment(
  attachment: MessageAttachment,
  hasOpenHandler: boolean,
  workspaceAgentId?: string | null,
) {
  const displayName = attachment.file_name || attachment.workspace_path;
  const canOpen = [
    hasOpenHandler,
    Boolean(attachment.workspace_path),
    Boolean(workspaceAgentId),
    attachment.workspace_agent_id === workspaceAgentId,
  ].every(Boolean);
  return {
    canOpen,
    displayName,
    title: `${displayName} · ${attachment.workspace_path}`,
  };
}

function openMessageUserAttachment(
  attachment: MessageAttachment,
  onOpenWorkspaceFile:
    | ((path: string, workspaceAgentId?: string | null) => void)
    | undefined,
  workspaceAgentId?: string | null,
): void {
  if (!onOpenWorkspaceFile) {
    return;
  }
  onOpenWorkspaceFile(
    attachment.workspace_path,
    attachment.workspace_agent_id ?? workspaceAgentId,
  );
}
