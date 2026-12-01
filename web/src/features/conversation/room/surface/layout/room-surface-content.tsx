"use client";

/**
 * INPUT: 桌面 Room 会话、任务快照、右侧工作台与页面命令。
 * OUTPUT: 将任务快照交给聊天 Bottom Dock，组合可折叠保活的多标签右栏工作台与 Thread 面板。
 * POS: Room 桌面 Surface 的主内容装配层；对话视觉效果必须裁剪在聊天栏内。
 */

import { useCallback, useMemo } from "react";

import { WorkspaceSurfaceScaffold } from "@/shared/ui/workspace/surface/workspace-surface-scaffold";
import { buildComposerDraftScopeKey } from "@/features/conversation/shared/composer/composer-draft-scope";
import { buildRoomSharedSessionKey } from "@/lib/conversation/session-key";
import { useI18n } from "@/shared/i18n/i18n-context";
import { ReadResourceReliabilityNotice } from "@/features/conversation/shared/read-resource-reliability-notice";
import { useHasSubagentTasks } from "@/features/conversation/shared/subagent/use-has-subagent-tasks";

import { RoomChatSurface } from "../room-chat-surface";
import { RoomWorkbenchPanel } from "../workbench/room-workbench-panel";
import { RoomSurfaceHeader } from "./room-surface-header";
import type { RoomSurfaceLayoutProps } from "./room-surface-layout-types";
import { RoomThreadInlinePanel } from "./room-thread-inline-panel";
import { useRoomSurfaceLayoutController } from "./use-room-surface-layout-controller";

import "./room-surface-split.css";

type RoomSurfaceContentProps = RoomSurfaceLayoutProps & {
  isThreadPanelOpen: boolean;
};

export function RoomSurfaceContent({
  activeWorkspacePath,
  availableRoomAgents,
  conversationId,
  currentAgent,
  currentAgentSessionIdentity,
  currentRoomConversations,
  currentRoomTitle,
  currentRoomType,
  runtimeKind,
  currentTodos,
  executionResource,
  executionTaskRuns,
  externalSessionsReliability,
  sidePanelWidthPercent,
  initialDraft = null,
  isThreadPanelOpen,
  onCloseConversation,
  onConversationSnapshotChange,
  onCreateConversation,
  onReplaceFinalConversation,
  onDeleteConversation,
  onExecutionTaskRunsChange,
  onForkConversation,
  onInitialDraftConsumed,
  onManageRoom,
  onOpenAgentContact,
  onOpenMemberManager,
  onOpenWorkspaceFile,
  onRoomEvent,
  onSelectConversation,
  onSidePanelWidthChange,
  onTodosChange,
  onUpdateConversationTitle,
  roomAvatar,
  roomHostAgentId,
  roomHostAutoReplyEnabled,
  roomId,
  roomMembers,
  roomPrivateMessagesEnabled,
  roomSkillNames,
}: RoomSurfaceContentProps) {
  const { t } = useI18n();
  const isDm = currentRoomType === "dm";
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
  const layout = useRoomSurfaceLayoutController({
    conversationId,
    currentAgentId: currentAgent.agent_id,
    currentAgentSessionIdentity,
    isDm,
    isThreadPanelOpen,
    onOpenWorkspaceFile,
    roomId,
  });
  const hasSubagentTasks = useHasSubagentTasks(layout.subagentTaskSource);
  // 没有工作图或子智能体任务时不在 Header 放空入口；消息内入口仍可直接打开对应面板。
  const hasWorkGraph = executionResource.execution !== null;
  const tabAvailability = useMemo(() => ({
    subagents: hasSubagentTasks !== false,
    workgraph: hasWorkGraph,
  }), [hasSubagentTasks, hasWorkGraph]);

  const effectiveWidthPercent = layout.storedWidthPercent || sidePanelWidthPercent;
  const handleWidthChange = useCallback((percent: number) => {
    layout.setWidthPercent(percent);
    onSidePanelWidthChange(percent);
  }, [layout, onSidePanelWidthChange]);

  const handleOpenWorkspaceFileAndFocus = useCallback((
    path: string | null,
    workspaceAgentId?: string | null,
  ) => {
    onOpenWorkspaceFile(path, workspaceAgentId);
    if (path) {
      layout.handleOpenFiles(path, workspaceAgentId);
    }
  }, [layout, onOpenWorkspaceFile]);

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <WorkspaceSurfaceScaffold
          bodyClassName="relative"
          header={(
            <>
              <RoomSurfaceHeader
                activeSurfaceTab={layout.activeHeaderTab}
                availableRoomAgents={availableRoomAgents}
                conversationId={conversationId}
                conversations={currentRoomConversations}
                currentAgent={currentAgent}
                currentRoomTitle={currentRoomTitle}
                isDm={isDm}
                isWorkbenchOpen={layout.isWorkbenchOpen}
                onChangeSurfaceTab={layout.handleChangeHeaderTab}
                onCloseAuxiliaryPanel={layout.handleCloseWorkbench}
                onCloseConversation={onCloseConversation}
                onCreateConversation={onCreateConversation}
                onReplaceFinalConversation={onReplaceFinalConversation}
                onDeleteConversation={onDeleteConversation}
                onManageRoom={onManageRoom}
                onOpenAgentContact={onOpenAgentContact}
                onOpenMemberManager={onOpenMemberManager}
                onSelectConversation={onSelectConversation}
                onToggleWorkbench={layout.handleToggleWorkbench}
                onUpdateConversationTitle={onUpdateConversationTitle}
                roomAvatar={roomAvatar}
                roomHostAgentId={roomHostAgentId}
                roomHostAutoReplyEnabled={roomHostAutoReplyEnabled}
                roomId={roomId}
                roomMembers={roomMembers}
                roomPrivateMessagesEnabled={roomPrivateMessagesEnabled}
                roomSkillNames={roomSkillNames}
                tabAvailability={tabAvailability}
              />
              {isDm && externalSessionsReliability.failure ? (
                <ReadResourceReliabilityNotice
                  impact={t(externalSessionsReliability.failure.access
                    ? "conversation.external_sessions_access_impact"
                    : externalSessionsReliability.isStale
                    ? "conversation.external_sessions_stale_impact"
                    : "conversation.external_sessions_unavailable_impact")}
                  isRefreshing={externalSessionsReliability.isLoading}
                  onRefresh={externalSessionsReliability.refresh}
                  problem={t("conversation.external_sessions_refresh_failed")}
                  resource="room-external-sessions"
                  stale={externalSessionsReliability.isStale}
                />
              ) : null}
            </>
          )}
        >
          <div className="nexus-room-surface-split flex h-full min-h-0 min-w-0">
            <div className="nexus-room-surface-conversation flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              <div
                className="nexus-room-conversation-reading-edge min-h-0 min-w-0 flex-1"
                data-room-conversation-reading-edge="true"
              >
                {/* 只挂载当前会话；标签列表只消费标题元数据，切换会话后按需加载，切换右栏不清理当前连接。 */}
                <RoomChatSurface
                  conversationId={conversationId}
                  currentAgent={currentAgent}
                  currentAgentSessionIdentity={currentAgentSessionIdentity}
                  currentRoomType={currentRoomType}
                  executionResource={executionResource}
                  initialDraft={initialDraft}
                  layout="desktop"
                  onConversationSnapshotChange={onConversationSnapshotChange}
                  onCreateConversation={onCreateConversation}
                  onExecutionTaskRunsChange={onExecutionTaskRunsChange}
                  onForkConversation={onForkConversation}
                  onInitialDraftConsumed={onInitialDraftConsumed}
                  onOpenAgentContact={onOpenAgentContact}
                  onOpenSubagentTask={layout.subagentTaskSource
                    ? layout.handleOpenSubagentTask
                    : undefined}
                  onOpenWorkGraph={layout.handleOpenWorkGraph}
                  onOpenWorkspaceFile={handleOpenWorkspaceFileAndFocus}
                  onRoomEvent={onRoomEvent}
                  onTodosChange={onTodosChange}
                  roomHostAgentId={roomHostAgentId}
                  roomHostAutoReplyEnabled={roomHostAutoReplyEnabled}
                  roomId={roomId}
                  roomMembers={roomMembers}
                  runtimeKind={runtimeKind}
                  todos={currentTodos}
                />
              </div>
            </div>

            <RoomWorkbenchPanel
              activeWorkspacePath={activeWorkspacePath}
              composerDraftScopeKey={composerDraftScopeKey}
              currentAgent={currentAgent}
              executionResource={executionResource}
              executionTaskRuns={executionTaskRuns}
              hasSubagentTasks={hasSubagentTasks !== false}
              hasWorkGraph={hasWorkGraph}
              isDm={isDm}
              onAddLauncherTab={layout.handleAddLauncherTab}
              onClosePanel={layout.handleCloseWorkbench}
              onCloseTab={layout.handleCloseTab}
              onOpenBrowser={layout.handleOpenBrowser}
              onOpenFiles={layout.handleOpenFiles}
              onOpenSubagents={layout.handleOpenSubagents}
              onOpenTerminal={layout.handleOpenTerminal}
              onOpenWorkGraph={layout.handleOpenWorkGraph}
              onOpenWorkspaceFile={handleOpenWorkspaceFileAndFocus}
              onSelectTab={layout.handleSelectTab}
              onSidePanelWidthChange={handleWidthChange}
              onToggleExpand={layout.handleToggleExpand}
              onUpdateBrowserTab={layout.handleUpdateBrowserTab}
              roomMembers={roomMembers}
              sidePanelWidthPercent={effectiveWidthPercent}
              subagentRequest={layout.subagentRequest}
              subagentTaskSource={layout.subagentTaskSource}
              workbench={layout.workbench}
            />

            {!isDm && !layout.isWorkbenchOpen ? (
              <RoomThreadInlinePanel
                isWorkbenchOpen={layout.isWorkbenchOpen}
                sidePanelWidthPercent={effectiveWidthPercent}
                onSidePanelWidthChange={handleWidthChange}
              />
            ) : null}
          </div>
        </WorkspaceSurfaceScaffold>
      </div>
    </section>
  );
}
