import { useCallback } from "react";

import { isMainAgent } from "@/config/runtime-options";
import { useConversationSession } from "@/features/conversation/shared/session/use-conversation-session";
import {
  useConversationTaskRuns,
  useConversationTodos,
} from "@/features/conversation/shared/todos/use-conversation-todos";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import {
  buildConversationActivityPatch,
  useConversationSnapshotReporter,
  type ConversationSnapshotBuildInput,
} from "@/features/conversation/shared/use-conversation-snapshot-reporter";
import type {
  AgentConversationIdentity,
  RoomEventPayload,
} from "@/types/agent/agent-conversation";
import type { SessionSnapshotPayload } from "@/types/conversation/conversation";
import type { Message } from "@/types/conversation/message/entity";
import type { TodoItem } from "@/types/conversation/todo";

interface UseDmChatSessionControllerOptions {
  identity: AgentConversationIdentity | null;
  initialScrollAnchor?: "bottom" | "top";
  onConversationSnapshotChange?: (snapshot: SessionSnapshotPayload) => void;
  onGoalEvent: () => void;
  onRoomEvent?: (eventType: string, data: RoomEventPayload) => void;
  visibleAfterUnixMilli?: number;
}

export function useDmChatSessionController({
  identity,
  initialScrollAnchor,
  onConversationSnapshotChange,
  onGoalEvent,
  onRoomEvent,
  visibleAfterUnixMilli,
}: UseDmChatSessionControllerOptions) {
  const handleRoomEvent = useCallback(
    (eventType: string, data: RoomEventPayload): void => {
      if (eventType.startsWith("goal_")) {
        onGoalEvent();
      }
      onRoomEvent?.(eventType, data);
    },
    [onGoalEvent, onRoomEvent],
  );
  const session = useConversationSession({
    chatType: "dm",
    debugName: "DmChatPanel",
    identity,
    initialScrollAnchor,
    onRoomEvent: handleRoomEvent,
    pendingInputsInline: isMainAgent(identity?.agent_id ?? ""),
    visibleAfterUnixMilli,
  });

  const { taskRuns, todos } = useDmConversationObservers({
    identity,
    messages: session.conversation.messages,
    onConversationSnapshotChange,
      sessionKey: session.sessionKey,
  });

  return {
    ...session,
    taskRuns,
    todos,
  };
}

function useDmConversationObservers({
  identity,
  messages,
  onConversationSnapshotChange,
  sessionKey,
}: {
  identity: AgentConversationIdentity | null;
  messages: Message[];
  onConversationSnapshotChange?: (snapshot: SessionSnapshotPayload) => void;
  sessionKey: string | null;
}): { taskRuns: ConversationTaskRun[]; todos: TodoItem[] } {
  const todos = useConversationTodos(messages, sessionKey);
  const taskRuns = useConversationTaskRuns(messages, sessionKey);
  const buildSnapshot = useCallback(
    (input: ConversationSnapshotBuildInput) => buildDmSnapshot(input, identity),
    [identity],
  );
  useConversationSnapshotReporter({
    build_snapshot: buildSnapshot,
    messages,
    on_snapshot_change: onConversationSnapshotChange,
    scope_key: sessionKey,
  });
  return { taskRuns, todos };
}

function buildDmSnapshot(
  input: ConversationSnapshotBuildInput,
  identity: AgentConversationIdentity | null,
): SessionSnapshotPayload {
  const snapshotIdentity = projectDmSnapshotIdentity(identity);
  return {
    ...snapshotIdentity,
    ...buildConversationActivityPatch(input),
    has_user_input: input.has_user_input,
    message_count: input.message_count,
    session_id: input.last_message.session_id ?? null,
    session_key: input.scope_key,
  };
}

type DmSnapshotIdentity = Pick<
  SessionSnapshotPayload,
  "agent_id" | "conversation_id" | "room_id" | "room_session_id"
>;

const EMPTY_DM_SNAPSHOT_IDENTITY: DmSnapshotIdentity = {
  agent_id: null,
  conversation_id: null,
  room_id: null,
  room_session_id: null,
};

function projectDmSnapshotIdentity(
  identity: AgentConversationIdentity | null,
): DmSnapshotIdentity {
  if (!identity) {
    return EMPTY_DM_SNAPSHOT_IDENTITY;
  }
  return {
    agent_id: identity.agent_id ?? null,
    conversation_id: identity.conversation_id ?? null,
    room_id: identity.room_id ?? null,
    room_session_id: identity.room_session_id ?? null,
  };
}
