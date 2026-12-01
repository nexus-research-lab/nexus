import { useMemo } from "react";

import { getExternalSessionKeyFromConversationId } from "@/shared/navigation/external-session-conversation-id";
import type { Agent } from "@/types/agent/agent";
import type { RoomContextAggregate } from "@/types/conversation/room";

import { useRoomExternalSessions } from "../use-room-external-sessions";
import {
  buildRoomPageBaseModel,
  buildRoomPageModel,
  type RoomPageModel,
} from "./room-page-model";

interface UseRoomPageModelOptions {
  agents: Agent[];
  conversationId?: string | null;
  preferredConversationIds?: readonly string[];
  roomContexts: RoomContextAggregate[];
  roomId?: string | null;
  sessionKey?: string | null;
}

type RoomExternalSessionsViewState = {
  failure: ReturnType<typeof useRoomExternalSessions>["externalSessionFailure"];
  isLoading: boolean;
  isStale: boolean;
  refresh: () => void;
};

export type RoomPageViewModel = RoomPageModel & {
  externalSessions: RoomExternalSessionsViewState;
};

function normalizeRouteSessionKey(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

function getExternalAgentId(base: ReturnType<typeof buildRoomPageBaseModel>): string | null {
  return base.currentAgent?.agent_id ?? null;
}

function getExternalRoomId(base: ReturnType<typeof buildRoomPageBaseModel>): string | null {
  return base.currentRoom?.id ?? null;
}

function getExternalRoomType(base: ReturnType<typeof buildRoomPageBaseModel>): string | null {
  return base.currentRoom?.room_type ?? null;
}

export function useRoomPageModel({
  agents,
  conversationId,
  preferredConversationIds = [],
  roomContexts,
  roomId,
  sessionKey,
}: UseRoomPageModelOptions): RoomPageViewModel {
  const base = useMemo(
    () => buildRoomPageBaseModel({
      agents,
      conversationId,
      preferredConversationIds,
      roomContexts,
      roomId,
    }),
    [agents, conversationId, preferredConversationIds, roomContexts, roomId],
  );
  const routeSessionKey = normalizeRouteSessionKey(sessionKey);
  const externalSessions = useRoomExternalSessions({
    agentId: getExternalAgentId(base),
    roomId: getExternalRoomId(base),
    roomType: getExternalRoomType(base),
  });
  const isSelectionReady = (
    !preferredConversationIds[0]
    || !getExternalSessionKeyFromConversationId(preferredConversationIds[0])
    || externalSessions.isExternalSessionCatalogReady
  );

  return useMemo(
    () => ({
      ...buildRoomPageModel({
        base,
        externalAgentSessions: externalSessions.externalAgentSessions,
        externalRoomConversations: externalSessions.externalRoomConversations,
        isSelectionReady,
        preferredConversationIds,
        routeRoomId: roomId ?? null,
        routeSessionKey,
      }),
      externalSessions: {
        failure: externalSessions.externalSessionFailure,
        isLoading: externalSessions.isRefreshingExternalSessions,
        isStale: externalSessions.isExternalSessionCatalogStale,
        refresh: externalSessions.refreshExternalSessions,
      },
    }),
    [
      base,
      externalSessions.externalAgentSessions,
      externalSessions.externalRoomConversations,
      externalSessions.externalSessionFailure,
      externalSessions.isExternalSessionCatalogStale,
      externalSessions.isRefreshingExternalSessions,
      externalSessions.refreshExternalSessions,
      isSelectionReady,
      preferredConversationIds,
      roomId,
      routeSessionKey,
    ],
  );
}
