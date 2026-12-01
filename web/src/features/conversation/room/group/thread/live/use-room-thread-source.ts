// INPUT: Exact Room conversation data and source-aware file callback.
// OUTPUT: Stable live Thread source preserving file path and workspace identity.
// POS: Room Thread publication boundary; callback updates do not replace the source.

import type { WorkspaceFileOpenHandler } from "@/lib/workspace-file-action";
import { useCallback, useEffect, useMemo, useRef } from "react";

import type { Message } from "@/types/conversation/message/entity";
import type {
  RoomAgentExecutionState,
  RoomPendingAgentSlotState,
} from "@/types/agent/agent-conversation";
import type { PendingPermission } from "@/types/conversation/interaction/permission";

import { useGroupThread } from "../group-thread-state";
import {
  useRoomThreadLiveStore,
  type RoomThreadLiveSource,
} from "./room-thread-live-store";

interface UseRoomThreadSourceOptions {
  agentAvatarMap: Record<string, string | null>;
  agentNameMap: Record<string, string>;
  conversationId: string | null;
  messageGroups: Map<string, Message[]>;
  onOpenWorkspaceFile?: WorkspaceFileOpenHandler;
  pendingPermissionGroups: Map<string, PendingPermission[]>;
  pendingSlotGroups: Map<string, RoomPendingAgentSlotState[]>;
  roomAgentExecutionStateGroups: Map<string, RoomAgentExecutionState[]>;
}

export function useRoomThreadSource({
  agentAvatarMap,
  agentNameMap,
  conversationId,
  messageGroups,
  onOpenWorkspaceFile,
  pendingPermissionGroups,
  pendingSlotGroups,
  roomAgentExecutionStateGroups,
}: UseRoomThreadSourceOptions): void {
  const { closeThread } = useGroupThread();
  const setSource = useRoomThreadLiveStore((state) => state.setSource);
  const clearSource = useRoomThreadLiveStore((state) => state.clearSource);
  const openWorkspaceFile = useStableWorkspaceFileOpener(onOpenWorkspaceFile);
  const canOpenWorkspaceFile = Boolean(onOpenWorkspaceFile);
  const source = useMemo<RoomThreadLiveSource>(() => ({
    agentAvatarMap,
    agentNameMap,
    messageGroups,
    onOpenWorkspaceFile: canOpenWorkspaceFile
      ? openWorkspaceFile
      : undefined,
    pendingPermissionGroups,
    pendingSlotGroups,
    roomAgentExecutionStateGroups,
  }), [
    agentAvatarMap,
    agentNameMap,
    canOpenWorkspaceFile,
    messageGroups,
    openWorkspaceFile,
    pendingPermissionGroups,
    pendingSlotGroups,
    roomAgentExecutionStateGroups,
  ]);

  useEffect(() => {
    closeThread();
  }, [closeThread, conversationId]);
  useEffect(() => {
    setSource(source);
  }, [setSource, source]);
  useEffect(() => () => clearSource(), [clearSource]);
}

function useStableWorkspaceFileOpener(
  onOpenWorkspaceFile: WorkspaceFileOpenHandler | undefined,
): WorkspaceFileOpenHandler {
  const callbackRef = useRef(onOpenWorkspaceFile);
  useEffect(() => {
    callbackRef.current = onOpenWorkspaceFile;
  }, [onOpenWorkspaceFile]);
  return useCallback<WorkspaceFileOpenHandler>((path, workspaceAgentId) => {
    callbackRef.current?.(path, workspaceAgentId);
  }, []);
}
