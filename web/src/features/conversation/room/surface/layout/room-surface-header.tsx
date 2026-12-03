/**
 * INPUT: Room/DM Header 身份、会话标签、面板动作与成员管理命令。
 * OUTPUT: 统一会话导航命令装配、保留 DM/群身份和下缘渐隐的桌面 Room Header。
 * POS: 桌面 Room Surface 顶部视觉边界；保持共享桌面 Header 几何，不参与消息滚动。
 */
import { isMainAgent } from "@/config/runtime-options";
import { buildRoomAgentSessionKey } from "@/lib/conversation/session-key";
import { DmConversationHeader } from "@/features/conversation/room/dm/dm-conversation-header";
import type { Agent } from "@/types/agent/agent";
import type { RoomDialogSubmission } from "@/features/conversation/room/members/create-room-dialog";
import type { RoomConversationView } from "@/types/conversation/conversation";
import type { RoomHeaderTabAvailability, RoomSurfaceTabKey } from "@/features/conversation/room/surface/header/room-header-tabs";
import type { FinalConversationReplacementHandler } from "@/features/navigation/conversation-tabs/final-conversation-replacement";

import { GroupConversationHeader } from "../../group/header/group-conversation-header";
import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";

import "../room-conversation-header-edge.css";

interface RoomSurfaceHeaderProps {
  activeSurfaceTab: RoomSurfaceTabKey;
  availableRoomAgents: Agent[];
  conversationId: string | null;
  conversations: RoomConversationView[];
  currentAgent: Agent;
  currentRoomTitle: string;
  isDm: boolean;
  isWorkbenchOpen: boolean;
  onChangeSurfaceTab: (tab: RoomSurfaceTabKey) => void;
  onCloseAuxiliaryPanel: () => void;
  onCloseConversation: (conversationId: string) => Promise<void>;
  onCreateConversation: (title?: string) => Promise<string | null>;
  onReplaceFinalConversation: FinalConversationReplacementHandler;
  onDeleteConversation: (conversationId: string) => Promise<string | null>;
  onManageRoom: (submission: RoomDialogSubmission) => Promise<void>;
  onOpenAgentContact?: (agentId: string) => void;
  onOpenMemberManager: () => Promise<void>;
  onSelectConversation: (conversationId: string) => void;
  onToggleWorkbench: () => void;
  onUpdateConversationTitle?: (conversationId: string, title: string) => Promise<void>;
  roomAvatar?: string | null;
  roomHostAgentId: string | null;
  roomHostAutoReplyEnabled: boolean;
  roomId: string | null;
  roomMembers: Agent[];
  roomPrivateMessagesEnabled: boolean;
  roomSkillNames: string[];
  tabAvailability?: RoomHeaderTabAvailability;
}

export function RoomSurfaceHeader({
  activeSurfaceTab,
  availableRoomAgents,
  conversationId,
  conversations,
  currentAgent,
  currentRoomTitle,
  isDm,
  isWorkbenchOpen,
  onChangeSurfaceTab,
  onCloseAuxiliaryPanel,
  onCloseConversation,
  onCreateConversation,
  onReplaceFinalConversation,
  onDeleteConversation,
  onManageRoom,
  onOpenAgentContact,
  onOpenMemberManager,
  onSelectConversation,
  onToggleWorkbench,
  onUpdateConversationTitle,
  roomAvatar,
  roomHostAgentId,
  roomHostAutoReplyEnabled,
  roomId,
  roomMembers,
  roomPrivateMessagesEnabled,
  roomSkillNames,
  tabAvailability,
}: RoomSurfaceHeaderProps) {
  const handleToggleSurfaceTab = (tab: RoomSurfaceTabKey) => {
    if (tab === activeSurfaceTab) {
      onCloseAuxiliaryPanel();
      return;
    }
    onChangeSurfaceTab(tab);
  };
  const conversationNavigation = {
    activeTab: activeSurfaceTab,
    conversationId,
    conversations,
    isWorkbenchOpen,
    onChangeTab: handleToggleSurfaceTab,
    onCloseConversation,
    onCreateConversation,
    onReplaceFinalConversation,
    onDeleteConversation,
    onSelectConversation,
    onToggleWorkbench,
    onUpdateConversationTitle,
    tabAvailability,
  };
  const header = isDm ? (
    <DmConversationHeader
      key={roomId ?? "dm-header"}
      {...conversationNavigation}
      currentAgentAvatar={currentAgent.avatar ?? null}
      currentAgentName={currentAgent.name}
      onOpenAgentContact={onOpenAgentContact
        ? () => onOpenAgentContact(currentAgent.agent_id)
        : undefined}
      mainSessionKey={isMainAgent(currentAgent.agent_id) && conversationId
        ? buildRoomAgentSessionKey(conversationId, currentAgent.agent_id, "dm")
        : undefined}
      singleConversation={isMainAgent(currentAgent.agent_id)}
    />
  ) : (
    <GroupConversationHeader
      key={roomId ?? "room-header"}
      {...conversationNavigation}
      availableRoomAgents={availableRoomAgents}
      currentRoomTitle={currentRoomTitle}
      onManageRoom={onManageRoom}
      onOpenMemberManager={onOpenMemberManager}
      roomAvatar={roomAvatar}
      roomHostAgentId={roomHostAgentId}
      roomHostAutoReplyEnabled={roomHostAutoReplyEnabled}
      roomId={roomId}
      roomMembers={roomMembers}
      roomPrivateMessagesEnabled={roomPrivateMessagesEnabled}
      roomSkillNames={roomSkillNames}
    />
  );

  return (
    <RoomConversationHeaderEdge tourAnchor={CONVERSATION_TOUR_ANCHORS.header}>
      {header}
    </RoomConversationHeaderEdge>
  );
}

export function RoomConversationHeaderEdge({
  children,
  tourAnchor,
}: {
  children: React.ReactNode;
  tourAnchor?: string;
}) {
  return (
    <div
      className="nexus-room-conversation-header-edge"
      data-room-conversation-header-edge="true"
      data-tour-anchor={tourAnchor}
    >
      {children}
    </div>
  );
}
