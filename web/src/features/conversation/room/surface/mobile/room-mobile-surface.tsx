"use client";

/**
 * INPUT: 移动端 Room 会话、任务快照、导航与 Overlay 命令。
 * OUTPUT: 装配聊天与临时导航；会话/owner 切换关闭旧辅助层，Room 成员准备复用领域生命周期。
 * POS: Room 移动端 Surface 的主装配层。
 */

import { useMemo } from "react";

import { RoomMemberManagerDialog } from "@/features/conversation/room/members/room-member-manager-dialog";
import { useI18n } from "@/shared/i18n/i18n-context";
import { useResettableState } from "@/shared/lib/react/state-hooks";
import { useAuthOwnerScopeGeneration } from "@/shared/lib/react/use-owner-fenced-request";
import type { RoomConversationView } from "@/types/conversation/conversation";

import { GroupThreadContextProvider } from "../../group/thread/group-thread-context";
import { useRoomMemberManager } from "../../members/use-room-member-manager";
import { RoomHistoryMenu } from "../history/room-history-menu";
import type { RoomSurfaceSharedProps } from "../layout/room-surface-layout-types";
import { RoomChatSurface } from "../room-chat-surface";
import {
  deriveRoomSurfaceScope,
  pickRoomChatSurfaceBaseProps,
  resolveRoomSubagentTaskSource,
} from "../room-surface-model";
import { RoomExternalSessionsNotice } from "../room-surface-shared";
import { RoomMobileActionsMenu } from "./room-mobile-actions-menu";
import { RoomMobileAuxiliaryOverlay, type RoomMobileAuxiliaryTab } from "./room-mobile-auxiliary-overlay";
import { RoomMobileConversationSwitcher } from "./room-mobile-conversation-switcher";
import { RoomMobileHeader } from "./room-mobile-header";
import { RoomMobileSubagentOverlay } from "./room-mobile-subagent-overlay";
import { RoomMobileThreadOverlay } from "./room-mobile-thread-overlay";

interface RoomMobileSurfaceProps extends RoomSurfaceSharedProps {
  currentRoomConversation: RoomConversationView | null;
  onBackToDirectory: () => void;
}

export function RoomMobileSurface(props: RoomMobileSurfaceProps) {
  const {
    activeWorkspacePath, availableRoomAgents, conversationId, currentAgent,
    currentAgentSessionIdentity, currentRoomConversation, currentRoomConversations,
    currentRoomTitle, currentRoomType, executionResource, executionTaskRuns,
    externalSessionsReliability, onBackToDirectory, onCreateConversation,
    onDeleteConversation, onManageRoom, onOpenMemberManager, onOpenWorkspaceFile,
    onSelectConversation, onUpdateConversationTitle, roomAvatar, roomHostAgentId,
    roomHostAutoReplyEnabled, roomId, roomMembers, roomPrivateMessagesEnabled,
    roomSkillNames,
  } = props;
  const { t } = useI18n();
  const { composerDraftScopeKey, composerSessionKey, isDm, isMainWindow: singleConversation } = deriveRoomSurfaceScope(props);
  const ownerGeneration = useAuthOwnerScopeGeneration();
  const navigationScopeKey = JSON.stringify([
    ownerGeneration, roomId, currentRoomType, conversationId,
    isDm ? currentAgent.agent_id : null, composerSessionKey,
  ]);
  const [activeAuxiliaryTab, setActiveAuxiliaryTab] = useResettableState<RoomMobileAuxiliaryTab | null>(null, navigationScopeKey);
  const [isConversationSwitcherOpen, setIsConversationSwitcherOpen] = useResettableState(false, navigationScopeKey);
  const [subagentRequest, setSubagentRequest] = useResettableState({
    isOpen: false,
    hostAgentId: null as string | null,
    key: 0,
    toolUseId: null as string | null,
  }, navigationScopeKey);
  const memberManager = useRoomMemberManager(isDm ? null : roomId, onOpenMemberManager);
  const subagentTaskSource = useMemo(
    () => resolveRoomSubagentTaskSource({ conversationId, isDm, roomId, sessionIdentity: currentAgentSessionIdentity }),
    [conversationId, currentAgentSessionIdentity, isDm, roomId],
  );
  const conversationTitle = currentRoomConversation?.title?.trim() || t("room.new_conversation");

  const handleOpenAuxiliaryTab = (tab: "subagents" | "workgraph" | "workspace") => {
    memberManager.close();
    if (tab === "subagents") {
      setActiveAuxiliaryTab(null);
      setSubagentRequest((current) => ({
        isOpen: subagentTaskSource !== null,
        hostAgentId: null,
        key: current.key + 1,
        toolUseId: null,
      }));
      return;
    }
    setSubagentRequest((current) => ({ ...current, isOpen: false }));
    setActiveAuxiliaryTab(tab);
  };

  const handleOpenSubagentTask = (toolUseId: string, hostAgentId?: string | null) => {
    const normalizedToolUseId = toolUseId.trim();
    if (!normalizedToolUseId || !subagentTaskSource) return;
    memberManager.close();
    setActiveAuxiliaryTab(null);
    setSubagentRequest((current) => ({
      isOpen: true,
      hostAgentId: hostAgentId?.trim() || null,
      key: current.key + 1,
      toolUseId: normalizedToolUseId,
    }));
  };

  const handleOpenWorkspaceFile = (path: string | null, workspaceAgentId?: string | null) => {
    onOpenWorkspaceFile(path, workspaceAgentId);
    if (path) {
      memberManager.close();
      setSubagentRequest((current) => ({ ...current, isOpen: false }));
      setActiveAuxiliaryTab("workspace");
    }
  };

  const chatSurface = (
    <RoomChatSurface
      {...pickRoomChatSurfaceBaseProps(props)}
      layout="mobile"
      onOpenSubagentTask={subagentTaskSource ? handleOpenSubagentTask : undefined}
      onOpenWorkGraph={() => handleOpenAuxiliaryTab("workgraph")}
      onOpenWorkspaceFile={handleOpenWorkspaceFile}
    />
  );

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background/90">
      <RoomMobileHeader
        conversationTitle={conversationTitle}
        isConversationSwitcherOpen={isConversationSwitcherOpen}
        onBack={onBackToDirectory}
        onOpenConversations={singleConversation ? undefined : () => {
          memberManager.close();
          setIsConversationSwitcherOpen((isOpen) => !isOpen);
        }}
        roomTitle={currentRoomTitle}
        trailing={(
          <>
            {singleConversation ? null : (
              <RoomHistoryMenu
                conversationId={conversationId}
                conversations={currentRoomConversations}
                onCreateConversation={onCreateConversation}
                onDeleteConversation={onDeleteConversation}
                onSelectConversation={onSelectConversation}
                onUpdateConversationTitle={onUpdateConversationTitle}
                triggerVariant="history"
              />
            )}
            <RoomMobileActionsMenu
              canCreateConversation={!singleConversation}
              canOpenSubagents={subagentTaskSource !== null}
              isMembersLoading={memberManager.isLoading}
              onCreateConversation={onCreateConversation}
              onManageMembers={!isDm && roomId ? memberManager.open : undefined}
              onOpenAuxiliaryTab={handleOpenAuxiliaryTab}
              scopeKey={JSON.stringify([navigationScopeKey, memberManager.isOpen])}
            />
          </>
        )}
      />
      <RoomExternalSessionsNotice isDm={isDm} reliability={externalSessionsReliability} />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          {isDm ? chatSurface : (
            <GroupThreadContextProvider>
              {chatSurface}
              <RoomMobileThreadOverlay />
            </GroupThreadContextProvider>
          )}
        </div>
      </div>

      <RoomMobileConversationSwitcher
        activeConversationId={conversationId}
        conversations={currentRoomConversations}
        isOpen={isConversationSwitcherOpen}
        onClose={() => setIsConversationSwitcherOpen(false)}
        onSelect={onSelectConversation}
      />

      <RoomMobileSubagentOverlay
        currentAgentId={currentAgent.agent_id}
        onClose={() => setSubagentRequest((current) => ({ ...current, isOpen: false }))}
        onOpenWorkspaceFile={handleOpenWorkspaceFile}
        requestKey={subagentRequest.key}
        requestedHostAgentId={subagentRequest.hostAgentId}
        requestedTaskToolUseId={subagentRequest.toolUseId}
        roomMembers={roomMembers}
        source={subagentRequest.isOpen ? subagentTaskSource : null}
      />

      <RoomMobileAuxiliaryOverlay
        activeTab={activeAuxiliaryTab}
        activeWorkspacePath={activeWorkspacePath}
        composerDraftScopeKey={composerDraftScopeKey}
        currentAgent={currentAgent}
        executionResource={executionResource}
        executionTaskRuns={executionTaskRuns}
        isDm={isDm}
        onClose={() => setActiveAuxiliaryTab(null)}
        onOpenWorkspaceFile={handleOpenWorkspaceFile}
        roomMembers={roomMembers}
      />

      {!isDm ? (
        <RoomMemberManagerDialog
          availableRoomAgents={availableRoomAgents}
          initialAvatar={roomAvatar}
          initialHostAgentId={roomHostAgentId}
          initialHostAutoReplyEnabled={roomHostAutoReplyEnabled}
          initialName={currentRoomTitle}
          initialPrivateMessagesEnabled={roomPrivateMessagesEnabled}
          initialRoomSkillNames={roomSkillNames}
          isOpen={memberManager.isOpen}
          onClose={memberManager.close}
          onManageRoom={onManageRoom}
          roomMembers={roomMembers}
        />
      ) : null}
    </section>
  );
}
