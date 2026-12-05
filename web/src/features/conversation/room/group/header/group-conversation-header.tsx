// INPUT: Room 身份、成员、会话导航、工作台开关与目录准备/管理命令。
// OUTPUT: 与目录一致的九成员群头像、共享标签、成员入口与右侧工作台开关。
// POS: 群聊 Header 装配；公共标签导航与工作台开关委托 RoomConversationHeaderShell。

"use client";

import { memo } from "react";

import type { RoomDialogSubmission } from "@/features/conversation/room/members/create-room-dialog";
import { RoomMemberManagerDialog } from "@/features/conversation/room/members/room-member-manager-dialog";
import {
  RoomConversationHeaderShell,
  type RoomConversationHeaderBaseProps,
} from "@/features/conversation/room/surface/room-surface-shared";
import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiRoomAvatar } from "@/shared/ui/display/avatar";
import type { Agent } from "@/types/agent/agent";

import { useRoomMemberManager } from "../../members/use-room-member-manager";
import { GroupMemberAvatarStack } from "./group-member-avatar-stack";

interface GroupConversationHeaderProps extends RoomConversationHeaderBaseProps {
  availableRoomAgents: Agent[];
  currentRoomTitle: string | null;
  onManageRoom: (submission: RoomDialogSubmission) => Promise<void>;
  onOpenMemberManager: () => Promise<void>;
  roomAvatar?: string | null;
  roomHostAgentId?: string | null;
  roomHostAutoReplyEnabled: boolean;
  roomId: string | null;
  roomMembers: Agent[];
  roomPrivateMessagesEnabled: boolean;
  roomSkillNames: string[];
}

export const GroupConversationHeader = memo(function GroupConversationHeader({
  availableRoomAgents,
  currentRoomTitle,
  onManageRoom,
  onOpenMemberManager,
  roomAvatar,
  roomHostAgentId,
  roomHostAutoReplyEnabled,
  roomId,
  roomMembers,
  roomPrivateMessagesEnabled,
  roomSkillNames,
  ...baseProps
}: GroupConversationHeaderProps) {
  const { t } = useI18n();
  const memberManager = useRoomMemberManager(roomId, onOpenMemberManager);
  const headerTitle = currentRoomTitle?.trim() || t("home.untitled_room");

  return (
    <>
      <RoomConversationHeaderShell
        {...baseProps}
        headerTitle={headerTitle}
        leading={(
          <UiRoomAvatar
            avatar={roomAvatar}
            members={roomMembers.map((member) => ({
              avatar: member.avatar,
              id: member.agent_id,
              name: member.name,
            }))}
            roomId={roomId}
            size="md"
            title={headerTitle}
          />
        )}
        navigationTrailing={(
          <GroupMemberAvatarStack
            disabled={!roomId}
            isLoading={memberManager.isLoading}
            members={roomMembers}
            onClick={memberManager.open}
            tourAnchor={CONVERSATION_TOUR_ANCHORS.member_manage}
          />
        )}
      />

      <RoomMemberManagerDialog
        availableRoomAgents={availableRoomAgents}
        initialAvatar={roomAvatar ?? ""}
        initialHostAgentId={roomHostAgentId ?? null}
        initialHostAutoReplyEnabled={roomHostAutoReplyEnabled}
        initialName={headerTitle}
        initialPrivateMessagesEnabled={roomPrivateMessagesEnabled}
        initialRoomSkillNames={roomSkillNames}
        isOpen={memberManager.isOpen}
        onClose={memberManager.close}
        onManageRoom={onManageRoom}
        roomMembers={roomMembers}
      />
    </>
  );
});
