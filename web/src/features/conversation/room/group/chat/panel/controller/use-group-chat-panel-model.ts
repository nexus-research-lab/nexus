/**
 * INPUT: Group Chat props、共享 Session/Composer/Goal 资源与 Room Agent 时间线。
 * OUTPUT: 含稳定滚动、Feed、Composer、Goal 与外部权威 WorkGraph 资源的面板模型。
 * POS: Group Chat 有状态装配入口；共享会话控制器委托 room/shared/room-chat-panel-core。
 */
import { useEffect, useMemo } from "react";

import { useComposerGoalSubmissionReconciliation } from "@/features/conversation/shared/composer/composer-goal-submission-reconciliation";
import { useStableGroupMap } from "@/features/conversation/shared/timeline/stable-group-map";
import { useConversationPanelEnvironment } from "@/features/conversation/shared/use-conversation-panel-environment";
import {
  buildConversationActivityPatch,
  type ConversationSnapshotBuildInput,
} from "@/features/conversation/shared/use-conversation-snapshot-reporter";
import { buildRoomSharedSessionKey } from "@/lib/conversation/session-key";
import type { AgentConversationIdentity } from "@/types/agent/agent-conversation";
import type { RoomConversationSnapshotPayload } from "@/types/conversation/conversation";

import { useRoomChatSession } from "../../../../shared/room-chat-panel-core";
import { useRoomThreadSource } from "../../../thread/live/use-room-thread-source";
import { projectGroupAgentTimeline } from "../../feed/group-agent-timeline-model";
import type { ExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import type { Agent } from "@/types/agent/agent";
import type { RoomEventPayload } from "@/types/agent/agent-conversation";
import type { AgentRuntimeKind } from "@/types/settings/preferences";
import type { GroupChatPanelViewModel } from "../view/group-chat-panel-view";
import { buildGroupChatPanelViewModel, type RoomAgentDirectory } from "./group-chat-panel-projection";
import { useGroupChatComposerModel } from "./use-group-chat-composer-model";
import { useRoomGoalComposer } from "./use-room-goal-composer";

export interface GroupChatPanelProps {
  agentId: string | null;
  conversationId: string | null;
  currentAgentAvatar: string | null;
  currentAgentName: string | null;
  executionResource: ExecutionResource;
  initialDraft?: string | null;
  layout: "desktop" | "mobile";
  onConversationSnapshotChange?: (snapshot: RoomConversationSnapshotPayload) => void;
  onCreateConversation: (title?: string) => void | Promise<string | null>;
  onInitialDraftConsumed?: () => void;
  onExecutionTaskRunsChange?: (runs: ConversationTaskRun[]) => void;
  onOpenAgentContact?: (agentId: string) => void;
  onOpenSubagentTask?: (toolUseId: string, hostAgentId?: string | null) => void;
  onOpenWorkGraph?: () => void;
  onOpenWorkspaceFile?: (path: string) => void;
  onRoomEvent?: (eventType: string, data: RoomEventPayload) => void;
  roomHostAgentId: string | null;
  roomHostAutoReplyEnabled: boolean;
  roomId: string | null;
  roomMembers: Agent[];
  runtimeKind: AgentRuntimeKind;
}

function buildRoomSnapshot(input: ConversationSnapshotBuildInput): RoomConversationSnapshotPayload {
  return {
    ...buildConversationActivityPatch(input),
    conversation_id: input.scope_key,
    has_user_input: input.has_user_input,
    message_count: input.message_count,
    session_id: input.last_message.session_id ?? null,
  };
}

export function useGroupChatPanelModel({
  agentId, conversationId, currentAgentAvatar, currentAgentName, executionResource,
  initialDraft, layout, onConversationSnapshotChange, onCreateConversation,
  onExecutionTaskRunsChange, onInitialDraftConsumed, onOpenAgentContact,
  onOpenSubagentTask, onOpenWorkGraph, onOpenWorkspaceFile, onRoomEvent,
  roomHostAgentId, roomHostAutoReplyEnabled, roomId, roomMembers, runtimeKind,
}: GroupChatPanelProps): GroupChatPanelViewModel {
  const environment = useConversationPanelEnvironment(layout);
  const sessionKey = conversationId ? buildRoomSharedSessionKey(conversationId) : null;
  const goal = useRoomGoalComposer({ roomId, roomHostAgentId, roomMembers, sessionKey });
  const identity = useMemo<AgentConversationIdentity | null>(() => (
    conversationId && sessionKey
      ? { agent_id: agentId, chat_type: "group", conversation_id: conversationId, room_id: roomId, session_key: sessionKey }
      : null
  ), [agentId, conversationId, roomId, sessionKey]);

  const session = useRoomChatSession({
    buildSnapshot: buildRoomSnapshot,
    chatType: "group",
    debugName: "GroupChatPanel",
    identity,
    onConversationSnapshotChange,
    onGoalEvent: goal.refresh,
    onRoomEvent,
    snapshotScopeKey: conversationId,
  });

  useEffect(() => { onExecutionTaskRunsChange?.(session.taskRuns); }, [onExecutionTaskRunsChange, session.taskRuns]);

  const projectedTimeline = useMemo(
    () => projectGroupAgentTimeline({
      messageGroups: session.timeline.message_groups,
      pendingPermissionGroups: session.timeline.pending_permission_groups,
      pendingSlotGroups: session.timeline.pending_slot_groups,
      roomAgentExecutionStateGroups: session.timeline.room_agent_execution_state_groups,
      roundIds: session.timeline.feed_round_ids,
    }),
    [session.timeline],
  );
  // Agent 节点每次投影都会重建数组；并行流式时只让真正变化的节点重渲染。
  const nodeMessages = useStableGroupMap(projectedTimeline.messageGroups);
  const nodePermissions = useStableGroupMap(projectedTimeline.pendingPermissionGroups);
  const nodeSlots = useStableGroupMap(projectedTimeline.pendingSlotGroups);
  const nodeExecutionStates = useStableGroupMap(projectedTimeline.roomAgentExecutionStateGroups);
  const feedTimeline = useMemo(() => ({
    ...projectedTimeline,
    messageGroups: nodeMessages,
    pendingPermissionGroups: nodePermissions,
    pendingSlotGroups: nodeSlots,
    roomAgentExecutionStateGroups: nodeExecutionStates,
  }), [nodeExecutionStates, nodeMessages, nodePermissions, nodeSlots, projectedTimeline]);

  const directory = useMemo<RoomAgentDirectory>(() => {
    const avatars: Record<string, string | null> = {};
    const names: Record<string, string> = {};
    for (const member of roomMembers) {
      avatars[member.agent_id] = member.avatar ?? null;
      names[member.agent_id] = member.name;
    }
    return { avatars, names };
  }, [roomMembers]);

  const composer = useGroupChatComposerModel({
    agentId,
    conversation: session.conversation,
    conversationId,
    goal,
    initialDraft: initialDraft ?? null,
    onInitialDraftConsumed,
    roomId,
    roomMembers,
    runtimeKind,
    scrollToBottom: session.scroll.scrollToBottom,
    sessionKey: session.sessionKey,
  });
  const reconcileGoalSubmission = useComposerGoalSubmissionReconciliation(
    composer.draftScopeKey,
    session.conversation.messages,
  );

  useRoomThreadSource({
    agentAvatarMap: directory.avatars,
    agentNameMap: directory.names,
    conversationId,
    messageGroups: session.timeline.message_groups,
    onOpenWorkspaceFile,
    pendingPermissionGroups: session.timeline.pending_permission_groups,
    pendingSlotGroups: session.timeline.pending_slot_groups,
    roomAgentExecutionStateGroups: session.timeline.room_agent_execution_state_groups,
  });

  return buildGroupChatPanelViewModel({
    composer,
    currentAgentAvatar,
    currentAgentName,
    directory,
    environment,
    execution: executionResource,
    feedTimeline,
    goal,
    onCreateConversation,
    onGoalChange: reconcileGoalSubmission,
    onOpenAgentContact,
    onOpenSubagentTask,
    onOpenWorkGraph,
    onOpenWorkspaceFile,
    roomHostAgentId,
    roomHostAutoReplyEnabled,
    roomMembers,
    session,
  });
}
