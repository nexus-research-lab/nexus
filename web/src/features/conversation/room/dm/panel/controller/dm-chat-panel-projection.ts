/**
 * INPUT: DM 会话（含自身 TaskRun 投影）、当前 Agent、Goal、Composer、嵌入编辑器身份与面板环境。
 * OUTPUT: Feed、Goal、带来源的进程和输入区纯视图模型。
 * POS: DM Chat 控制器状态到纯视图 props 的唯一投影入口；共享片段委托 room/shared/room-chat-panel-core。
 */
import {
  buildConversationPanelFrameModel,
  type ConversationPanelEnvironment,
  type ConversationPanelSessionSource,
} from "@/features/conversation/shared/conversation-panel-model";
import type { ExecutionAgentDirectory } from "@/features/conversation/shared/execution/execution-process-model";
import { buildGoalActivityKey } from "@/features/conversation/shared/goal/goal-model";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import type { UseAgentConversationReturn } from "@/types/agent/agent-conversation";
import type { SessionRoundIndexItem } from "@/types/conversation/conversation";
import type { ExecutionView } from "@/types/conversation/execution";
import type { Goal } from "@/types/conversation/goal";

import {
  buildChatComposerInteraction,
  buildChatExecutionPanel,
  buildChatFeedRefs,
  type RoomChatScrollRefsSource,
} from "../../../shared/room-chat-panel-core";
import type { DmChatComposerModel, DmChatPanelViewModel } from "../view/dm-chat-panel-view-model";

type DmChatSession = Omit<ConversationPanelSessionSource, "conversation" | "scroll"> & RoomChatScrollRefsSource & {
  conversation: ConversationPanelSessionSource["conversation"] & Pick<
    UseAgentConversationReturn,
    "history_gap_after_round_id" | "live_round_ids" | "messages" | "pending_permissions" | "runtime_phase" | "send_permission_response"
  >;
  roundIndexItems: SessionRoundIndexItem[];
  taskRuns: ConversationTaskRun[];
};

interface BuildDmChatPanelViewModelOptions {
  composer: DmChatComposerModel;
  conversationId: string | null;
  currentAgentAvatar: string | null;
  currentAgentName: string | null;
  /** 非 null 即嵌入编辑器：隐藏 Execution 活动层。 */
  embeddedIntroduction: DmChatPanelViewModel["embeddedIntroduction"];
  environment: ConversationPanelEnvironment;
  execution: { dismiss: () => void; execution: ExecutionView | null };
  goal: { refreshSequence: number };
  goalScopeLabel: string;
  historyDividerLabel: string;
  introduction: DmChatPanelViewModel["introduction"];
  onEditLastUserMessage: (messageId: string, content: string) => void;
  onGoalChange: (goal: Goal | null) => void;
  onOpenAgentContact?: (agentId: string) => void;
  onOpenSubagentTask?: (toolUseId: string, hostAgentId?: string | null) => void;
  onOpenWorkGraph?: () => void;
  onOpenWorkspaceFile?: (path: string) => void;
  session: DmChatSession;
  workspaceAgentId: string | null;
}

export function buildDmChatPanelViewModel({
  composer, conversationId, currentAgentAvatar, currentAgentName,
  embeddedIntroduction, environment, execution, goal, goalScopeLabel,
  historyDividerLabel, introduction, onEditLastUserMessage, onGoalChange,
  onOpenAgentContact, onOpenSubagentTask, onOpenWorkGraph, onOpenWorkspaceFile,
  session, workspaceAgentId,
}: BuildDmChatPanelViewModelOptions): DmChatPanelViewModel {
  const embedded = embeddedIntroduction !== null;
  const agentNameMap = workspaceAgentId && currentAgentName ? { [workspaceAgentId]: currentAgentName } : {};
  const directory: ExecutionAgentDirectory = workspaceAgentId
    ? { [workspaceAgentId]: { avatar: currentAgentAvatar, id: workspaceAgentId, name: currentAgentName || workspaceAgentId } }
    : {};
  const { conversation, roundIndexItems, roundScrollRef, scroll, sessionKey, timeline } = session;

  return {
    ...buildConversationPanelFrameModel(session, environment, agentNameMap),
    conversationId,
    embedded,
    embeddedIntroduction,
    introduction,
    composer,
    composerInteraction: buildChatComposerInteraction({
      agentAvatarMap: workspaceAgentId ? { [workspaceAgentId]: currentAgentAvatar } : undefined,
      agentNameMap,
      conversation,
      fallbackAgentId: workspaceAgentId,
    }),
    feed: {
      isMobileLayout: environment.isMobileLayout,
      refs: buildChatFeedRefs(session),
      renderer: {
        currentAgentAvatar, currentAgentName, historyDividerLabel,
        onEditLastUserMessage, onOpenAgentContact, onOpenSubagentTask, onOpenWorkspaceFile, workspaceAgentId,
      },
      source: {
        historyGapAfterRoundId: conversation.history_gap_after_round_id,
        liveLayoutActive: scroll.liveLayoutActive,
        liveRoundIds: conversation.live_round_ids,
        messageGroups: timeline.message_groups,
        pendingPermissions: conversation.pending_permissions,
        roundIds: timeline.feed_round_ids,
        roundIndexItems,
        runtimePhase: conversation.runtime_phase,
        scopeKey: sessionKey,
      },
    },
    executionPanel: embedded
      ? null
      : buildChatExecutionPanel({ directory, execution: execution.execution, onOpenGraph: onOpenWorkGraph, roundScrollRef }),
    goalPanel: {
      activityKey: buildGoalActivityKey(conversation.messages.length, conversation.is_loading, goal.refreshSequence),
      isGenerating: conversation.is_loading,
      onGoalChange,
      scopeLabel: goalScopeLabel,
      sessionKey,
    },
  };
}
