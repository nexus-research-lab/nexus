/**
 * INPUT: DM/Group 共用顶栏会话导航与工作台状态，以及 DM 外部会话可靠性状态。
 * OUTPUT: RoomConversationHeaderShell（统一 WorkspaceSurfaceHeader 装配）与 RoomExternalSessionsNotice。
 * POS: Room Surface 共用视图壳层；身份槽位由 DM/Group 各自传入，不承载业务写命令。
 */
"use client";

import { PanelRight } from "lucide-react";
import type { ReactNode } from "react";

import { ReadResourceReliabilityNotice } from "@/features/conversation/shared/read-resource-reliability-notice";
import type { FinalConversationReplacementHandler } from "@/features/navigation/conversation-tabs/final-conversation-replacement";
import { RoomConversationTabs } from "@/features/navigation/conversation-tabs/room-conversation-tabs";
import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";
import { WorkspaceSurfaceHeader } from "@/shared/ui/workspace/surface/workspace-surface-header";
import { useSidebarStore } from "@/store/sidebar";
import type { RoomConversationView } from "@/types/conversation/conversation";

import {
  buildRoomHeaderTabs,
  type RoomHeaderTabAvailability,
  type RoomSurfaceTabKey,
} from "./header/room-header-tabs";
import { RoomHistoryMenu } from "./history/room-history-menu";
import type { RoomExternalSessionsReliability } from "./layout/room-surface-layout-types";

export interface RoomConversationHeaderBaseProps {
  activeTab: RoomSurfaceTabKey;
  conversationId: string | null;
  conversations: RoomConversationView[];
  isWorkbenchOpen: boolean;
  onChangeTab: (tab: RoomSurfaceTabKey) => void;
  onCloseConversation: (conversationId: string) => Promise<void>;
  onCreateConversation: (title?: string) => Promise<string | null>;
  onDeleteConversation: (conversationId: string) => Promise<string | null>;
  onReplaceFinalConversation: FinalConversationReplacementHandler;
  onSelectConversation: (conversationId: string) => void;
  onToggleWorkbench: () => void;
  onUpdateConversationTitle?: (conversationId: string, title: string) => Promise<void>;
  tabAvailability?: RoomHeaderTabAvailability;
}

interface RoomConversationHeaderShellProps extends RoomConversationHeaderBaseProps {
  center?: ReactNode;
  headerTitle: string;
  leading?: ReactNode;
  navigationTrailing?: ReactNode;
  singleConversation?: boolean;
  trailingBeforeWorkbench?: ReactNode;
}

export function RoomConversationHeaderShell({
  activeTab,
  center,
  conversationId,
  conversations,
  headerTitle,
  isWorkbenchOpen,
  leading,
  navigationTrailing,
  onChangeTab,
  onCloseConversation,
  onCreateConversation,
  onDeleteConversation,
  onReplaceFinalConversation,
  onSelectConversation,
  onToggleWorkbench,
  onUpdateConversationTitle,
  singleConversation = false,
  tabAvailability,
  trailingBeforeWorkbench,
}: RoomConversationHeaderShellProps) {
  const { t } = useI18n();
  const widePanelCollapsed = useSidebarStore((state) => state.wide_panel_collapsed);
  // 工作台打开后工作图/子智能体已是工作台标签（也可从「+」打开），Header 不再重复这组入口。
  const roomTabs = isWorkbenchOpen ? [] : buildRoomHeaderTabs(t, {
    activeTab,
    availability: tabAvailability,
    mainAgent: singleConversation,
    workbenchMode: true,
  });
  const resolvedLeading = widePanelCollapsed ? undefined : leading;

  return (
    <WorkspaceSurfaceHeader
      activeTab={activeTab}
      center={center}
      compactTabsLabel={t("room.panels")}
      leading={resolvedLeading}
      leadingVariant={resolvedLeading ? "identity" : undefined}
      navigationTrailing={navigationTrailing}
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
      trailing={isWorkbenchOpen ? undefined : (
        <>
          {trailingBeforeWorkbench}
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
        </>
      )}
    />
  );
}

export function RoomExternalSessionsNotice({
  isDm,
  reliability,
}: {
  isDm: boolean;
  reliability: RoomExternalSessionsReliability;
}) {
  const { t } = useI18n();
  if (!isDm || !reliability.failure) {
    return null;
  }
  return (
    <ReadResourceReliabilityNotice
      impact={t(reliability.failure.access
        ? "conversation.external_sessions_access_impact"
        : reliability.isStale
          ? "conversation.external_sessions_stale_impact"
          : "conversation.external_sessions_unavailable_impact")}
      isRefreshing={reliability.isLoading}
      onRefresh={reliability.refresh}
      problem={t("conversation.external_sessions_refresh_failed")}
      resource="room-external-sessions"
      stale={reliability.isStale}
    />
  );
}
