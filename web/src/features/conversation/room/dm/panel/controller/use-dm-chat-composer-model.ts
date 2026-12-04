import { useCallback, useMemo } from "react";

import { prepareWorkspaceAttachments } from "@/features/conversation/shared/composer/attachments/composer-attachments";
import { useConversationComposerHandlers } from "@/features/conversation/shared/composer/use-conversation-composer-handlers";
import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";
import { isMainAgent } from "@/config/runtime-options";
import { useDefaultChatDeliveryPolicy } from "@/hooks/settings/use-default-chat-delivery-policy";
import {
  buildComposerDraftScopeKey,
  buildComposerHistoryScopeKey,
} from "@/features/conversation/shared/composer/composer-draft-scope";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { Agent } from "@/types/agent/agent";
import type {
  AgentConversationSendOptions,
  InputQueueItem,
  UseAgentConversationReturn,
} from "@/types/agent/agent-conversation";
import type { Message } from "@/types/conversation/message/entity";
import type { AgentRuntimeKind } from "@/types/settings/preferences";

import type { DmChatComposerModel } from "../view/dm-chat-panel-view-model";

type ComposerConversation = Pick<
  UseAgentConversationReturn,
  | "delete_input_queue_message"
  | "command_catalog"
  | "context_usage"
  | "enqueue_input_queue_message"
  | "guide_input_queue_message"
  | "input_queue_items"
  | "is_loading"
  | "messages"
  | "is_history_loading"
  | "is_session_loading"
  | "ws_state"
  | "reorder_input_queue_messages"
  | "runtime_phase"
  | "send_message"
  | "set_goal"
  | "stop_generation"
>;

interface UseDmChatComposerModelOptions {
  agent: Agent;
  conversation: ComposerConversation;
  goalScopeLabel: string;
  initialDraft: string | null;
  onInitialDraftConsumed?: () => void;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
  sessionKey: string | null;
  runtimeKind: AgentRuntimeKind;
  embeddedPlaceholder?: string;
}

export function useDmChatComposerModel({
  agent,
  conversation,
  goalScopeLabel,
  initialDraft,
  onInitialDraftConsumed,
  scrollToBottom,
  sessionKey,
  runtimeKind,
  embeddedPlaceholder,
}: UseDmChatComposerModelOptions): DmChatComposerModel {
  const { t } = useI18n();
  const agentId = agent.agent_id;
  const defaultDeliveryPolicy = useDefaultChatDeliveryPolicy();
  const queueMode = !embeddedPlaceholder && isMainAgent(agentId) ? "inbox" : "queue";
  const enqueueInput = conversation.enqueue_input_queue_message;
  const sendDirect = conversation.send_message;
  // 主窗口的所有输入（Composer、空态建议、初始草稿）都追加到服务端 inbox：
  // 空闲立即开跑、运行中在安全点注入，前端不在 chat 与队列之间做选择。
  // 发出即在对话里显示（本地行等服务端用户行原位收口），不在输入框上方的队列里闪一下。
  const sendMessage = useCallback(
    (content: string, options?: AgentConversationSendOptions) => queueMode === "inbox"
      ? enqueueInput(content, options?.delivery_policy, options?.attachments, options?.target_agent_ids, true)
      : sendDirect(content, options),
    [enqueueInput, queueMode, sendDirect],
  );
  const inputQueueItems = useMemo(
    () => queueMode === "inbox"
      ? withoutItemsShownInConversation(conversation.input_queue_items, conversation.messages)
      : conversation.input_queue_items,
    [conversation.input_queue_items, conversation.messages, queueMode],
  );
  const draftScopeKey = buildComposerDraftScopeKey({ agentId, sessionKey });
  const historyScopeKey = buildComposerHistoryScopeKey({ agentId });
  const setGoal = conversation.set_goal;
  const prepareAttachments = useCallback(
    async (files: File[]) => {
      if (!agentId) {
        throw new Error(t("dm.attachment_session_not_ready"));
      }
      return prepareWorkspaceAttachments(agentId, files);
    },
    [agentId, t],
  );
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
  const createGoal = useCallback(async (objective: string) => {
    if (!sessionKey) {
      throw new Error(t("dm.goal_session_not_ready"));
    }
    await setGoal(objective, {
      replace_existing: true,
      token_budget: null,
    });
  }, [sessionKey, setGoal, t]);

  return {
    continuationMessages: conversation.messages,
    continuationReady: !conversation.is_history_loading && !conversation.is_session_loading && conversation.ws_state === "connected",
    commandCatalog: embeddedPlaceholder
      ? { commands: [], status: "cold" }
      : conversation.command_catalog,
    contextUsage: embeddedPlaceholder ? null : conversation.context_usage,
    defaultPlaceholder: embeddedPlaceholder,
    defaultDeliveryPolicy,
    draftScopeKey,
    goalScopeLabel,
    historyScopeKey,
    inputQueueItems,
    isLoading: conversation.is_loading,
    localDirectorySessionKey: embeddedPlaceholder ? undefined : sessionKey ?? undefined,
    workGraphSessionKey: embeddedPlaceholder ? undefined : sessionKey ?? undefined,
    onCreateGoal: !embeddedPlaceholder && sessionKey ? createGoal : undefined,
    onDeleteQueuedMessage: conversation.delete_input_queue_message,
    onEnqueueMessage: conversation.enqueue_input_queue_message,
    onGuideQueuedMessage: conversation.guide_input_queue_message,
    onPrepareAttachments: handlers.handlePrepareAttachments,
    onReorderQueueMessages: conversation.reorder_input_queue_messages,
    onSendMessage: handlers.handleSendMessage,
    onStop: conversation.stop_generation,
    queueMode,
    runtimePhase: conversation.runtime_phase,
    runtimeKind,
    sessionSettings: !embeddedPlaceholder && sessionKey
      ? {
          initialTargetId: agent.agent_id,
          runtimeKind,
          targets: [{
            agentId: agent.agent_id,
            avatar: agent.avatar,
            defaultConnectorIds: agent.options.connector_ids,
            defaultModel: agent.options.model,
            defaultPermissionMode: agent.options.permission_mode,
            defaultProvider: agent.options.provider,
            name: agent.name,
            sessionKey,
          }],
        }
      : undefined,
    showActionMenu: !embeddedPlaceholder,
    tourAnchor: CONVERSATION_TOUR_ANCHORS.composer,
  };
}

/** inbox 里已在对话中显示的输入不再进待发送队列；刷新后丢了本地行的仍留在队列里可撤回。 */
function withoutItemsShownInConversation(
  items: InputQueueItem[],
  messages: readonly Message[],
): InputQueueItem[] {
  if (items.length === 0) {
    return items;
  }
  const shown = new Set(messages.flatMap((message) => (
    message.role === "user" && message.client_message_id ? [message.client_message_id] : []
  )));
  const visible = items.filter((item) => !item.client_message_id || !shown.has(item.client_message_id));
  return visible.length === items.length ? items : visible;
}
