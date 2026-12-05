/**
 * INPUT: Group Chat 会话、Room 目录、Goal、Composer 与面板环境。
 * OUTPUT: Feed、交接 mention、Goal 与精确会话选择上下文、统一回到底部动作和输入区的纯视图模型。
 * POS: Group Chat 控制器状态到纯视图 props 的唯一投影入口；共享片段委托 room/shared/room-chat-panel-core。
 */
import {
  buildConversationPanelFrameModel,
  type ConversationPanelEnvironment,
  type ConversationPanelSessionSource,
} from "@/features/conversation/shared/conversation-panel-model";
import { buildExecutionAgentDirectory } from "@/features/conversation/shared/execution/execution-process-model";
import { buildGoalActivityKey } from "@/features/conversation/shared/goal/goal-model";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import type { Agent } from "@/types/agent/agent";
import type {
  InputQueueItem,
  RoomPendingAgentSlotState,
  UseAgentConversationReturn,
} from "@/types/agent/agent-conversation";
import type { SessionRoundIndexItem } from "@/types/conversation/conversation";
import type { ExecutionView } from "@/types/conversation/execution";
import type { Goal } from "@/types/conversation/goal";

import {
  buildChatComposerInteraction,
  buildChatExecutionPanel,
  buildChatFeedRefs,
  type RoomChatScrollRefsSource,
} from "../../../../shared/room-chat-panel-core";
import type { GroupAgentTimelineProjection } from "../../feed/group-agent-timeline-model";
import type { GroupChatComposerModel, GroupChatPanelViewModel } from "../view/group-chat-panel-view";
import { projectRoomAgentHandoffStatuses } from "./room-handoff-status-model";
import type { RoomGoalComposerModel } from "./use-room-goal-composer";

export interface RoomAgentDirectory {
  avatars: Record<string, string | null>;
  names: Record<string, string>;
}

export function projectRoomPendingInputQueueItems(items: InputQueueItem[]): InputQueueItem[] {
  return items.filter((item) => item.source === "user");
}

export function projectRoomCollaborationActivity(
  items: readonly InputQueueItem[],
  slots: readonly RoomPendingAgentSlotState[],
): "active" | "queued" | null {
  if (slots.some((slot) => (
    slot.source === "agent_room_directed_message"
    && (slot.status === "pending" || slot.status === "streaming")
  ))) {
    return "active";
  }
  return items.some((item) => item.source === "agent_room_directed_message") ? "queued" : null;
}

type GroupChatSession = Omit<ConversationPanelSessionSource, "conversation" | "scroll"> & RoomChatScrollRefsSource & {
  conversation: ConversationPanelSessionSource["conversation"] & Pick<
    UseAgentConversationReturn,
    | "history_gap_after_round_id"
    | "input_queue_items"
    | "live_round_ids"
    | "messages"
    | "pending_agent_slots"
    | "pending_permissions"
    | "room_agent_execution_states"
    | "runtime_phase"
    | "send_permission_response"
    | "stop_generation"
    | "stopping_agent_round_ids"
  >;
  roundIndexItems: SessionRoundIndexItem[];
  taskRuns: ConversationTaskRun[];
};

interface BuildGroupChatPanelViewModelOptions {
  composer: GroupChatComposerModel;
  currentAgentAvatar: string | null;
  currentAgentName: string | null;
  directory: RoomAgentDirectory;
  environment: ConversationPanelEnvironment;
  execution: { dismiss: () => void; execution: ExecutionView | null };
  feedTimeline: GroupAgentTimelineProjection;
  goal: RoomGoalComposerModel;
  onCreateConversation: (title?: string) => void | Promise<string | null>;
  onGoalChange: (goal: Goal | null) => void;
  onOpenAgentContact?: (agentId: string) => void;
  onOpenSubagentTask?: (toolUseId: string, hostAgentId?: string | null) => void;
  onOpenWorkGraph?: () => void;
  onOpenWorkspaceFile?: (path: string) => void;
  roomHostAgentId: string | null;
  roomHostAutoReplyEnabled: boolean;
  roomMembers: Agent[];
  session: GroupChatSession;
}

export function buildGroupChatPanelViewModel({
  composer, currentAgentAvatar, currentAgentName, directory, environment,
  execution, feedTimeline, goal, onCreateConversation, onGoalChange,
  onOpenAgentContact, onOpenSubagentTask, onOpenWorkGraph, onOpenWorkspaceFile,
  roomHostAgentId, roomHostAutoReplyEnabled, roomMembers, session,
}: BuildGroupChatPanelViewModelOptions): GroupChatPanelViewModel {
  const frame = buildConversationPanelFrameModel(session, environment, directory.names);
  const { conversation, roundIndexItems, roundScrollRef, scroll, sessionKey } = session;
  return {
    ...frame,
    collaborationActivity: projectRoomCollaborationActivity(
      conversation.input_queue_items,
      conversation.pending_agent_slots,
    ),
    composer,
    composerInteraction: buildChatComposerInteraction({
      agentAvatarMap: directory.avatars,
      agentNameMap: directory.names,
      conversation,
    }),
    handoffStatuses: projectRoomAgentHandoffStatuses({
      executionStates: conversation.room_agent_execution_states,
      inputQueueItems: conversation.input_queue_items,
      messages: conversation.messages,
      pendingSlots: conversation.pending_agent_slots,
    }),
    feed: {
      isMobileLayout: environment.isMobileLayout,
      refs: buildChatFeedRefs(session),
      renderer: {
        agentAvatarMap: directory.avatars,
        agentNameMap: directory.names,
        currentAgentAvatar,
        currentAgentName,
        isLastRoundPendingPermissions: conversation.pending_permissions,
        onOpenAgentContact,
        onOpenSubagentTask,
        onOpenWorkspaceFile,
        onStopAgentRound: conversation.stop_generation,
        runtimePhase: conversation.runtime_phase,
        stoppingAgentRoundIds: conversation.stopping_agent_round_ids,
      },
      source: {
        historyGapAfterRoundId: conversation.history_gap_after_round_id,
        liveLayoutActive: scroll.liveLayoutActive,
        liveRoundIds: conversation.live_round_ids,
        messageGroups: feedTimeline.messageGroups,
        pendingPermissionGroups: feedTimeline.pendingPermissionGroups,
        pendingSlotGroups: feedTimeline.pendingSlotGroups,
        roomAgentExecutionStateGroups: feedTimeline.roomAgentExecutionStateGroups,
        rootRoundIds: feedTimeline.rootRoundIds,
        roundIds: feedTimeline.roundIds,
        roundIndexItems,
        scopeKey: sessionKey,
      },
    },
    executionPanel: buildChatExecutionPanel({
      directory: buildExecutionAgentDirectory(roomMembers),
      execution: execution.execution,
      onOpenGraph: onOpenWorkGraph,
      roundScrollRef,
    }),
    goalLead: {
      agentId: goal.leadAgentId,
      disabled: conversation.is_loading || roomMembers.length === 0,
      onChange: goal.setLeadAgentId,
      roomMembers,
      scopeKey: sessionKey ?? undefined,
    },
    goalPanel: {
      activityKey: buildGoalActivityKey(conversation.messages.length, conversation.is_loading, goal.refreshSequence),
      isLoading: conversation.is_loading,
      onGoalChange,
      roomHostAgentId,
      roomHostAutoReplyEnabled,
      roomMembers,
      sessionKey,
    },
    onCreateConversation,
    scrollToLatest: frame.scrollToLatest,
  };
}
