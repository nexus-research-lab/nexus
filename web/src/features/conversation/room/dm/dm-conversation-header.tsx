// INPUT: DM 身份、会话目录、活跃面板状态、工作台开关与导航命令。
// OUTPUT: DM Header；头像只在确认会话已有内容后显示，主窗口默认 Nexus 头像为状态视频。
// POS: DM 顶栏装配；公共标签导航与工作台开关委托 RoomConversationHeaderShell。

"use client";

import { memo, useRef } from "react";

import { ResidentThreadsEntry } from "@/features/conversation/room/resident-threads/resident-threads-entry";
import {
  RoomConversationHeaderShell,
  type RoomConversationHeaderBaseProps,
} from "@/features/conversation/room/surface/room-surface-shared";
import {
  useConversationHasContent,
  useIdentityAvatarArrival,
} from "@/features/conversation/shared/identity-avatar-handoff";
import { usesNexusMotionAvatar } from "@/features/conversation/shared/nexus-avatar/nexus-avatar-clips";
import { NexusMotionAvatar } from "@/features/conversation/shared/nexus-avatar/nexus-motion-avatar";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiAgentAvatar } from "@/shared/ui/display/avatar";

interface DmConversationHeaderProps extends RoomConversationHeaderBaseProps {
  currentAgentAvatar?: string | null;
  currentAgentName: string | null;
  onOpenAgentContact?: () => void;
  /** 主窗口：打开右侧任务面板；缺省时不显示任务入口。 */
  onOpenTasks?: () => void;
  /** 主窗口 Nexus 状态视频头像读取该 Room 的前台执行态。 */
  roomId?: string | null;
  singleConversation?: boolean;
}

export const DmConversationHeader = memo(function DmConversationHeader({
  currentAgentAvatar,
  currentAgentName,
  onOpenAgentContact,
  onOpenTasks,
  roomId,
  singleConversation = false,
  ...baseProps
}: DmConversationHeaderProps) {
  const { t } = useI18n();
  const headerTitle = currentAgentName?.trim() || t("room.untitled_dm");
  const hasContent = useConversationHasContent(baseProps.conversationId);
  const avatar = hasContent ? (
    <DmHeaderAvatar
      avatar={currentAgentAvatar}
      conversationId={baseProps.conversationId}
      motion={usesNexusMotionAvatar(singleConversation, currentAgentAvatar)}
      name={headerTitle}
      onClick={onOpenAgentContact}
      roomId={roomId}
    />
  ) : undefined;

  return (
    <RoomConversationHeaderShell
      {...baseProps}
      center={singleConversation ? avatar : undefined}
      headerTitle={headerTitle}
      leading={singleConversation ? undefined : avatar}
      singleConversation={singleConversation}
      trailingBeforeWorkbench={onOpenTasks ? <ResidentThreadsEntry onOpen={onOpenTasks} /> : null}
    />
  );
});

function DmHeaderAvatar({
  avatar, conversationId, motion, name, onClick, roomId,
}: {
  avatar?: string | null;
  conversationId: string | null;
  motion: boolean;
  name: string;
  onClick?: () => void;
  roomId?: string | null;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useIdentityAvatarArrival(conversationId, ref);
  const avatarNode = motion
    ? <NexusMotionAvatar name={name} roomId={roomId} size="md" />
    : <UiAgentAvatar avatar={avatar} name={name} size="md" />;
  return (
    <span className={onClick ? "pointer-events-auto inline-flex" : "inline-flex"} ref={ref}>
      {onClick ? (
        <button
          aria-label={name}
          className="inline-flex rounded-md border-0 bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-(--ring)"
          onClick={onClick}
          type="button"
        >
          {avatarNode}
        </button>
      ) : avatarNode}
    </span>
  );
}
