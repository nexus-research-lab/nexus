"use client";

/**
 * INPUT: 桌面 Room 会话、任务快照、右侧工作台与页面命令。
 * OUTPUT: 将任务快照交给聊天 Bottom Dock；聊天列（Header + 正文 + Thread）与整高的多标签工作台列并排；主窗口接通后台任务入口、流内任务卡与工作台任务标签。
 * POS: Room 桌面 Surface 的主内容装配层；对话视觉效果必须裁剪在聊天栏内。
 */

import { useCallback, useMemo, useState } from "react";

import { useHasSubagentTasks } from "@/features/conversation/shared/subagent/use-has-subagent-tasks";
import { WorkspaceSurfaceScaffold } from "@/shared/ui/workspace/surface/workspace-surface-scaffold";

import { RoomChatSurface } from "../room-chat-surface";
import { deriveRoomSurfaceScope, pickRoomChatSurfaceBaseProps } from "../room-surface-model";
import { RoomExternalSessionsNotice } from "../room-surface-shared";
import { RoomWorkbenchPanel } from "../workbench/room-workbench-panel";
import { RoomSurfaceHeader } from "./room-surface-header";
import type { RoomSurfaceLayoutProps } from "./room-surface-layout-types";
import { RoomThreadInlinePanel } from "./room-thread-inline-panel";
import { useRoomSurfaceLayoutController } from "./use-room-surface-layout-controller";

import "./room-surface-split.css";

type RoomSurfaceContentProps = RoomSurfaceLayoutProps & {
  isThreadPanelOpen: boolean;
};

export function RoomSurfaceContent(props: RoomSurfaceContentProps) {
  const {
    activeWorkspacePath, availableRoomAgents, conversationId, currentAgent,
    currentAgentSessionIdentity, currentRoomConversations, currentRoomTitle,
    executionResource, executionTaskRuns, externalSessionsReliability,
    isThreadPanelOpen, onCloseConversation, onCreateConversation,
    onDeleteConversation, onManageRoom, onOpenAgentContact, onOpenMemberManager,
    onOpenWorkspaceFile, onReplaceFinalConversation, onSelectConversation,
    onSidePanelWidthChange, onUpdateConversationTitle, roomAvatar, roomHostAgentId,
    roomHostAutoReplyEnabled, roomId, roomMembers, roomPrivateMessagesEnabled,
    roomSkillNames, sidePanelWidthPercent,
  } = props;
  const { composerDraftScopeKey, isDm, isMainWindow } = deriveRoomSurfaceScope(props);
  const [isSidePanelResizing, setIsSidePanelResizing] = useState(false);
  const layout = useRoomSurfaceLayoutController({
    conversationId,
    currentAgentId: currentAgent.agent_id,
    currentAgentSessionIdentity,
    isDm,
    isSidePanelResizing,
    isThreadPanelOpen,
    onOpenWorkspaceFile,
    roomId,
  });
  const hasSubagentTasks = useHasSubagentTasks(layout.subagentTaskSource);
  // 没有工作图或子智能体任务时不在 Header 放空入口；消息内入口仍可直接打开对应面板。
  const hasWorkGraph = executionResource.execution !== null;
  const tabAvailability = useMemo(
    () => ({ subagents: hasSubagentTasks !== false, workgraph: hasWorkGraph }),
    [hasSubagentTasks, hasWorkGraph],
  );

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
    if (path) layout.handleOpenFiles(path, workspaceAgentId);
  }, [layout, onOpenWorkspaceFile]);

  return (
    <section className="flex min-h-0 min-w-0 flex-1">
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
                onDeleteConversation={onDeleteConversation}
                onManageRoom={onManageRoom}
                onOpenAgentContact={onOpenAgentContact}
                onOpenMemberManager={onOpenMemberManager}
                onOpenTasks={isMainWindow ? () => layout.handleOpenTasks(null) : undefined}
                onReplaceFinalConversation={onReplaceFinalConversation}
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
              <RoomExternalSessionsNotice isDm={isDm} reliability={externalSessionsReliability} />
            </>
          )}
        >
          <div className="nexus-room-surface-split flex h-full min-h-0 min-w-0">
            <div className="nexus-room-surface-conversation flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              <div
                className="nexus-room-conversation-reading-edge min-h-0 min-w-0 flex-1"
                data-room-conversation-reading-edge="true"
              >
                <RoomChatSurface
                  {...pickRoomChatSurfaceBaseProps(props)}
                  layout="desktop"
                  onOpenSubagentTask={layout.subagentTaskSource ? layout.handleOpenSubagentTask : undefined}
                  onOpenThread={isMainWindow ? layout.handleOpenTasks : undefined}
                  onOpenWorkGraph={layout.handleOpenWorkGraph}
                  onOpenWorkspaceFile={handleOpenWorkspaceFileAndFocus}
                />
              </div>
            </div>

            {!isDm && !layout.isWorkbenchOpen ? (
              <RoomThreadInlinePanel
                isWorkbenchOpen={layout.isWorkbenchOpen}
                onSidePanelResizingChange={setIsSidePanelResizing}
                onSidePanelWidthChange={handleWidthChange}
                sidePanelWidthPercent={effectiveWidthPercent}
              />
            ) : null}
          </div>
        </WorkspaceSurfaceScaffold>
      </div>

      <RoomWorkbenchPanel
        activeWorkspacePath={activeWorkspacePath}
        composerDraftScopeKey={composerDraftScopeKey}
        currentAgent={currentAgent}
        executionResource={executionResource}
        executionTaskRuns={executionTaskRuns}
        hasScheduled={isMainWindow}
        hasSubagentTasks={hasSubagentTasks !== false}
        hasTasks={isMainWindow}
        hasWorkGraph={hasWorkGraph}
        isDm={isDm}
        onBindTerminalTab={layout.handleBindTerminalTab}
        onClosePanel={layout.handleCloseWorkbench}
        onCloseTab={layout.handleCloseTab}
        onOpenBrowser={layout.handleOpenBrowser}
        onOpenDeliverables={layout.handleOpenDeliverables}
        onOpenFiles={layout.handleOpenFiles}
        onOpenScheduled={layout.handleOpenScheduled}
        onOpenSubagents={layout.handleOpenSubagents}
        onOpenTasks={layout.handleOpenTasks}
        onOpenTerminal={layout.handleOpenTerminal}
        onOpenWorkGraph={layout.handleOpenWorkGraph}
        onOpenWorkspaceFile={handleOpenWorkspaceFileAndFocus}
        onSelectTab={layout.handleSelectTab}
        onSidePanelResizingChange={setIsSidePanelResizing}
        onSidePanelWidthChange={handleWidthChange}
        onToggleExpand={layout.handleToggleExpand}
        onUpdateBrowserTab={layout.handleUpdateBrowserTab}
        roomMembers={roomMembers}
        scheduledScope={isMainWindow ? { kind: "main", sessionKey: currentAgentSessionIdentity?.session_key ?? undefined } : undefined}
        sidePanelWidthPercent={effectiveWidthPercent}
        subagentRequest={layout.subagentRequest}
        subagentTaskSource={layout.subagentTaskSource}
        workbench={layout.workbench}
      />
    </section>
  );
}
