import type { ComponentProps } from "react";

import { isMainAgent } from "@/config/runtime-options";
import { buildComposerDraftScopeKey } from "@/features/conversation/shared/composer/composer-draft-scope";
import { buildRoomSharedSessionKey } from "@/lib/conversation/session-key";
import type { AgentConversationIdentity } from "@/types/agent/agent-conversation";
import type { SubagentTaskSource } from "@/types/conversation/conversation";

import type { RoomSurfaceSharedProps } from "./layout/room-surface-layout-types";
import type { RoomChatSurface } from "./room-chat-surface";

export function resolveRoomSubagentTaskSource({
  conversationId,
  isDm,
  roomId,
  sessionIdentity,
}: {
  conversationId: string | null;
  isDm: boolean;
  roomId: string | null;
  sessionIdentity: AgentConversationIdentity | null;
}): SubagentTaskSource | null {
  if (isDm) {
    const sessionKey = sessionIdentity?.session_key?.trim();
    return sessionKey ? { kind: "session", session_key: sessionKey } : null;
  }
  if (!roomId || !conversationId) {
    return null;
  }
  return { kind: "room", room_id: roomId, conversation_id: conversationId };
}

export function deriveRoomSurfaceScope({
  conversationId,
  currentAgent,
  currentAgentSessionIdentity,
  currentRoomType,
  roomId,
}: Pick<
  RoomSurfaceSharedProps,
  "conversationId" | "currentAgent" | "currentAgentSessionIdentity" | "currentRoomType" | "roomId"
>) {
  const isDm = currentRoomType === "dm";
  const isMainWindow = isDm && isMainAgent(currentAgent.agent_id);
  const composerSessionKey = isDm
    ? currentAgentSessionIdentity?.session_key?.trim() || null
    : conversationId
      ? buildRoomSharedSessionKey(conversationId)
      : null;
  const composerDraftScopeKey = buildComposerDraftScopeKey({
    agentId: isDm ? currentAgent.agent_id : null,
    roomId: isDm ? null : roomId,
    sessionKey: composerSessionKey,
  });
  return { composerDraftScopeKey, composerSessionKey, isDm, isMainWindow };
}

export function pickRoomChatSurfaceBaseProps(
  props: RoomSurfaceSharedProps,
): Omit<
  ComponentProps<typeof RoomChatSurface>,
  "layout" | "onOpenSubagentTask" | "onOpenThread" | "onOpenWorkGraph" | "onOpenWorkspaceFile"
> {
  return {
    conversationId: props.conversationId,
    currentAgent: props.currentAgent,
    currentAgentSessionIdentity: props.currentAgentSessionIdentity,
    currentRoomType: props.currentRoomType,
    executionResource: props.executionResource,
    initialDraft: props.initialDraft ?? null,
    onConversationSnapshotChange: props.onConversationSnapshotChange,
    onCreateConversation: props.onCreateConversation,
    onExecutionTaskRunsChange: props.onExecutionTaskRunsChange,
    onInitialDraftConsumed: props.onInitialDraftConsumed,
    onOpenAgentContact: props.onOpenAgentContact,
    onRoomEvent: props.onRoomEvent,
    roomHostAgentId: props.roomHostAgentId,
    roomHostAutoReplyEnabled: props.roomHostAutoReplyEnabled,
    roomId: props.roomId,
    roomMembers: props.roomMembers,
    runtimeKind: props.runtimeKind,
  };
}
