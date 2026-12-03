/**
 * INPUT: Home 聊天目录、活动路由、Room/DM 未读状态、主窗口后台任务快照与用户列表命令。
 * OUTPUT: 侧栏筛选/创建/删除/导航控制器；Room 导航保留锚点给 Feed 消费。
 * POS: Home 聊天侧栏有状态装配入口。
 */
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { getDefaultAgentId, isMainAgent, USER_PREFERENCES_CHANGED_EVENT } from "@/config/runtime-options";
import { AppRouteBuilders } from "@/shared/navigation/route-paths";
import type { RoomDialogSubmission } from "@/features/conversation/room/members/create-room-dialog";
import { getActiveChatTargetFromPath } from "@/features/home/notifications/chat-notification-target";
import { useTeamRooms } from "@/features/team/use-team-rooms";
import { useTeamMembers } from "@/features/team/use-team-members";
import { useTeamInvitations } from "@/features/team/use-team-invitations";
import { createTeamRoom, updateTeamRoomSettings } from "@/lib/api/conversation/team-api";
import { publishControlAgentApi } from "@/lib/api/account/control-api";
import { createRoom, deleteRoom } from "@/lib/api/conversation/room-command-api";
import { projectMutationFailure } from "@/lib/error-message";
import {
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
} from "@/shared/auth/auth-owner-generation";
import { useI18n } from "@/shared/i18n/i18n-context";
import { createUiSearchMatcher } from "@/shared/ui/form/search-query";
import { useSidebarStore } from "@/store/sidebar";
import { generateUuid } from "@/shared/lib/uuid";
import { getThreadsActivity } from "@/features/conversation/shared/resident-threads/resident-thread-model";
import { useResidentThreads } from "@/features/conversation/shared/resident-threads/resident-threads-resource";

import { useRoomActivity } from "../room-activity-resource";
import {
  buildConversationItems,
  buildTeamConversationItem,
  sortConversationItems,
  type SidebarConversationItem,
} from "./sidebar-conversation-model";
import { useSidebarDirectory } from "./sidebar-directory";
import { projectSidebarUnreadItems } from "./sidebar-unread-model";
import {
  getRoomDeletionCommand,
  projectRoomDeletionFailure,
  type RoomDeletionFailure,
} from "./room-deletion-recovery";

const MAIN_THREAD_SCOPE = { kind: "main" } as const;

interface DeleteTarget {
  directCommand?: { id: string; version: number; ownerGeneration: number };
  agentId?: string;
  id: string;
  name: string;
}

interface ChatSidebarControllerOptions {
  untitledRoomLabel: string;
}

export function useChatSidebarController({
  untitledRoomLabel,
}: ChatSidebarControllerOptions) {
  const { locale, t } = useI18n();
  const mainAgentId = useSyncExternalStore(subscribeRuntimeIdentity, getDefaultAgentId, getDefaultAgentId);
  const location = useLocation();
  const navigate = useNavigate();
  const activeItemId = useSidebarStore((state) => state.active_panel_item_id);
  const setActiveItem = useSidebarStore((state) => state.set_active_panel_item);
  const chatUnreadAnchors = useSidebarStore((state) => state.chat_unread_anchors);
  const chatUnreadCounts = useSidebarStore((state) => state.chat_unread_counts);
  const chatUnreadTargets = useSidebarStore((state) => state.chat_unread_targets);
  const chatUnreadTimestamps = useSidebarStore((state) => state.chat_unread_timestamps);
  const clearTargetNotifications = useSidebarStore(
    (state) => state.clear_chat_notifications_for_target,
  );
  const clearRoomNotifications = useSidebarStore(
    (state) => state.clear_chat_notifications_for_room,
  );
  const discardRoomChatState = useSidebarStore(
    (state) => state.discard_chat_state_for_room,
  );
  const roomActivity = useRoomActivity();
  const mainThreads = useResidentThreads(MAIN_THREAD_SCOPE);
  const mainThreadsActivity = getThreadsActivity(mainThreads.threads);
  const onlineRooms = useTeamRooms();
  const teamInvitations = useTeamInvitations(onlineRooms.refresh);
  const teamMembers = useTeamMembers(onlineRooms.isAvailable);
  const {
    agents,
    conversations,
    hasError,
    hasLoaded,
    isLoading,
    reconcileRoomTarget,
    refreshDirectory,
    rooms,
  } = useSidebarDirectory();
  const [query, setQuery] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteAction, setDeleteAction] = useState<"check" | "delete" | null>(null);
  const [deleteFailure, setDeleteFailure] = useState<RoomDeletionFailure | null>(null);
  const deletionRunningRef = useRef(false);
  const directCommandsRef = useRef(new Map<string, NonNullable<DeleteTarget["directCommand"]>>());
  const [directDeleteFailed, setDirectDeleteFailed] = useState(false);
  const createSubmittingRef = useRef(false);
  const unresolvedDeletionsRef = useRef(new Map<string, {
    failure: RoomDeletionFailure;
    ownerGeneration: number;
  }>());
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const onlineCreateCommandRef = useRef<{ id: string; payload: string } | null>(null);
  const activeTarget = useMemo(
    () => getActiveChatTargetFromPath(location.pathname),
    [location.pathname],
  );
  const conversationItems = useMemo(() => buildConversationItems({
    agents,
    conversations,
    locale,
    rooms,
    untitledRoomLabel,
    roomActivity,
    mainAgentId,
    mainThreadsActivity,
  }), [
    agents,
    conversations,
    locale,
    mainAgentId,
    mainThreadsActivity,
    roomActivity,
    rooms,
    untitledRoomLabel,
  ]);
  const items = useMemo(() => {
    const localItems = projectSidebarUnreadItems({
      activeTarget,
      chatUnreadAnchors,
      chatUnreadCounts,
      chatUnreadTargets,
      chatUnreadTimestamps,
      items: conversationItems,
    });
    if (onlineRooms.rooms.length === 0) {
      return localItems;
    }
    return sortConversationItems([
      ...localItems,
      ...onlineRooms.rooms.map((team) => buildTeamConversationItem({
        fallbackTitle: t("team.shared_room"),
        locale,
        summary: t(team.room.direct_user_id ? "team.direct_message" : "team.shared_room_summary"),
        team: team.room.direct_user_id ? { ...team, room: { ...team.room,
          name: teamMembers.find((member) => member.user_id === team.room.direct_user_id)?.display_name || teamMembers.find((member) => member.user_id === team.room.direct_user_id)?.username || team.room.direct_user_id,
          avatar: teamMembers.find((member) => member.user_id === team.room.direct_user_id)?.avatar || "",
        }} : team,
      })),
    ], locale);
  }, [
    activeTarget,
    chatUnreadAnchors,
    chatUnreadCounts,
    chatUnreadTargets,
    chatUnreadTimestamps,
    conversationItems,
    locale,
    onlineRooms.rooms,
    teamMembers,
    t,
  ]);
  const filteredItems = useMemo(
    () => filterConversationItems(items, query),
    [items, query],
  );

  const openConversation = useCallback((item: SidebarConversationItem) => {
    if (item.kind === "team") {
      setActiveItem(item.id);
      navigate(AppRouteBuilders.team(item.roomId));
      return;
    }
    const routeRoomId = item.routeRoomId ?? item.roomId;
    if (!routeRoomId) {
      return;
    }
    if (item.kind === "dm" && item.roomId) {
      clearRoomNotifications(item.roomId);
      clearTargetNotifications(item.unreadTargetKey || item.notificationKey);
    }
    setActiveItem(item.id);

    // 主智能体只有一个主窗口对话，直接进入它，不恢复其他历史标签。
    const conversationId = item.isPinned ? item.conversationId : item.unreadConversationId;
    const route = conversationId
      ? AppRouteBuilders.roomConversation(routeRoomId, conversationId)
      : AppRouteBuilders.room(routeRoomId);
    navigate(route);
  }, [clearRoomNotifications, clearTargetNotifications, navigate, setActiveItem]);

  const submitCreate = useCallback(async (submission: RoomDialogSubmission) => {
    if (createSubmittingRef.current) return;
    createSubmittingRef.current = true;
    setIsCreating(true);
    try {
		if (submission.location === "online") {
			const selectedAgents = agents.filter((agent) => submission.agentIds.includes(agent.id));
			const publishedAgents = selectedAgents.length > 0
				? await Promise.all(selectedAgents.map((agent) => publishControlAgentApi(
					agent.id,
					{ name: agent.name, avatar: agent.avatar },
				)))
				: [];
			const onlineIDBySourceID = new Map(publishedAgents.map((agent) => [agent.source_agent_id, agent.agent_id]));
			const input = {
				agent_ids: publishedAgents.map((agent) => agent.agent_id),
				avatar: submission.avatar,
				coordinator_agent_id: submission.hostAgentId
					? onlineIDBySourceID.get(submission.hostAgentId)
					: undefined,
				host_auto_reply_enabled: submission.hostAutoReplyEnabled,
          member_user_ids: submission.userIds,
          name: submission.name,
          private_messages_enabled: submission.privateMessagesEnabled,
          skill_names: submission.skillNames,
        };
        const payload = JSON.stringify(input);
        const command = onlineCreateCommandRef.current?.payload === payload
          ? onlineCreateCommandRef.current
          : { id: generateUuid(), payload };
        onlineCreateCommandRef.current = command;
        const created = await createTeamRoom(input, command.id);
        onlineCreateCommandRef.current = null;
        setIsCreateOpen(false);
        onlineRooms.refresh();
        navigate(AppRouteBuilders.team(created.room.id));
        return;
      }
      const context = await createRoom({
        agent_ids: submission.agentIds,
        avatar: submission.avatar,
        host_agent_id: submission.hostAgentId,
        host_auto_reply_enabled: submission.hostAutoReplyEnabled,
        name: submission.name,
        private_messages_enabled: submission.privateMessagesEnabled,
        skill_names: submission.skillNames,
      });
      setIsCreateOpen(false);
      refreshDirectory();
      navigate(AppRouteBuilders.room(context.room.id));
    } finally {
      createSubmittingRef.current = false;
      setIsCreating(false);
    }
	}, [agents, navigate, onlineRooms, refreshDirectory]);

  const finishDeletion = useCallback((target: DeleteTarget) => {
    unresolvedDeletionsRef.current.delete(target.id);
    setDeleteTarget(null);
    setDeleteFailure(null);
    discardRoomChatState(target.id);
    if (activeItemId === target.id) {
      setActiveItem(null);
    }
  }, [activeItemId, discardRoomChatState, setActiveItem]);

  const reconcileDeletion = useCallback(async (
    target: DeleteTarget,
    failure: RoomDeletionFailure,
    ownerGeneration: number,
  ) => {
    try {
      const targetStillExists = await reconcileRoomTarget(target.id);
      if (!isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
        return;
      }
      if (failure.kind === "committed_cleanup_incomplete") {
        const next = {
          ...failure,
          directoryCheck: targetStillExists ? "target_present" : "target_absent",
        } as const;
        unresolvedDeletionsRef.current.set(target.id, { failure: next, ownerGeneration });
        setDeleteFailure(next);
        return;
      }
      if (targetStillExists) {
        const next = {
          directoryCheck: "target_present",
          kind: failure.kind === "resource_absent"
            ? "resource_absent"
            : "outcome_unknown",
        } as const;
        unresolvedDeletionsRef.current.set(target.id, { failure: next, ownerGeneration });
        setDeleteFailure(next);
        return;
      }
      finishDeletion(target);
    } catch {
      if (!isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
        return;
      }
      const next = { ...failure, directoryCheck: "failed" } as const;
      unresolvedDeletionsRef.current.set(target.id, { failure: next, ownerGeneration });
      setDeleteFailure(next);
    }
  }, [finishDeletion, reconcileRoomTarget]);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget || deletionRunningRef.current || (deleteTarget.agentId && isMainAgent(deleteTarget.agentId))) {
      return;
    }
    deletionRunningRef.current = true;
    const ownerGeneration = captureAuthOwnerScopeGeneration();
    const target = deleteTarget;
    try {
      if (target.directCommand) {
        if (target.directCommand.ownerGeneration !== ownerGeneration) return;
        setDeleteAction("delete");
        setDirectDeleteFailed(false);
        try {
          await updateTeamRoomSettings(target.id, { hide_direct: true }, target.directCommand.version, target.directCommand.id);
          if (!isAuthOwnerScopeGenerationCurrent(ownerGeneration)) return;
          directCommandsRef.current.delete(target.id);
          finishDeletion(target);
          onlineRooms.remove(target.id);
          onlineRooms.refresh();
          const selected = new URLSearchParams(location.search).get("room_id") ?? onlineRooms.rooms[0]?.room.id;
          if (location.pathname === AppRouteBuilders.team() && selected === target.id) {
            setActiveItem(null);
            navigate(AppRouteBuilders.home());
          }
        } catch {
          if (isAuthOwnerScopeGenerationCurrent(ownerGeneration)) setDirectDeleteFailed(true);
        }
        return;
      }
      const command = getRoomDeletionCommand(deleteFailure);
      if (command === "dismiss") {
        finishDeletion(target);
        return;
      }
      if (deleteFailure && command === "reconcile") {
        setDeleteAction("check");
        await reconcileDeletion(target, deleteFailure, ownerGeneration);
        return;
      }

      setDeleteAction("delete");
      setDeleteFailure(null);
      try {
        await deleteRoom(target.id);
        if (!isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
          return;
        }
        finishDeletion(target);
        refreshDirectory();
      } catch (error) {
        if (!isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
          return;
        }
        const failure = projectRoomDeletionFailure(projectMutationFailure(
          error,
          "Room 删除结果暂时无法确认",
        ));
        if (failure.kind === "not_applied") {
          unresolvedDeletionsRef.current.delete(target.id);
        } else {
          unresolvedDeletionsRef.current.set(target.id, { failure, ownerGeneration });
        }
        setDeleteFailure(failure);
        if (failure.kind !== "not_applied") {
          setDeleteAction("check");
          await reconcileDeletion(target, failure, ownerGeneration);
        }
      }
    } finally {
      deletionRunningRef.current = false;
      setDeleteAction(null);
    }
  }, [
    location, navigate, onlineRooms, setActiveItem,
    deleteFailure,
    deleteTarget,
    finishDeletion,
    reconcileDeletion,
    refreshDirectory,
  ]);

  const requestDelete = useCallback((item: SidebarConversationItem) => {
    if (deletionRunningRef.current || !item.canDelete || !item.roomId || (item.kind === "dm" && isMainAgent(item.agentId))) {
      return;
    }
    setDirectDeleteFailed(false);
    if (item.kind === "team" && item.directUserId) {
      const room = onlineRooms.rooms.find((value) => value.room.id === item.roomId);
      if (!room) return;
      const generation = captureAuthOwnerScopeGeneration();
      const previous = directCommandsRef.current.get(item.roomId);
      const command = previous?.ownerGeneration === generation ? previous : {
        id: generateUuid(), version: room.room.configuration_version, ownerGeneration: generation,
      };
      directCommandsRef.current.set(item.roomId, command);
      setDeleteFailure(null);
      setDeleteTarget({ id: item.roomId, name: item.title, directCommand: command });
      return;
    }
    const unresolved = unresolvedDeletionsRef.current.get(item.roomId);
    setDeleteFailure(
      unresolved?.ownerGeneration === captureAuthOwnerScopeGeneration()
        ? unresolved.failure
        : null,
    );
    setDeleteTarget({ id: item.roomId, name: item.title, agentId: item.kind === "dm" ? item.agentId : undefined });
  }, [onlineRooms.rooms]);

  const cancelDelete = useCallback(() => {
    if (deletionRunningRef.current) {
      return;
    }
    // 关闭只隐藏确认框；结果未知的原删除仍按 exact Room 保留，
    // 再次打开时继续核对，不能伪装成一项全新的安全删除。
    setDeleteFailure(null);
    setDeleteTarget(null);
  }, []);

  const isItemActive = useCallback((item: SidebarConversationItem) => {
    if (item.kind === "team") {
      const selectedRoomId = new URLSearchParams(location.search).get("room_id")
        ?? onlineRooms.rooms[0]?.room.id;
      return location.pathname === AppRouteBuilders.team() && selectedRoomId === item.roomId;
    }
    return activeItemId === item.id || Boolean(item.roomId && activeItemId === item.roomId);
  }, [activeItemId, location.pathname, location.search, onlineRooms.rooms]);

  return {
    create: {
      cancel: () => setIsCreateOpen(false),
      isCreating,
      isOpen: isCreateOpen,
      open: () => setIsCreateOpen(true),
      openAgent: () => navigate(AppRouteBuilders.contactsCreate()),
      onlineAvailable: onlineRooms.isAvailable,
      submit: submitCreate,
      users: teamMembers,
    },
    deletion: {
      directDeleteFailed,
      action: deleteAction,
      cancel: cancelDelete,
      confirm: confirmDelete,
      failure: deleteFailure,
      request: requestDelete,
      target: deleteTarget,
    },
    directory: {
      agents,
      // 主智能体是内置的，只有它时视为还没有自建 Agent，侧栏展示「AI 队友」引导卡。
      hasCustomAgents: hasLoaded && agents.some((agent) => !isMainAgent(agent.id)),
    },
    list: {
      hasError,
      hasLoaded,
      isItemActive,
      isLoading,
      items: filteredItems,
      openConversation,
      query,
      retry: refreshDirectory,
      setQuery,
    },
    invitations: {...teamInvitations, invitations: teamInvitations.invitations.filter((invitation) => !onlineRooms.rooms.some((room) => room.room.direct_user_id === invitation.invited_by_user_id))},
  };
}

function filterConversationItems(
  items: SidebarConversationItem[],
  query: string,
): SidebarConversationItem[] {
  const search = createUiSearchMatcher(query);
  return items.filter((item) => {
    return search.matches([
      item.title,
      item.summary,
      ...item.members.map((member) => member.name),
    ]);
  });
}

function subscribeRuntimeIdentity(listener: () => void): () => void {
  window.addEventListener(USER_PREFERENCES_CHANGED_EVENT, listener);
  return () => window.removeEventListener(USER_PREFERENCES_CHANGED_EVENT, listener);
}
