import { useCallback } from "react";

import { isMainAgent } from "@/config/runtime-options";
import { prepareWorkspaceAttachments } from "@/features/conversation/shared/composer/attachments/composer-attachments";
import {
  buildComposerDraftScopeKey,
  buildComposerHistoryScopeKey,
} from "@/features/conversation/shared/composer/composer-draft-scope";
import { useConversationComposerHandlers } from "@/features/conversation/shared/composer/use-conversation-composer-handlers";
import { useDefaultChatDeliveryPolicy } from "@/hooks/settings/use-default-chat-delivery-policy";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { Agent } from "@/types/agent/agent";
import type {
  AgentConversationDeliveryPolicy,
  AgentConversationSendOptions,
} from "@/types/agent/agent-conversation";
import type { MessageAttachment } from "@/types/conversation/message/attachment";
import type { AgentRuntimeKind } from "@/types/settings/preferences";

import {
  buildBaseChatComposerProps,
  buildComposerSessionSettingTarget,
  type SharedComposerConversation,
} from "../../../shared/room-chat-panel-core";
import type { DmChatComposerModel } from "../view/dm-chat-panel-view-model";

interface UseDmChatComposerModelOptions {
  agent: Agent;
  conversation: SharedComposerConversation;
  embeddedPlaceholder?: string;
  goalScopeLabel: string;
  initialDraft: string | null;
  onInitialDraftConsumed?: () => void;
  runtimeKind: AgentRuntimeKind;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
  sessionKey: string | null;
}

export function useDmChatComposerModel({
  agent,
  conversation,
  embeddedPlaceholder,
  goalScopeLabel,
  initialDraft,
  onInitialDraftConsumed,
  runtimeKind,
  scrollToBottom,
  sessionKey,
}: UseDmChatComposerModelOptions): DmChatComposerModel {
  const { t } = useI18n();
  const agentId = agent.agent_id;
  const defaultDeliveryPolicy = useDefaultChatDeliveryPolicy();
  const inbox = !embeddedPlaceholder && isMainAgent(agentId);
  const enqueueInput = conversation.enqueue_input_queue_message;
  const sendDirect = conversation.send_message;
  // 排队的输入发出即在对话里显示本地行，服务端用户行带同一 client_message_id 原位收口。
  const enqueueMessage = useCallback(
    (content: string, policy?: AgentConversationDeliveryPolicy, attachments?: MessageAttachment[], targets?: string[]) =>
      enqueueInput(content, policy, attachments, targets, true),
    [enqueueInput],
  );
  // 主窗口的所有输入（Composer、空态建议、初始草稿）都追加到服务端 inbox。
  const sendMessage = useCallback(
    (content: string, options?: AgentConversationSendOptions) => inbox
      ? enqueueMessage(content, options?.delivery_policy, options?.attachments, options?.target_agent_ids)
      : sendDirect(content, options),
    [enqueueMessage, inbox, sendDirect],
  );
  const prepareAttachments = useCallback(async (files: File[]) => {
    if (!agentId) throw new Error(t("dm.attachment_session_not_ready"));
    return prepareWorkspaceAttachments(agentId, files);
  }, [agentId, t]);
  const handlers = useConversationComposerHandlers({
    initialDraft,
    initialDraftLogLabel: "DM",
    isLoading: conversation.is_loading,
    onInitialDraftConsumed,
    prepareAttachments,
    scrollToBottom,
    sendMessage,
    sessionKey,
  });
  const setGoal = conversation.set_goal;
  const createGoal = useCallback(async (objective: string) => {
    if (!sessionKey) throw new Error(t("dm.goal_session_not_ready"));
    await setGoal(objective, { replace_existing: true, token_budget: null });
  }, [sessionKey, setGoal, t]);

  return {
    ...buildBaseChatComposerProps({
      conversation,
      defaultDeliveryPolicy,
      draftScopeKey: buildComposerDraftScopeKey({ agentId, sessionKey }),
      handlers,
      historyScopeKey: buildComposerHistoryScopeKey({ agentId }),
      runtimeKind,
      sessionKey: embeddedPlaceholder ? null : sessionKey,
    }),
    ...(embeddedPlaceholder ? { commandCatalog: { commands: [], status: "cold" as const }, contextUsage: null } : {}),
    defaultPlaceholder: embeddedPlaceholder,
    goalScopeLabel,
    inputQueueItems: conversation.input_queue_items,
    localDirectorySessionKey: embeddedPlaceholder ? undefined : sessionKey ?? undefined,
    onCreateGoal: !embeddedPlaceholder && sessionKey ? createGoal : undefined,
    onEnqueueMessage: enqueueMessage,
    onStop: conversation.stop_generation,
    sessionSettings: !embeddedPlaceholder && sessionKey
      ? {
          initialTargetId: agent.agent_id,
          runtimeKind,
          targets: [buildComposerSessionSettingTarget(agent, sessionKey)],
        }
      : undefined,
    showActionMenu: !embeddedPlaceholder,
  };
}
