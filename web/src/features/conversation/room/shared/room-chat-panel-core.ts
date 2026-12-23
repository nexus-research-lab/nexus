/**
 * INPUT: DM 与 Group 共用的会话身份、事件回调、滚动引用、权限与执行状态。
 * OUTPUT: 统一会话控制 Hook（useRoomChatSession）及 Feed/Execution/Interaction/SessionSettings 投影工具。
 * POS: DM 与 Group 面板控制器共用的核心装配模块；不区分单/多成员视图细节。
 */
import { useCallback, type ComponentProps, type RefObject } from "react";

import type { ComposerInteractionSurfaceProps } from "@/features/conversation/shared/composer/components/interaction/composer-interaction-surface";
import type { ConversationPanelSessionSource } from "@/features/conversation/shared/conversation-panel-model";
import type { ExecutionProcessPanel } from "@/features/conversation/shared/execution/execution-process-panel";
import {
  isExecutionActivityVisible,
  type ExecutionAgentDirectory,
} from "@/features/conversation/shared/execution/execution-process-model";
import { useConversationSession } from "@/features/conversation/shared/session/use-conversation-session";
import { useConversationTaskRuns } from "@/features/conversation/shared/todos/use-conversation-todos";
import {
  useConversationSnapshotReporter,
  type ConversationSnapshotBuildInput,
} from "@/features/conversation/shared/use-conversation-snapshot-reporter";
import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";
import { coalescePendingPermissions } from "@/lib/conversation/pending-permission-match";
import { parseSessionKey } from "@/lib/conversation/session-key";
import type { Agent } from "@/types/agent/agent";
import type {
  AgentConversationDefaultDeliveryPolicy,
  AgentConversationDeliveryPolicy,
  AgentConversationIdentity,
  RoomEventPayload,
  UseAgentConversationReturn,
} from "@/types/agent/agent-conversation";
import type { ExecutionView } from "@/types/conversation/execution";
import type { MessageAttachment } from "@/types/conversation/message/attachment";
import type { AgentRuntimeKind } from "@/types/settings/preferences";

export type RoomChatScrollRefsSource = Pick<ConversationPanelSessionSource, "roundScrollRef"> & {
  scroll: ConversationPanelSessionSource["scroll"] & {
    bottomAnchorRef: RefObject<HTMLDivElement | null>;
    feedRef: RefObject<HTMLDivElement | null>;
    isBottomScrollActive: () => boolean;
    isFollowingLatest: () => boolean;
    isUserScrollActive: () => boolean;
    liveLayoutActive: boolean;
  };
};

export function useRoomChatSession<Snapshot>({
  buildSnapshot,
  chatType,
  debugName,
  identity,
  initialScrollAnchor,
  onConversationSnapshotChange,
  onGoalEvent,
  onRoomEvent,
  snapshotScopeKey,
  visibleAfterUnixMilli,
}: {
  buildSnapshot: (input: ConversationSnapshotBuildInput) => Snapshot;
  chatType: "dm" | "group";
  debugName: string;
  identity: AgentConversationIdentity | null;
  initialScrollAnchor?: "bottom" | "top";
  onConversationSnapshotChange?: (snapshot: Snapshot) => void;
  onGoalEvent: () => void;
  onRoomEvent?: (eventType: string, data: RoomEventPayload) => void;
  snapshotScopeKey?: string | null;
  visibleAfterUnixMilli?: number;
}) {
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
    chatType,
    debugName,
    identity,
    initialScrollAnchor,
    onRoomEvent: handleRoomEvent,
    visibleAfterUnixMilli,
  });
  const taskRuns = useConversationTaskRuns(session.conversation.messages, session.sessionKey);
  useConversationSnapshotReporter({
    build_snapshot: buildSnapshot,
    messages: session.conversation.messages,
    on_snapshot_change: onConversationSnapshotChange,
    scope_key: snapshotScopeKey !== undefined ? snapshotScopeKey : session.sessionKey,
  });
  return { ...session, taskRuns };
}

export function buildChatFeedRefs(session: RoomChatScrollRefsSource) {
  const { roundScrollRef, scroll } = session;
  return {
    bottomAnchorRef: scroll.bottomAnchorRef,
    feedRef: scroll.feedRef,
    isBottomScrollActive: scroll.isBottomScrollActive,
    isFollowingLatest: scroll.isFollowingLatest,
    isUserScrollActive: scroll.isUserScrollActive,
    roundScrollRef,
    scrollRef: scroll.scrollRef,
  };
}

export function buildChatComposerInteraction({
  agentAvatarMap,
  agentNameMap,
  conversation,
  fallbackAgentId,
}: {
  agentAvatarMap?: Record<string, string | null>;
  agentNameMap: Record<string, string>;
  conversation: Pick<UseAgentConversationReturn, "pending_permissions" | "send_permission_response">;
  fallbackAgentId?: string | null;
}): ComposerInteractionSurfaceProps {
  return {
    agentAvatarMap,
    agentNameMap,
    fallbackAgentId,
    onResponse: conversation.send_permission_response,
    permissions: coalescePendingPermissions(conversation.pending_permissions),
  };
}

export function buildChatExecutionPanel({
  directory,
  execution,
  onOpenGraph,
  roundScrollRef,
}: {
  directory: ExecutionAgentDirectory;
  execution: ExecutionView | null;
  onOpenGraph?: () => void;
  roundScrollRef: ConversationPanelSessionSource["roundScrollRef"];
}): ComponentProps<typeof ExecutionProcessPanel> | null {
  if (!isExecutionActivityVisible(execution)) {
    return null;
  }
  return {
    directory,
    execution,
    onNavigateToRound: (roundId: string) => {
      roundScrollRef.current?.scrollToRoundId(roundId, {
        align: "focus",
        behavior: "smooth",
        target: "round",
      });
    },
    onOpenGraph,
  };
}

export function buildComposerSessionSettingTarget(agent: Agent, sessionKey: string) {
  return {
    agentId: agent.agent_id,
    avatar: agent.avatar,
    defaultConnectorIds: agent.options.connector_ids,
    defaultModel: agent.options.model,
    // 与宿主默认一致：桌面助手由用户当面使用，未另选时为完全访问。
    defaultPermissionMode: parseSessionKey(sessionKey).ref?.startsWith("desktop-assist-")
      ? "bypassPermissions" : agent.options.permission_mode,
    defaultProvider: agent.options.provider,
    name: agent.name,
    sessionKey,
  };
}

export type SharedComposerConversation = Pick<
  UseAgentConversationReturn,
  | "command_catalog"
  | "context_usage"
  | "enqueue_input_queue_message"
  | "guide_input_queue_message"
  | "input_queue_items"
  | "is_history_loading"
  | "is_loading"
  | "is_session_loading"
  | "messages"
  | "runtime_phase"
  | "send_message"
  | "set_goal"
  | "stop_generation"
  | "ws_state"
>;

export function buildBaseChatComposerProps({
  conversation,
  defaultDeliveryPolicy,
  draftScopeKey,
  handlers,
  historyScopeKey,
  runtimeKind,
  sessionKey,
}: {
  conversation: SharedComposerConversation;
  defaultDeliveryPolicy: AgentConversationDefaultDeliveryPolicy;
  draftScopeKey: string;
  handlers: {
    handlePrepareAttachments: (files: File[]) => Promise<MessageAttachment[]>;
    handleSendMessage: (
      content: string,
      deliveryPolicy: AgentConversationDeliveryPolicy,
      attachments?: MessageAttachment[],
      targetAgentIds?: string[],
    ) => Promise<void>;
  };
  historyScopeKey: string;
  runtimeKind: AgentRuntimeKind;
  sessionKey: string | null;
}) {
  return {
    commandCatalog: conversation.command_catalog,
    contextUsage: conversation.context_usage,
    continuationMessages: conversation.messages,
    continuationReady: !conversation.is_history_loading && !conversation.is_session_loading && conversation.ws_state === "connected",
    defaultDeliveryPolicy,
    draftScopeKey,
    historyScopeKey,
    isLoading: conversation.is_loading,
    onGuideQueuedMessage: conversation.guide_input_queue_message,
    onPrepareAttachments: handlers.handlePrepareAttachments,
    onSendMessage: handlers.handleSendMessage,
    runtimeKind,
    runtimePhase: conversation.runtime_phase,
    tourAnchor: CONVERSATION_TOUR_ANCHORS.composer,
    workGraphSessionKey: sessionKey ?? undefined,
  };
}
