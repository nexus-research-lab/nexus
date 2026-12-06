/**
 * INPUT: 单条 durable user message、发送方向与编辑、复制、附件回调。
 * OUTPUT: 可独立渲染的用户消息区块；runtime 自唤醒与宿主事件行改为触发分隔条，宿主 run 结局并入其后缀；
 *         协调者附了用户原话的线程输入显示为用户本人的只读气泡，带「转发自主窗口 / 项目对话」标注。
 * POS: DM / Room 共用的 user message 视图。
 */
import { useCallback, type ReactNode } from "react";
import { Forward } from "lucide-react";
import { useConversationPresentation } from "@/features/conversation/shared/conversation-presentation";
import { useI18n } from "@/shared/i18n/i18n-context";
import { getInitials } from "@/shared/lib/avatar";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";

import { cn } from "@/shared/ui/class-name";
import { MessageAuthorAvatar } from "../../../ui/message-avatar";
import { useCopyToClipboard } from "@/shared/lib/react/use-copy-to-clipboard";
import type { ThreadScope } from "@/types/conversation/conversation";
import type { UserMessage } from "@/types/conversation/message/entity";
import type { AgentMentionDirectory } from "../../../agent-mention-chip";

import { resolveUserMessageLayout } from "../message-reading-layout";
import { UserMessageContent } from "./user-message-content";
import { UserMessageEditor } from "./user-message-editor";
import { UserMessageHeader } from "./user-message-header";
import {
  type ForwardedUserQuotesPresentation,
  type HostRunOutcomeLabelKey,
  isHiddenHostTrigger,
  projectForwardedUserQuotes,
  projectAvailableUserMessageAction,
  projectRuntimeWakePresentation,
  projectUserMessagePresentation,
} from "./user-message-model";
import { UserRuntimeWakeTrigger } from "./user-runtime-wake-trigger";
import { useUserMessageEditor } from "./use-user-message-editor";

interface MessageUserSectionProps {
  /** 本轮宿主 run 没有回复时的结局，只对触发分隔条生效。 */
  hostOutcome?: HostRunOutcomeLabelKey | null;
  onOpenAttachment?: (attachment: import("@/types/conversation/message/attachment").MessageAttachment) => void;
  compact: boolean;
  alignment?: "left" | "right";
  author?: { name: string; avatar?: string | null };
  agentMentionDirectory?: AgentMentionDirectory;
  message: UserMessage;
  onEditUserMessage?: (messageId: string, newContent: string) => void;
  onOpenAgentContact?: (agentId: string) => void;
  onOpenWorkspaceFile?: (path: string, workspaceAgentId?: string | null) => void;
  workspaceAgentId?: string | null;
}

/** 转发原话的来源：主窗口或项目对话，即线程所属的作用域。 */
type ForwardedSource = ThreadScope["kind"];

interface MessageUserSectionContentProps extends MessageUserSectionProps {
  /** 同一轮拆成多个气泡时只有第一个作轮次滚动锚点。 */
  anchor?: boolean;
  /** 气泡下方常显的来源标注（如「转发自主窗口」）。 */
  footnote?: ReactNode;
}

export function MessageUserSection(props: MessageUserSectionProps) {
  const { message } = props;
  const { personal, threadScope } = useConversationPresentation();
  // 先于隐藏判断：开线程时附了用户原话的任务，线程里显示用户的话本身。
  const forwarded = projectForwardedUserQuotes(message);
  if (forwarded) {
    // 原话来自线程所属的那一侧：主窗口线程标「转发自主窗口」，项目线程标「转发自项目对话」。
    const source = threadScope?.kind ?? (personal ? "main" : "project");
    return <ForwardedUserMessages {...props} forwarded={forwarded} source={source} />;
  }
  if (isHiddenHostTrigger(message, personal)) {
    return null;
  }
  const runtimeWake = projectRuntimeWakePresentation(message, props.hostOutcome ?? null);
  if (runtimeWake) {
    return <UserRuntimeWakeTrigger compact={props.compact} presentation={runtimeWake} />;
  }
  return <MessageUserSectionContent key={JSON.stringify([message.session_key, message.agent_id, message.message_id, message.round_id])} {...props} />;
}

/** 用户原话逐条显示为只读气泡（无编辑、重跑），最后一条下方标出转发来源；协调者另写的补充只给线程看，不显示。 */
function ForwardedUserMessages({
  forwarded,
  hostOutcome,
  source,
  ...props
}: MessageUserSectionProps & { forwarded: ForwardedUserQuotesPresentation; source: ForwardedSource }) {
  const { message } = props;
  const lastIndex = forwarded.quotes.length - 1;
  return (
    <>
      {forwarded.quotes.map((quote, index) => (
        <MessageUserSectionContent
          key={JSON.stringify([message.session_key, message.message_id, index])}
          {...props}
          anchor={index === 0}
          footnote={index === lastIndex && (forwarded.origin === "forwarded" || hostOutcome) ? (
            <ForwardedFootnote
              alignment={props.alignment}
              forwarded={forwarded.origin === "forwarded"}
              outcomeKey={hostOutcome ?? null}
              source={source}
            />
          ) : null}
          message={{ ...message, attachments: [], content: quote, message_id: `${message.message_id}:quote:${index}` }}
          onEditUserMessage={undefined}
        />
      ))}
    </>
  );
}

function ForwardedFootnote({
  alignment = "right",
  forwarded,
  outcomeKey,
  source,
}: {
  alignment?: "left" | "right";
  forwarded: boolean;
  outcomeKey: HostRunOutcomeLabelKey | null;
  source: ForwardedSource;
}) {
  const { t } = useI18n();
  const label = (
    <span
      className={cn("inline-flex min-w-0 items-center gap-1", getUiTypographyClassName({ role: "caption", tone: "muted" }))}
      data-forwarded-from={forwarded ? source : undefined}
    >
      {forwarded ? (
        <>
          <Forward aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{t(source === "main" ? "message.forwarded.main" : "message.forwarded.project")}</span>
        </>
      ) : null}
      {outcomeKey ? (
        <span className="shrink-0" data-host-run-outcome="true">
          {forwarded ? " · " : null}{t(outcomeKey)}
        </span>
      ) : null}
    </span>
  );
  return (
    <div className={cn("mt-1 flex min-w-0", alignment === "left" ? "justify-start" : "justify-end")}>
      {label}
    </div>
  );
}

function MessageUserSectionContent({
  anchor = true,
  footnote,
  onOpenAttachment,
  compact,
  alignment = "right",
  author,
  agentMentionDirectory,
  message,
  onEditUserMessage,
  onOpenAgentContact,
  onOpenWorkspaceFile,
  workspaceAgentId,
}: MessageUserSectionContentProps) {
  const { copied, copy } = useCopyToClipboard();
  const attachments = message.attachments ?? [];
  const handleCopy = useCallback(async () => {
    await copy(message.content);
  }, [copy, message.content]);
  const handleRerun = useCallback(() => {
    void onEditUserMessage?.(message.round_id, message.content);
  }, [message.content, message.round_id, onEditUserMessage]);
  const submitEditedContent = useCallback((content: string) => {
    onEditUserMessage?.(message.round_id, content);
  }, [message.round_id, onEditUserMessage]);
  const editor = useUserMessageEditor({
    compact,
    content: message.content,
    onSubmit: projectAvailableUserMessageAction(
      Boolean(onEditUserMessage),
      submitEditedContent,
    ),
  });
  const presentation = projectUserMessagePresentation(
    message.content,
    message,
  );
  const layout = resolveUserMessageLayout(compact);
  const canEdit = Boolean(onEditUserMessage) && !presentation.goal;

  return (
    <div
      className={cn(
        "nexus-chat-message-section w-full",
        layout.section,
      )}
      data-conversation-round-user-anchor={anchor ? "true" : undefined}
      data-message-alignment={alignment}
    >
      <div className="w-full">
        <div className={cn("flex min-w-0", alignment === "left" ? "justify-start" : "justify-end", layout.row)}>
          <div
            className={cn("nexus-chat-user-frame group relative w-fit max-w-[min(100%,720px)] data-[editing=true]:w-full", alignment === "left" ? "mr-auto" : "ml-auto")}
            data-editing={String(editor.isEditing)}
          >
            {author ? <div className={cn("nexus-chat-message-header mb-2 flex min-w-0 items-center gap-2", alignment === "left" ? "justify-start" : "justify-end")}>
              <MessageAuthorAvatar avatarUrl={author.avatar}><span aria-hidden="true">{getInitials(author.name, "AG", 1)}</span></MessageAuthorAvatar>
              <span className="nexus-chat-author min-w-0 truncate text-sm font-medium text-(--text-strong)">{author.name}</span>
            </div> : null}
            {editor.isEditing ? (
              <UserMessageEditor
                canSubmit={editor.canSubmit}
                compact={compact}
                draftContent={editor.draftContent}
                onCancel={editor.cancel}
                onChange={editor.setDraftContent}
                onSubmit={editor.submit}
                textareaRef={editor.textareaRef}
              />
            ) : (
              <>
                <UserMessageContent
                  alignment={alignment}
                  onOpenAttachment={onOpenAttachment}
                  contentClassName={layout.content}
                  agentMentions={message.agent_mentions}
                  agentMentionDirectory={agentMentionDirectory}
                  attachments={attachments}
                  content={presentation.displayContent}
                  onOpenAgentContact={onOpenAgentContact}
                  onOpenWorkspaceFile={onOpenWorkspaceFile}
                  presentation={presentation}
                  workspaceAgentId={workspaceAgentId}
                />
                {footnote}
                <UserMessageHeader
                  className={cn(layout.header, alignment === "left" && "justify-start")}
                  copied={copied}
                  onCopy={handleCopy}
                  onEdit={projectAvailableUserMessageAction(
                    canEdit,
                    editor.start,
                  )}
                  onRerun={projectAvailableUserMessageAction(
                    canEdit,
                    handleRerun,
                  )}
                  presentation={presentation}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
