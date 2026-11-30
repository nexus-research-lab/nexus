/**
 * INPUT: Session controller 的 refs、state setters 与快照回调。
 * OUTPUT: 稳定的 Session lifecycle command context。
 * POS: controller 到纯 lifecycle 状态机的依赖适配层。
 */
import { useMemo } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";

import type { Message } from "@/types/conversation/message/entity";
import type { RoomPendingAgentSlotState } from "@/types/agent/agent-conversation";
import type {
  AgentConversationIdentity,
  InputQueueItem,
} from "@/types/agent/agent-conversation";
import type { PendingPermission } from "@/types/conversation/interaction/permission";

import { loadedMessageRoundIds } from "../../message/message-window-model";
import type { AgentConversationLifecycleContext } from "../conversation-lifecycle";
import type { AgentConversationHistoryCursor } from "../conversation-history-model";
import type { ConversationReliabilityController } from "../../reliability/use-conversation-reliability";

interface UseAgentSessionLifecycleContextOptions {
  activeSessionKeyRef: RefObject<string | null>;
  backgroundMessagesRef: RefObject<Map<string, Message[]>>;
  commitHistoryCursor: (
    cursor: AgentConversationHistoryCursor,
    hasMore: boolean,
  ) => void;
  identity: AgentConversationIdentity | null;
  loadAbortControllerRef: RefObject<AbortController | null>;
  loadRequestIdRef: RefObject<number>;
  reconcileRuntimeStateFromSnapshot: (messages: Message[]) => void;
  restoreVolatileSessionSnapshot: (sessionKey: string, baseMessages: Message[]) => boolean;
  reliability: ConversationReliabilityController;
  setInputQueueItems: Dispatch<SetStateAction<InputQueueItem[]>>;
  setIsSessionLoading: Dispatch<SetStateAction<boolean>>;
  setMessages: Dispatch<SetStateAction<Message[]>>;
  setPendingAgentSlots: Dispatch<SetStateAction<RoomPendingAgentSlotState[]>>;
  setPendingPermissions: Dispatch<SetStateAction<PendingPermission[]>>;
  setSessionKey: Dispatch<SetStateAction<string | null>>;
}

export function useAgentSessionLifecycleContext({
  activeSessionKeyRef,
  backgroundMessagesRef,
  commitHistoryCursor,
  identity,
  loadAbortControllerRef,
  loadRequestIdRef,
  reconcileRuntimeStateFromSnapshot,
  restoreVolatileSessionSnapshot,
  reliability,
  setInputQueueItems,
  setIsSessionLoading,
  setMessages,
  setPendingAgentSlots,
  setPendingPermissions,
  setSessionKey,
}: UseAgentSessionLifecycleContextOptions): AgentConversationLifecycleContext {
  return useMemo<AgentConversationLifecycleContext>(() => ({
    identity,
    refs: {
      activeSessionKey: activeSessionKeyRef,
      backgroundMessages: backgroundMessagesRef,
      loadAbortController: loadAbortControllerRef,
      loadRequestId: loadRequestIdRef,
    },
    state: {
      reliability,
      setInputQueueItems,
      setIsSessionLoading,
      setMessages,
      setPendingAgentSlots,
      setPendingPermissions,
      setSessionKey,
    },
    restoreVolatileSessionSnapshot,
    onSessionMessagesLoaded: (loadedMessages, meta) => {
      if (!meta.isReload) {
        commitHistoryCursor({
          before_round_id: meta.nextBeforeRoundId,
          before_round_timestamp: meta.nextBeforeRoundTimestamp,
          start_round_id: meta.hasMoreHistory
            ? null
            : loadedMessageRoundIds(loadedMessages)[0] ?? null,
        }, meta.hasMoreHistory);
      }
      reconcileRuntimeStateFromSnapshot(loadedMessages);
    },
  }), [
    activeSessionKeyRef,
    backgroundMessagesRef,
    commitHistoryCursor,
    identity,
    loadAbortControllerRef,
    loadRequestIdRef,
    reconcileRuntimeStateFromSnapshot,
    restoreVolatileSessionSnapshot,
    reliability,
    setInputQueueItems,
    setIsSessionLoading,
    setMessages,
    setPendingAgentSlots,
    setPendingPermissions,
    setSessionKey,
  ]);
}
