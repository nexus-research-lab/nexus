"use client";

/**
 * INPUT: 当前 Room/DM conversation identity、共享聊天 surface 与 session-scoped realtime events。
 * OUTPUT: 聊天/工作区/WorkGraph 共用布局和原右栏尺寸命令，以及只由 execution_invalidated 驱动的 ExecutionResource revision。
 * POS: Room 页面桌面与移动 Surface 的资源组合根；不从 message/round/Goal 活动猜测图变化。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { ExecutionContinuationProvider } from "@/features/conversation/shared/execution/execution-continuation-context";
import { useExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import { useMediaQuery } from "@/shared/lib/react/use-media-query";
import { useDefaultAgentRuntimeKind } from "@/hooks/settings/use-default-agent-runtime-kind";
import { APP_NARROW_VIEWPORT_MEDIA_QUERY } from "@/lib/layout/home-layout";
import { buildRoomSharedSessionKey } from "@/lib/conversation/session-key";
import type { FinalConversationReplacementHandler } from "@/features/navigation/conversation-tabs/final-conversation-replacement";
import type { RoomDialogSubmission } from "@/features/conversation/room/members/create-room-dialog";
import { Agent } from "@/types/agent/agent";
import { AgentConversationIdentity } from "@/types/agent/agent-conversation";
import { ConversationSnapshotPayload, RoomConversationView } from "@/types/conversation/conversation";
import { normalizeAgentRuntimeKind } from "@/types/settings/preferences";
import { TodoItem } from "@/types/conversation/todo";

import { RoomMobileSurface } from "./mobile/room-mobile-surface";
import { RoomSurfaceLayout } from "./layout/room-surface-layout";
import type { RoomExternalSessionsReliability } from "./layout/room-surface-layout-types";

interface RoomSurfaceShellProps {
  currentAgent: Agent;
  currentRoomType: string;
  roomId: string | null;
  roomAvatar?: string | null;
  roomMembers: Agent[];
  availableRoomAgents: Agent[];
  currentRoomTitle: string;
  roomSkillNames: string[];
  roomHostAgentId: string | null;
  roomHostAutoReplyEnabled: boolean;
  roomPrivateMessagesEnabled: boolean;
  currentRoomConversation: RoomConversationView | null;
  currentAgentSessionIdentity: AgentConversationIdentity | null;
  conversationId: string | null;
  currentRoomConversations: RoomConversationView[];
  activeWorkspacePath: string | null;
  initialDraft?: string | null;
  onInitialDraftConsumed?: () => void;
  sidePanelWidthPercent: number;
  currentTodos: TodoItem[];
  externalSessionsReliability: RoomExternalSessionsReliability;
  onBackToDirectory: () => void;
  onCreateConversation: (title?: string) => Promise<string | null>;
  onReplaceFinalConversation: FinalConversationReplacementHandler;
  onSelectConversation: (conversationId: string) => void;
  onCloseConversation: (conversationId: string) => Promise<void>;
  onDeleteConversation: (conversationId: string) => Promise<string | null>;
  onForkConversation: (
    conversationId: string,
    roundId: string,
  ) => Promise<string | null>;
  onManageRoom: (submission: RoomDialogSubmission) => Promise<void>;
  onOpenAgentContact?: (agentId: string) => void;
  onOpenMemberManager: () => Promise<void>;
  onUpdateConversationTitle: (conversationId: string, title: string) => Promise<void>;
  onOpenWorkspaceFile: (path: string | null, workspaceAgentId?: string | null) => void;
  onSidePanelWidthChange: (percent: number) => void;
  onTodosChange: (todos: TodoItem[]) => void;
  onConversationSnapshotChange: (snapshot: ConversationSnapshotPayload) => void;
  onRoomEvent?: (eventType: string, data: import("@/types/agent/agent-conversation").RoomEventPayload) => void;
}

export function RoomSurfaceShell({
  currentAgent,
  currentRoomType,
  roomId,
  roomAvatar,
  roomMembers,
  availableRoomAgents,
  currentRoomTitle,
  roomSkillNames,
  roomHostAgentId,
  roomHostAutoReplyEnabled,
  roomPrivateMessagesEnabled,
  currentRoomConversation,
  currentAgentSessionIdentity,
  conversationId,
  currentRoomConversations,
  activeWorkspacePath,
  initialDraft,
  onInitialDraftConsumed,
  sidePanelWidthPercent,
  currentTodos,
  externalSessionsReliability,
  onBackToDirectory,
  onCreateConversation,
  onReplaceFinalConversation,
  onSelectConversation,
  onCloseConversation,
  onDeleteConversation,
  onForkConversation,
  onManageRoom,
  onOpenAgentContact,
  onOpenMemberManager,
  onUpdateConversationTitle,
  onOpenWorkspaceFile,
  onSidePanelWidthChange,
  onTodosChange,
  onConversationSnapshotChange,
  onRoomEvent,
}: RoomSurfaceShellProps) {
  const isConversationFocusMode = useMediaQuery(
    APP_NARROW_VIEWPORT_MEDIA_QUERY,
  );
  const [stableConversationFocusMode, setStableConversationFocusMode] = useState(
    isConversationFocusMode,
  );
  useEffect(() => {
    if (stableConversationFocusMode === isConversationFocusMode) {
      return;
    }
    const timer = window.setTimeout(() => {
      setStableConversationFocusMode(isConversationFocusMode);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isConversationFocusMode, stableConversationFocusMode]);
  const defaultRuntimeKind = useDefaultAgentRuntimeKind();
  const [executionEventRevision, setExecutionEventRevision] = useState(0);
  const handleRoomEvent = useCallback<NonNullable<RoomSurfaceShellProps["onRoomEvent"]>>(
    (eventType, data) => {
      if (eventType === "execution_invalidated") {
        setExecutionEventRevision((current) => current + 1);
      }
      onRoomEvent?.(eventType, data);
    },
    [onRoomEvent],
  );
  const storedRuntimeKind = currentRoomConversation?.options.runtime_kind;
  const runtimeKind = typeof storedRuntimeKind === "string"
    ? normalizeAgentRuntimeKind(storedRuntimeKind)
    : defaultRuntimeKind;
  const executionSessionKey = currentRoomType === "dm"
    ? currentAgentSessionIdentity?.session_key ?? null
    : conversationId
    ? buildRoomSharedSessionKey(conversationId)
    : null;
  const [executionTaskRunState, setExecutionTaskRunState] = useState<{
    sessionKey: string | null;
    runs: ConversationTaskRun[];
  }>({ sessionKey: null, runs: [] });
  const executionTaskRuns = executionTaskRunState.sessionKey === executionSessionKey
    ? executionTaskRunState.runs
    : [];
  const executionResource = useExecutionResource({
    invalidationKey: executionEventRevision,
    sessionKey: executionSessionKey,
  });
  const handleExecutionTaskRunsChange = useCallback((runs: ConversationTaskRun[]) => {
    setExecutionTaskRunState({ sessionKey: executionSessionKey, runs });
  }, [executionSessionKey]);

  const navigationGeneration = useRef(0);
  useLayoutEffect(() => {
    navigationGeneration.current += 1;
    return () => { navigationGeneration.current += 1; };
  }, [roomId, conversationId, currentAgent.agent_id]);

  const handleForkConversationInShell = useCallback(async (roundId: string) => {
    if (!conversationId) {
      return;
    }
    const generation = navigationGeneration.current;
    const nextConversationId = await onForkConversation(conversationId, roundId);
    if (!nextConversationId || generation !== navigationGeneration.current) {
      return;
    }
    onSelectConversation(nextConversationId);
  }, [conversationId, onForkConversation, onSelectConversation]);

  if (stableConversationFocusMode) {
    return (
      <ExecutionContinuationProvider resource={executionResource}><RoomMobileSurface
        activeWorkspacePath={activeWorkspacePath}
        availableRoomAgents={availableRoomAgents}
        key={roomId ?? currentAgent.agent_id}
        currentAgent={currentAgent}
        currentRoomType={currentRoomType}
        roomId={roomId}
        roomMembers={roomMembers}
        roomHostAgentId={roomHostAgentId}
        roomHostAutoReplyEnabled={roomHostAutoReplyEnabled}
        currentRoomConversation={currentRoomConversation}
        currentAgentSessionIdentity={currentAgentSessionIdentity}
        conversationId={conversationId}
        currentRoomConversations={currentRoomConversations}
        currentRoomTitle={currentRoomTitle}
        runtimeKind={runtimeKind}
        currentTodos={currentTodos}
        executionResource={executionResource}
        executionTaskRuns={executionTaskRuns}
        externalSessionsReliability={externalSessionsReliability}
        initialDraft={initialDraft}
        onExecutionTaskRunsChange={handleExecutionTaskRunsChange}
        onInitialDraftConsumed={onInitialDraftConsumed}
        onManageRoom={onManageRoom}
        onOpenAgentContact={onOpenAgentContact}
        onOpenMemberManager={onOpenMemberManager}
        onBackToDirectory={onBackToDirectory}
        onConversationSnapshotChange={onConversationSnapshotChange}
        onCreateConversation={onCreateConversation}
        onDeleteConversation={onDeleteConversation}
        onForkConversation={handleForkConversationInShell}
        onOpenWorkspaceFile={onOpenWorkspaceFile}
        onRoomEvent={handleRoomEvent}
        onSelectConversation={onSelectConversation}
        onTodosChange={onTodosChange}
        onUpdateConversationTitle={onUpdateConversationTitle}
        roomAvatar={roomAvatar}
        roomPrivateMessagesEnabled={roomPrivateMessagesEnabled}
        roomSkillNames={roomSkillNames}
      /></ExecutionContinuationProvider>
    );
  }

  return (
    <ExecutionContinuationProvider resource={executionResource}><RoomSurfaceLayout
      activeWorkspacePath={activeWorkspacePath}
      availableRoomAgents={availableRoomAgents}
      currentAgent={currentAgent}
      currentRoomType={currentRoomType}
      roomId={roomId}
      roomAvatar={roomAvatar}
      roomMembers={roomMembers}
      currentRoomTitle={currentRoomTitle}
      runtimeKind={runtimeKind}
      roomSkillNames={roomSkillNames}
      roomHostAgentId={roomHostAgentId}
      roomHostAutoReplyEnabled={roomHostAutoReplyEnabled}
      roomPrivateMessagesEnabled={roomPrivateMessagesEnabled}
      currentAgentSessionIdentity={currentAgentSessionIdentity}
      conversationId={conversationId}
      currentRoomConversations={currentRoomConversations}
      executionResource={executionResource}
      executionTaskRuns={executionTaskRuns}
      externalSessionsReliability={externalSessionsReliability}
      initialDraft={initialDraft}
      onExecutionTaskRunsChange={handleExecutionTaskRunsChange}
      onInitialDraftConsumed={onInitialDraftConsumed}
      currentTodos={currentTodos}
      sidePanelWidthPercent={sidePanelWidthPercent}
      onManageRoom={onManageRoom}
      onOpenAgentContact={onOpenAgentContact}
      onOpenMemberManager={onOpenMemberManager}
      onConversationSnapshotChange={onConversationSnapshotChange}
      onCreateConversation={onCreateConversation}
      onReplaceFinalConversation={onReplaceFinalConversation}
      onCloseConversation={onCloseConversation}
      onDeleteConversation={onDeleteConversation}
      onForkConversation={handleForkConversationInShell}
      onOpenWorkspaceFile={onOpenWorkspaceFile}
      onUpdateConversationTitle={onUpdateConversationTitle}
      onSelectConversation={onSelectConversation}
      onSidePanelWidthChange={onSidePanelWidthChange}
      onTodosChange={onTodosChange}
      onRoomEvent={handleRoomEvent}
    /></ExecutionContinuationProvider>
  );
}
