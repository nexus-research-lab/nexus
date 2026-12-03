// INPUT: DM 身份、会话目录、活跃面板状态、工作台开关与导航命令。
// OUTPUT: DM Header；头像只在确认会话已有内容后显示，顶栏右侧收敛为活跃状态入口与单一工作台开关；主窗口有内容后多一个「转为项目」。
// POS: DM 顶栏装配；标签持久化与创建/关闭事务归 navigation owner。

"use client";

import { PanelRight } from "lucide-react";
import { memo, useRef } from "react";

import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";
import { buildRoomHeaderTabs } from "@/features/conversation/room/surface/header/room-header-tabs";
import { RoomHistoryMenu } from "@/features/conversation/room/surface/history/room-history-menu";
import { useSidebarStore } from "@/store/sidebar";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";
import { UiAgentAvatar } from "@/shared/ui/display/avatar";
import {
  useConversationHasContent,
  useIdentityAvatarArrival,
} from "@/features/conversation/shared/identity-avatar-handoff";
import { RoomConversationTabs } from "@/features/navigation/conversation-tabs/room-conversation-tabs";
import { ProjectConvertAction } from "@/features/projects/create/project-convert-action";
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
  isWorkbenchOpen: boolean;
  /** 主窗口对话的 session key；有值且对话有内容时显示「转为项目」。 */
  mainSessionKey?: string;
  onChangeTab: (tab: RoomSurfaceTabKey) => void;
  onCloseConversation: (conversationId: string) => Promise<void>;
  onCreateConversation: (title?: string) => Promise<string | null>;
  onReplaceFinalConversation: FinalConversationReplacementHandler;
  onDeleteConversation: (conversationId: string) => Promise<string | null>;
  onOpenAgentContact?: () => void;
  onSelectConversation: (conversationId: string) => void;
  onToggleWorkbench: () => void;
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
  isWorkbenchOpen,
  mainSessionKey,
  onChangeTab,
  onCloseConversation,
  onCreateConversation,
  onReplaceFinalConversation,
  onDeleteConversation,
  onOpenAgentContact,
  onSelectConversation,
  onToggleWorkbench,
  onUpdateConversationTitle,
  tabAvailability,
  singleConversation = false,
}: DmConversationHeaderProps) {
  const { t } = useI18n();
  const widePanelCollapsed = useSidebarStore((state) => state.wide_panel_collapsed);
  const headerTitle = currentAgentName?.trim() || t("room.untitled_dm");
  // 工作台打开后工作图/子智能体已是工作台标签（也可从「+」打开），Header 不再重复这组入口。
  const roomTabs = isWorkbenchOpen ? [] : buildRoomHeaderTabs(t, {
    activeTab,
    availability: tabAvailability,
    mainAgent: singleConversation,
    workbenchMode: true,
  });
  const hasContent = useConversationHasContent(conversationId);
  const avatar = !hasContent ? null : (
    <DmHeaderAvatar
      avatar={currentAgentAvatar}
      conversationId={conversationId}
      name={headerTitle}
      onClick={onOpenAgentContact}
    />
  );
  const convertAction = singleConversation && mainSessionKey && hasContent
    ? <ProjectConvertAction sessionKey={mainSessionKey} />
    : null;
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
        // 空占位撑开会话导航区，让工作台开关与普通 DM 一样固定在最右侧。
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
      // 工作台打开后开关由工作台顶栏右上角接管，会话 Header 不重复渲染。
      trailing={convertAction || !isWorkbenchOpen ? (
        <span className="flex items-center gap-0.5">
          {convertAction}
          {isWorkbenchOpen ? null : (
            <UiIconButton
              aria-label={t("workbench.toggle_open")}
              data-tour-anchor={CONVERSATION_TOUR_ANCHORS.tab_workspace}
              onClick={onToggleWorkbench}
              size="sm"
              tooltip={t("workbench.toggle_open")}
              variant="ghost"
            >
              <PanelRight aria-hidden="true" className="h-4 w-4" />
            </UiIconButton>
          )}
        </span>
      ) : undefined}
    />
  );
});

function DmHeaderAvatar({
  avatar,
  conversationId,
  name,
  onClick,
}: {
  avatar?: string | null;
  conversationId: string | null;
  name: string;
  onClick?: () => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useIdentityAvatarArrival(conversationId, ref);
  if (onClick) {
    return (
      <span className="pointer-events-auto inline-flex" ref={ref}>
        <button
          aria-label={name}
          className="inline-flex rounded-md border-0 bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-(--ring)"
          onClick={onClick}
          type="button"
        >
          <UiAgentAvatar avatar={avatar} name={name} size="md" />
        </button>
      </span>
    );
  }
  return (
    <span className="inline-flex" ref={ref}>
      <UiAgentAvatar avatar={avatar} name={name} size="md" />
    </span>
  );
}
