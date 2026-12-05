/**
 * INPUT: Room Composer 会话、成员 Session、精确 Agent execution/slot/stopping 状态与发送资源。
 * OUTPUT: 带共享本机目录、Goal 当前成员校验与点击时精确目标快照“全部停止”的 Room Composer 模型。
 * POS: Room 会话能力到共享 Composer Props 的唯一动作装配边界。
 */
import { useCallback } from "react";

import { prepareRoomConversationAttachments } from "@/features/conversation/shared/composer/attachments/composer-attachments";
import {
  buildComposerDraftScopeKey,
  buildComposerHistoryScopeKey,
} from "@/features/conversation/shared/composer/composer-draft-scope";
import { useConversationComposerHandlers } from "@/features/conversation/shared/composer/use-conversation-composer-handlers";
import { useDefaultChatDeliveryPolicy } from "@/hooks/settings/use-default-chat-delivery-policy";
import { buildRoomAgentSessionKey } from "@/lib/conversation/session-key";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { Agent } from "@/types/agent/agent";
import type { UseAgentConversationReturn } from "@/types/agent/agent-conversation";
import type { AgentRuntimeKind } from "@/types/settings/preferences";

import {
  buildBaseChatComposerProps,
  buildComposerSessionSettingTarget,
  type SharedComposerConversation,
} from "../../../../shared/room-chat-panel-core";
import { resolveRoomGoalCreateDisabledReason } from "../../room-goal-model";
import type { GroupChatComposerModel } from "../view/group-chat-panel-view";
import { projectRoomPendingInputQueueItems } from "./group-chat-panel-projection";
import type { RoomGoalComposerModel } from "./use-room-goal-composer";

type ComposerConversation = SharedComposerConversation & Pick<
  UseAgentConversationReturn,
  | "context_usage_by_agent"
  | "pending_agent_slots"
  | "room_agent_execution_states"
  | "stopping_agent_round_ids"
>;

interface UseGroupChatComposerModelOptions {
  agentId: string | null;
  conversation: ComposerConversation;
  conversationId: string | null;
  goal: RoomGoalComposerModel;
  initialDraft: string | null;
  onInitialDraftConsumed?: () => void;
  roomId: string | null;
  roomMembers: Agent[];
  runtimeKind: AgentRuntimeKind;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
  sessionKey: string | null;
}

export function useGroupChatComposerModel({
  agentId,
  conversation,
  conversationId,
  goal,
  initialDraft,
  onInitialDraftConsumed,
  roomId,
  roomMembers,
  runtimeKind,
  scrollToBottom,
  sessionKey,
}: UseGroupChatComposerModelOptions): GroupChatComposerModel {
  const { t } = useI18n();
  const defaultDeliveryPolicy = useDefaultChatDeliveryPolicy();
  const localDirectoryAgentId = agentId ?? roomMembers[0]?.agent_id ?? null;
  const prepareAttachments = useCallback(async (files: File[]) => {
    if (!roomId || !conversationId) throw new Error(t("room.attachment_session_not_ready"));
    return prepareRoomConversationAttachments(roomId, conversationId, files);
  }, [conversationId, roomId, t]);
  const handlers = useConversationComposerHandlers({
    canSendInitialDraft: true,
    initialDraft,
    initialDraftLogLabel: "room",
    isLoading: conversation.is_loading,
    onInitialDraftConsumed,
    prepareAttachments,
    scrollToBottom,
    sendMessage: conversation.send_message,
    sessionKey,
  });
  const {
    pending_agent_slots: pendingAgentSlots,
    room_agent_execution_states: roomAgentExecutionStates,
    set_goal: setGoal,
    stop_generation: stopGeneration,
    stopping_agent_round_ids: stoppingAgentRoundIds,
  } = conversation;
  const activeAgentRoundIds = collectActiveRoomAgentRoundIds({
    pending_agent_slots: pendingAgentSlots,
    room_agent_execution_states: roomAgentExecutionStates,
    stopping_agent_round_ids: stoppingAgentRoundIds,
  });
  const stopAllAgentOutputs = useCallback(() => {
    stopRoomAgentOutputs(
      collectActiveRoomAgentRoundIds({
        pending_agent_slots: pendingAgentSlots,
        room_agent_execution_states: roomAgentExecutionStates,
        stopping_agent_round_ids: stoppingAgentRoundIds,
      }),
      stopGeneration,
    );
  }, [pendingAgentSlots, roomAgentExecutionStates, stopGeneration, stoppingAgentRoundIds]);
  const createGoal = useCallback(async (objective: string) => {
    if (!sessionKey) throw new Error(t("room.goal_session_not_ready"));
    const leadAgentId = goal.leadAgentId.trim();
    const disabledReason = resolveRoomGoalCreateDisabledReason(roomMembers, leadAgentId, t);
    if (disabledReason) throw new Error(disabledReason);
    await setGoal(objective, { replace_existing: true, target_agent_ids: [leadAgentId], token_budget: null });
  }, [goal.leadAgentId, roomMembers, sessionKey, setGoal, t]);

  return {
    ...buildBaseChatComposerProps({
      conversation,
      defaultDeliveryPolicy,
      draftScopeKey: buildComposerDraftScopeKey({ roomId, sessionKey }),
      handlers,
      historyScopeKey: buildComposerHistoryScopeKey({ roomId }),
      runtimeKind,
      sessionKey,
    }),
    contextUsageItems: roomMembers.map((member) => ({
      agentId: member.agent_id,
      avatar: member.avatar,
      name: member.name,
      usage: conversation.context_usage_by_agent[member.agent_id] ?? null,
    })),
    goalCreateDisabledReason: goal.createDisabledReason,
    goalScopeLabel: t("goal.scope_room"),
    inputQueueItems: projectRoomPendingInputQueueItems(conversation.input_queue_items),
    localDirectorySessionKey: conversationId && localDirectoryAgentId
      ? buildRoomAgentSessionKey(conversationId, localDirectoryAgentId)
      : undefined,
    onCreateGoal: sessionKey ? createGoal : undefined,
    onEnqueueMessage: conversation.enqueue_input_queue_message,
    onStop: activeAgentRoundIds.length > 0 ? stopAllAgentOutputs : undefined,
    queueWhenSessionBusy: true,
    roomMembers,
    sessionSettings: conversationId && roomMembers.length > 0
      ? {
          initialTargetId: agentId ?? roomMembers[0].agent_id,
          runtimeKind,
          targets: roomMembers.map((member) => buildComposerSessionSettingTarget(
            member,
            buildRoomAgentSessionKey(conversationId, member.agent_id),
          )),
        }
      : undefined,
    stopLabel: t("room.stop_all_outputs"),
  };
}

type RoomStopConversation = Pick<
  ComposerConversation,
  "pending_agent_slots" | "room_agent_execution_states" | "stopping_agent_round_ids"
>;

/** 按 execution 首见顺序冻结当前可停止目标，并用 slot 补齐 ACK 前空窗。 */
export function collectActiveRoomAgentRoundIds(conversation: RoomStopConversation): string[] {
  const stopping = new Set(conversation.stopping_agent_round_ids.map((value) => value.trim()));
  const result: string[] = [];
  const seen = new Set<string>();
  const append = (agentRoundId: string): void => {
    const id = agentRoundId.trim();
    if (!id || stopping.has(id) || seen.has(id)) return;
    seen.add(id);
    result.push(id);
  };
  for (const state of conversation.room_agent_execution_states) {
    if (state.phase !== "terminal") append(state.agent_round_id);
  }
  for (const slot of conversation.pending_agent_slots) {
    if (slot.status === "pending" || slot.status === "streaming") append(slot.agent_round_id);
  }
  return result;
}

/** 点击后立即复制目标，某个同步停止回调不得改变本批后续成员。 */
export function stopRoomAgentOutputs(
  activeAgentRoundIds: readonly string[],
  stopGeneration: (agentRoundId: string) => void,
): void {
  for (const agentRoundId of [...activeAgentRoundIds]) {
    stopGeneration(agentRoundId);
  }
}
