/**
 * INPUT: controller 投影的 Assistant 状态、Agent 目录与视图动作。
 * OUTPUT: 消息头、过程/最终内容、活动与页脚的唯一装配。
 * POS: MessageItem controller 与 Assistant 子视图之间的展示边界。
 */
import { useCallback } from "react";

import { cn } from "@/shared/ui/class-name";

import { resolveAssistantMessageLayout } from "../message-reading-layout";
import { AssistantMessageContent } from "./assistant-message-content";
import { AssistantMessageHeader } from "./assistant-message-header";
import {
  resolveAssistantMessageScope,
  type AssistantFooterState,
  type MessageAssistantSectionProps,
} from "./assistant-message-model";
import {
  AssistantMessageStats,
  AssistantMessageToolbar,
} from "./assistant-message-stats";

export function MessageAssistantSection({
  assistant,
  assistantContentMode,
  assistantEmptyState,
  assistantHeaderAction,
  assistantReplyTarget,
  canRespondToPermissions,
  compact,
  currentAgentAvatar,
  currentAgentName,
  hiddenToolNames,
  onOpenAgentContact,
  onOpenSubagentTask,
  onOpenWorkspaceFile,
  permissionReadOnlyReason,
  showHeader,
  showIdentity,
  workspaceAgentId,
  unresolvedToolStatus,
  agentMentionDirectory,
}: MessageAssistantSectionProps) {
  const layout = resolveAssistantMessageLayout(compact);
  const showEmptyState = assistantEmptyState != null
    && !hasAssistantBodyContent(assistant);
  const scope = resolveAssistantMessageScope({
    assistantAgentId: assistant.header.agentId,
    hasContactAction: Boolean(onOpenAgentContact),
    workspaceAgentId,
  });
  const openContact = useOpenAgentContact(scope, onOpenAgentContact);
  const headerVisible = showHeader && (showIdentity || hasAssistantHeaderSignal(
    assistant.header,
    Boolean(assistantHeaderAction || assistantReplyTarget),
  ));

  // 消息头右侧有自己的动作（Room 的 Thread / 停止）时，浮在右上角的工具条会正好盖住它们，改排进消息头。
  const toolbarInHeader = headerVisible && Boolean(assistantHeaderAction);

  if (assistant.hidden && !showEmptyState) {
    return null;
  }

  return (
    <div className={cn("nexus-chat-message-section w-full", layout.section)}>
      <div className={cn("w-full", layout.inner)}>
        <div className="nexus-chat-assistant group relative min-w-0">
          {headerVisible ? (
            <AssistantMessageHeader
              agentMentionDirectory={agentMentionDirectory}
              avatarUrl={currentAgentAvatar}
              automationTaskName={assistant.header.automationTaskName}
              canStop={assistant.header.canStop}
              echo={assistant.header.echo}
              headerAction={assistantHeaderAction}
              hoverToolbar={toolbarInHeader && assistant.footer.visible ? (
                <AssistantMessageToolbar
                  copied={assistant.footer.copied}
                  memories={assistant.footer.memories}
                  model={assistant.model}
                  onCopy={assistant.footer.onCopy}
                  placement="header"
                  stats={assistant.footer.stats}
                />
              ) : null}
              replyTarget={assistantReplyTarget}
              handoffReplySourceAgentId={
                assistant.header.handoffReply?.source_agent_id ?? null
              }
              model={assistant.model}
              name={currentAgentName}
              onOpenContact={openContact}
              onStop={assistant.header.stop}
              showIdentity={showIdentity}
              showMetadata={layout.showMetadata}
              timestamp={assistant.header.timestamp}
            />
          ) : null}

          <div
            className={cn(
              "nexus-chat-message-content min-w-0 max-w-full overflow-x-hidden pb-1 text-left",
              layout.content,
            )}
          >
            {showEmptyState ? (
              assistantEmptyState
            ) : (
              <AssistantMessageContent
                activity={assistant.activity}
                direct={assistant.direct}
                environment={{
                  canRespondToPermissions,
                  hiddenToolNames,
                  mode: assistantContentMode,
                  onOpenSubagentTask,
                  onOpenWorkspaceFile,
                  permissionReadOnlyReason,
                  unresolvedToolStatus,
                  workspaceAgentId: scope.contentWorkspaceAgentId,
                  agentMentionDirectory,
                  onOpenAgentContact,
                }}
                final={assistant.final}
                permissions={assistant.permissions}
                plan={assistant.plan}
                process={assistant.process}
                showMaxTokensWarning={assistant.showMaxTokensWarning}
                threadReferences={assistant.threadReferences}
              />
            )}
          </div>

          <AssistantFooter
            footer={assistant.footer}
            model={assistant.model}
            showToolbar={!toolbarInHeader}
            timestamp={layout.showMetadata ? undefined : assistant.header.timestamp}
          />
        </div>
      </div>
    </div>
  );
}

// 身份隐藏时，头部只为仍需看见的标记或动作出现；没有标记就不留空行。
function hasAssistantHeaderSignal(
  header: MessageAssistantSectionProps["assistant"]["header"],
  hasExternalHeaderContent: boolean,
): boolean {
  return [
    hasExternalHeaderContent,
    header.canStop,
    header.echo,
    header.automationTaskName != null,
    header.handoffReply != null,
  ].some(Boolean);
}

function hasAssistantBodyContent(
  assistant: MessageAssistantSectionProps["assistant"],
): boolean {
  return [
    assistant.activity.emptyStreamStatus != null,
    assistant.activity.standalone,
    assistant.direct.visible,
    assistant.final.visible,
    assistant.process.visible,
    assistant.permissions.unmatched.length > 0,
    assistant.plan.length > 0,
    assistant.showMaxTokensWarning,
    assistant.threadReferences.length > 0,
  ].some(Boolean);
}

function useOpenAgentContact(
  scope: ReturnType<typeof resolveAssistantMessageScope>,
  onOpenAgentContact?: (agentId: string) => void,
) {
  const handleOpenAgentContact = useCallback(() => {
    if (scope.contactAgentId) {
      onOpenAgentContact?.(scope.contactAgentId);
    }
  }, [onOpenAgentContact, scope.contactAgentId]);
  return scope.canOpenContact ? handleOpenAgentContact : undefined;
}

// 紧凑布局的头部已经显示时间，尾部不再重复。
function AssistantFooter({
  footer,
  model,
  showToolbar,
  timestamp,
}: {
  footer: AssistantFooterState;
  model?: string;
  showToolbar: boolean;
  timestamp?: number;
}) {
  if (!footer.visible) {
    return null;
  }
  return (
    <AssistantMessageStats
      copied={footer.copied}
      goalCompletionReceipt={footer.goalCompletionReceipt}
      memories={footer.memories}
      onCopy={footer.onCopy}
      showToolbar={showToolbar}
      stats={footer.stats}
      model={model}
      timestamp={timestamp}
    />
  );
}
