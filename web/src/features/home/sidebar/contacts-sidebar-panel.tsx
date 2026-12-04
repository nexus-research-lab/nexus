/**
 * INPUT: Agent 目录、共享目录降级状态、当前路由与联系人导航命令。
 * OUTPUT: 可搜索、可恢复且保留 stale Agent 数据的联系人侧栏。
 * POS: Home 联系人目录视图；不直接发起 bootstrap 请求；私聊准备按导航代次隔离，未知结果只进入目录核对。
 */
import { HumanContactsDirectory } from "@/features/team/human-contacts-directory";
import { TeamCapabilityNotice } from "@/features/team/team-capability-notice";
import { CircleAlert, CirclePlus, Users2 } from "lucide-react";
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { hasTeamAccess, useAuth } from "@/shared/auth/auth-context";
import { UiSegmentedControl } from "@/shared/ui/form/segmented-control";
import { AppRouteBuilders } from "@/shared/navigation/route-paths";
import { buildChatNotificationTargetKey } from "@/features/home/notifications/chat-notification-target";
import { HomeDirectoryRefreshErrorNotice } from "@/features/home/home-directory-refresh-error-notice";
import { resolveDirectRoomNavigationTarget } from "@/features/navigation/direct-room/direct-room-navigation";
import { projectMutationFailure, type MutationFailureEffect } from "@/lib/error-message";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { useI18n } from "@/shared/i18n/i18n-context";
import { SidebarEmptyGuide } from "@/shared/ui/sidebar/sidebar-empty-guide";
import { useScrollFade } from "@/shared/lib/react/use-scroll-fade";
import {
  SidebarSearchAction,
  SidebarSearchField,
} from "@/shared/ui/form/sidebar-search-field";
import { createUiSearchMatcher } from "@/shared/ui/form/search-query";
import { SIDEBAR_TOUR_ANCHORS } from "@/features/onboarding/tours/sidebar-navigation-tour";
import { useSidebarStore } from "@/store/sidebar";

import { isMainAgent } from "@/config/runtime-options";
import { useSidebarDirectory } from "./sidebar-directory";
import { SidebarTeammateCard } from "./sidebar-teammate-card";
import {
  ContactRow,
  SidebarListLoadingRows,
} from "./sidebar-list-rows";

export const ContactsSidebarPanelContent = memo(function ContactsSidebarPanelContent() {
  const { scrollRef, fadeProps } = useScrollFade();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const { status } = useAuth();
  const online = hasTeamAccess(status);
  const members = online && new URLSearchParams(location.search).get("view") === "members";
  const setActiveItem = useSidebarStore((state) => state.set_active_panel_item);
  const clearTargetNotifications = useSidebarStore(
    (state) => state.clear_chat_notifications_for_target,
  );
  const {
    agents,
    hasError,
    hasLoaded,
    isLoading,
    refreshDirectory,
  } = useSidebarDirectory();
  const [query, setQuery] = useState("");
  const [navigationFailure, setNavigationFailure] = useState<{
    agentId: string; effect: MutationFailureEffect;
  } | null>(null);
  const navigationGeneration = useRef(0);
  const pendingAgents = useRef(new Set<string>());
  const uncertainAgents = useRef(new Set<string>());
  useLayoutEffect(() => {
    navigationGeneration.current += 1;
    return () => { navigationGeneration.current += 1; };
  }, [location.key]);
  const openRoute = useCallback((route: string) => {
    navigationGeneration.current += 1;
    navigate(route);
  }, [navigate]);
  const activeAgentId = location.pathname === AppRouteBuilders.contacts()
    ? new URLSearchParams(location.search).get("agent")
    : null;
  const filteredAgents = useMemo(() => {
    const search = createUiSearchMatcher(query);
    // 主智能体固定在聊天目录顶部，联系人只列自建 Agent，与联系人页目录一致。
    return agents.filter((agent) => !isMainAgent(agent.id) && search.matches([agent.name]));
  }, [agents, query]);

  const hasCustomAgents = agents.some((agent) => !isMainAgent(agent.id));

  const openContactsDirectory = useCallback(() => {
    setActiveItem(null);
    const target = location.pathname === AppRouteBuilders.contacts()
      ? AppRouteBuilders.contactsManage()
      : AppRouteBuilders.contacts();
    if (`${location.pathname}${location.search}` !== target) {
      openRoute(target);
    }
  }, [location.pathname, location.search, openRoute, setActiveItem]);

  const openAgentCreation = useCallback(() => {
    setActiveItem(null);
    openRoute(AppRouteBuilders.contactsCreate());
  }, [openRoute, setActiveItem]);

  const openAgentDetail = useCallback((agentId: string) => {
    setActiveItem(agentId);
    openRoute(AppRouteBuilders.contactAgent(agentId));
  }, [openRoute, setActiveItem]);

  const openAgentDm = useCallback(async (agentId: string) => {
    if (pendingAgents.current.has(agentId)) return;
    if (uncertainAgents.current.has(agentId)) {
      openRoute(AppRouteBuilders.home());
      return;
    }
    const generation = ++navigationGeneration.current;
    pendingAgents.current.add(agentId);
    setNavigationFailure(null);
    try {
      const target = await resolveDirectRoomNavigationTarget(agentId);
      if (generation !== navigationGeneration.current) return;
      clearTargetNotifications(buildChatNotificationTargetKey({
        conversation_id: target.context.conversation.id,
        room_id: target.context.room.id,
      }));
      setActiveItem(target.context.room.id);
      openRoute(target.route);
    } catch (error) {
      const { effect } = projectMutationFailure(error, t("sidebar.dm_failed_title"));
      if (effect !== "not_applied") uncertainAgents.current.add(agentId);
      if (generation !== navigationGeneration.current) return;
      setNavigationFailure({ agentId, effect });
    } finally {
      pendingAgents.current.delete(agentId);
    }
  }, [clearTargetNotifications, openRoute, setActiveItem, t]);

  const contactTabs = online ? <div className="mx-2.5 mb-2 max-[559px]:mx-4"><UiSegmentedControl density="compact" stretch title={t("sidebar.search_contacts")} value={members ? "members" : "agents"}
        options={[{value: "agents", label: "Agent"}, {value: "members", label: t("team.human_contacts")}]}
        onChange={(value) => { setQuery(""); openRoute(value === "members" ? "/contacts?view=members" : "/contacts"); }} /></div> : null;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-tour-anchor={SIDEBAR_TOUR_ANCHORS.contacts_list}
    >

      {members ? <HumanContactsDirectory sidebar afterSearch={contactTabs} /> : <>
      <SidebarSearchField
        action={(
          <SidebarSearchAction
            onClick={openAgentCreation}
            title={t("contacts.new_agent")}
          >
            <CirclePlus />
          </SidebarSearchAction>
        )}
        onChange={setQuery}
        label={t("sidebar.search_contacts")}
        value={query}
      />
      {contactTabs}
      <TeamCapabilityNotice />

      <div
        ref={scrollRef}
        {...fadeProps}
        className="soft-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pb-2 pl-2 pr-0.5 overscroll-contain [scrollbar-gutter:stable] max-[559px]:gap-1 max-[559px]:px-3"
      >
        {isLoading ? (
          <SidebarListLoadingRows />
        ) : (
          <>
            {navigationFailure ? (
              <UiInlineNotice
                action={{
                  label: t(navigationFailure.effect === "not_applied" ? "sidebar.retry" : "sidebar.dm_check_directory"),
                  onClick: () => {
                    if (navigationFailure.effect === "not_applied") {
                      void openAgentDm(navigationFailure.agentId);
                    } else {
                      openRoute(AppRouteBuilders.home());
                    }
                  },
                }}
                icon={<CircleAlert />}
                message={t(navigationFailure.effect === "not_applied" ? "sidebar.dm_not_applied" : "sidebar.dm_check_impact")}
                title={t("sidebar.dm_failed_title")}
                tone={navigationFailure.effect === "not_applied" ? "danger" : "warning"}
              />
            ) : null}
            {hasError && hasLoaded ? (
              <HomeDirectoryRefreshErrorNotice
                className="mb-1"
                onRetry={refreshDirectory}
              />
            ) : null}
            {filteredAgents.length > 0 ? (
              filteredAgents.map((agent) => (
                <ContactRow
                  agent={agent}
                  isActive={activeAgentId === agent.id}
                  key={agent.id}
                  onChat={() => {
                    void openAgentDm(agent.id);
                  }}
                  onOpenDirectory={() => openAgentDetail(agent.id)}
                />
              ))
            ) : hasError && !hasLoaded ? (
              <SidebarEmptyGuide
                actionLabel={t("sidebar.retry")}
                description={t("sidebar.directory_load_failed_description")}
                impact={t("sidebar.directory_load_failed_impact")}
                icon={CircleAlert}
                onAction={refreshDirectory}
                title={t("sidebar.directory_load_failed")}
              />
            ) : query ? (
              <SidebarEmptyGuide
                actionLabel={t("sidebar.manage_contacts")}
                description={t("sidebar.contacts_empty_description")}
                icon={Users2}
                onAction={openContactsDirectory}
                title={t("sidebar.no_matching_contacts")}
              />
            ) : null}
            {hasLoaded && !query && !hasCustomAgents ? (
              // 只有主智能体时与聊天侧栏同一张队友引导卡：直接新建 Agent，或进入联系人目录管理。
              <SidebarTeammateCard
                onCreateAgent={openAgentCreation}
                onSecondary={openContactsDirectory}
                secondaryLabel={t("sidebar.manage_contacts")}
              />
            ) : null}
          </>
        )}
      </div>
      </>}
    </div>
  );
});
