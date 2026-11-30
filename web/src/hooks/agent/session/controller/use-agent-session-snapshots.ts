/**
 * INPUT: 当前/后台 Session 的可恢复消息与易失运行态。
 * OUTPUT: 受限后台消息缓存和按 Session 隔离的易失快照恢复。
 * POS: Session 切换时的非 canonical 浏览器恢复层。
 */
import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";

import {
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
  subscribeAuthOwnerScopeGeneration,
} from "@/shared/auth/auth-owner-generation";
import type { Message } from "@/types/conversation/message/entity";
import type { RoomPendingAgentSlotState } from "@/types/agent/agent-conversation";

import {
  mergeLoadedMessages,
  upsertMessage,
} from "../../message/message-collection-model";
import type { ConversationReliabilityController } from "../../reliability/use-conversation-reliability";
import { boundLoadedMessages } from "../../message/message-window-model";
import {
  isRecoverableMessage,
  type AgentConversationRuntimeSnapshot,
} from "../../runtime/model/conversation-runtime-state";
import {
  buildVolatileConversationSnapshot,
  mergePendingAgentSlots,
} from "../../runtime/snapshot/conversation-volatile-model";
import {
  readVolatileConversationSnapshot,
  removeVolatileConversationSnapshot,
  writeVolatileConversationSnapshot,
} from "../../runtime/snapshot/conversation-volatile-storage";

interface UseAgentSessionSnapshotsOptions {
  chatType: "dm" | "group";
  messages: Message[];
  pendingAgentSlots: RoomPendingAgentSlotState[];
  reconcileRuntimeStateFromSnapshot: (messages: Message[]) => void;
  runtimeSnapshot: AgentConversationRuntimeSnapshot;
  sessionKey: string | null;
  reliability: ConversationReliabilityController;
  setMessages: Dispatch<SetStateAction<Message[]>>;
  setPendingAgentSlots: Dispatch<SetStateAction<RoomPendingAgentSlotState[]>>;
}

export function useAgentSessionSnapshots({
  chatType,
  messages,
  pendingAgentSlots,
  reconcileRuntimeStateFromSnapshot,
  runtimeSnapshot,
  sessionKey,
  reliability,
  setMessages,
  setPendingAgentSlots,
}: UseAgentSessionSnapshotsOptions): {
  backgroundMessagesRef: RefObject<Map<string, Message[]>>;
  onBackgroundMessage: (targetSessionKey: string, message: Message) => void;
  restoreVolatileSessionSnapshot: (
    targetSessionKey: string,
    baseMessages: Message[],
  ) => boolean;
} {
  const backgroundMessagesRef = useRef<Map<string, Message[]>>(new Map());
  // 整个挂载生命周期只属于创建它的 owner；身份推进后保持 stale，直到卸载。
  const ownerGenerationRef = useRef(captureAuthOwnerScopeGeneration());

  const onBackgroundMessage = useCallback((
    targetSessionKey: string,
    message: Message,
  ): void => {
    if (!isAuthOwnerScopeGenerationCurrent(ownerGenerationRef.current)) {
      return;
    }
    if (!isRecoverableMessage(message)) {
      return;
    }
    const currentMessages = backgroundMessagesRef.current.get(targetSessionKey)
      ?? [];
    backgroundMessagesRef.current.set(
      targetSessionKey,
      boundLoadedMessages(upsertMessage(currentMessages, message)),
    );
  }, []);

  const restoreVolatileSessionSnapshot = useCallback((
    targetSessionKey: string,
    baseMessages: Message[],
  ): boolean => {
    const snapshot = readVolatileConversationSnapshot(
      targetSessionKey,
      ownerGenerationRef.current,
    );
    if (!snapshot) {
      return false;
    }

    // 调用方刚同步提交了 baseMessages；在此显式合并，避免从可能被
    // React 延迟执行的 updater 中读取结果，导致对账拿到未合并的快照。
    const restoredMessages = boundLoadedMessages(
      mergeLoadedMessages(snapshot.messages, baseMessages),
    );
    setMessages(restoredMessages);
    setPendingAgentSlots((currentSlots) => (
      mergePendingAgentSlots(snapshot.pending_agent_slots, currentSlots)
    ));
    reliability.reconcileSession(targetSessionKey, restoredMessages, chatType);
    reconcileRuntimeStateFromSnapshot(restoredMessages);
    return (
      restoredMessages.length > 0
      || snapshot.pending_agent_slots.length > 0
    );
  }, [
    chatType,
    reconcileRuntimeStateFromSnapshot,
    reliability,
    setMessages,
    setPendingAgentSlots,
  ]);

  useEffect(() => subscribeAuthOwnerScopeGeneration(() => {
    backgroundMessagesRef.current.clear();
  }), []);

  useEffect(() => {
    if (!sessionKey) {
      return;
    }
    const snapshot = buildVolatileConversationSnapshot(
      messages,
      runtimeSnapshot,
      pendingAgentSlots,
    );
    if (snapshot) {
      writeVolatileConversationSnapshot(
        sessionKey,
        snapshot,
        ownerGenerationRef.current,
      );
      return;
    }
    removeVolatileConversationSnapshot(sessionKey, ownerGenerationRef.current);
  }, [messages, pendingAgentSlots, runtimeSnapshot, sessionKey]);

  return {
    backgroundMessagesRef,
    onBackgroundMessage,
    restoreVolatileSessionSnapshot,
  };
}
