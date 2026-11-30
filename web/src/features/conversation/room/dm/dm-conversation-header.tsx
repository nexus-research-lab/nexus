// INPUT: DM 身份、会话目录、当前标签、导航命令与是否为单会话主窗口。
// OUTPUT: DM Header；头像只在确认会话已有内容后显示（加载中与空会话不显示，避免切换闪现），首条输入后头像从中央飞入顶栏（主智能体居中，其余在左上，侧栏收起时普通 DM 显示名称）；主智能体主窗口不显示会话标签与历史菜单，视图入口与普通 DM 一样靠右只显示图标，且只保留工作区与简介。
// POS: DM 顶栏装配；标签持久化与创建/关闭事务归 navigation owner。

"use client";

import { memo, useRef } from "react";

import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";
import { buildRoomHeaderTabs } from "@/features/conversation/room/surface/header/room-header-tabs";
import { RoomHistoryMenu } from "@/features/conversation/room/surface/history/room-history-menu";
import { useSidebarStore } from "@/store/sidebar";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiAgentAvatar } from "@/shared/ui/display/avatar";
import {
  useConversationHasContent,
  useIdentityAvatarArrival,
} from "@/features/conversation/shared/identity-avatar-handoff";
import { RoomConversationTabs } from "@/features/navigation/conversation-tabs/room-conversation-tabs";
import type { FinalConversationReplacementHandler } from "@/features/navigation/conversation-tabs/final-conversation-replacement";
import { WorkspaceSurfaceHeader } from "@/shared/ui/workspace/surface/workspace-surface-header";
import type { RoomConversationView } from "@/types/conversation/conversation";
import type { RoomHeaderTabAvailability, RoomSurfaceTabKey } from "@/features/conversation/room/surface/header/room-header-tabs";

interface DmConversationHeaderProps {
  activeTab: RoomSurfaceTabKey;
  conversationId: string | null;
  conversations: RoomConversationView[];
  currentAgentAvatar?: string | null;
  currentAgentName: string | null;
  onChangeTab: (tab: RoomSurfaceTabKey) => void;
  onCloseConversation: (conversationId: string) => Promise<void>;
  onCreateConversation: (title?: string) => Promise<string | null>;
  onReplaceFinalConversation: FinalConversationReplacementHandler;
  onDeleteConversation: (conversationId: string) => Promise<string | null>;
  onSelectConversation: (conversationId: string) => void;
  onUpdateConversationTitle?: (conversationId: string, title: string) => Promise<void>;
  tabAvailability?: RoomHeaderTabAvailability;
  singleConversation?: boolean;
}

export const DmConversationHeader = memo(function DmConversationHeader({
  activeTab,
  conversationId,
  conversations,
  currentAgentAvatar,
  currentAgentName,
  onChangeTab,
  onCloseConversation,
  onCreateConversation,
  onReplaceFinalConversation,
  onDeleteConversation,
  onSelectConversation,
  onUpdateConversationTitle,
  tabAvailability,
  singleConversation = false,
}: DmConversationHeaderProps) {
  const { t } = useI18n();
  const widePanelCollapsed = useSidebarStore((state) => state.wide_panel_collapsed);
  const headerTitle = currentAgentName?.trim() || t("room.untitled_dm");
  const roomTabs = buildRoomHeaderTabs(t, {
    activeTab,
    availability: tabAvailability,
    mainAgent: singleConversation,
  });
  const hasContent = useConversationHasContent(conversationId);
  const avatar = !hasContent ? null : (
    <DmHeaderAvatar
      avatar={currentAgentAvatar}
      conversationId={conversationId}
      name={headerTitle}
    />
  );
  const leadingAvatar = singleConversation || widePanelCollapsed ? undefined : avatar ?? undefined;

  return (
    <WorkspaceSurfaceHeader
      activeTab={activeTab}
      center={singleConversation ? avatar : undefined}
      compactTabsLabel={t("room.panels")}
      leading={leadingAvatar}
      leadingVariant={leadingAvatar ? "identity" : undefined}
      onChangeTab={onChangeTab}
      tabs={roomTabs}
      tabsLeading={singleConversation ? (
        // 空占位撑开会话导航区，让视图入口与普通 DM 一样靠右并收成纯图标。
        <span aria-hidden="true" />
      ) : (
        <RoomConversationTabs
          conversationId={conversationId}
          conversations={conversations}
          leadingControl={(
            <RoomHistoryMenu
              conversationId={conversationId}
              conversations={conversations}
              onCreateConversation={onCreateConversation}
              onDeleteConversation={onDeleteConversation}
              onSelectConversation={onSelectConversation}
              onUpdateConversationTitle={onUpdateConversationTitle}
              triggerVariant="session"
            />
          )}
          onCloseConversation={onCloseConversation}
          onCreateConversation={onCreateConversation}
          onReplaceFinalConversation={onReplaceFinalConversation}
          onSelectConversation={onSelectConversation}
          tourAnchor={CONVERSATION_TOUR_ANCHORS.session_switcher}
        />
      )}
      title={widePanelCollapsed ? headerTitle : undefined}
    />
  );
});

function DmHeaderAvatar({
  avatar,
  conversationId,
  name,
}: {
  avatar?: string | null;
  conversationId: string | null;
  name: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useIdentityAvatarArrival(conversationId, ref);
  return (
    <span className="inline-flex" ref={ref}>
      <UiAgentAvatar avatar={avatar} name={name} size="md" />
    </span>
  );
}
