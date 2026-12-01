// INPUT: 账号作用域、Team 资源、成员新快照与显式读取/发送动作。
// OUTPUT: 可取消的读取恢复、同步快照与冻结意图的消息重试。
// POS: Team 聊天资源生命周期所有者；元数据刷新按持久水位补拉差量，不重载消息历史。
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  buildTeamStreamUrl,
  getTeamDifference,
	getTeamRoom,
 getTeamDeliveryStatuses,
  getTeamSnapshot,
  markTeamRoomRead,
  postTeamMessage,
  listTeamRooms,
  type TeamMessage,
	type TeamRoomDetails,
} from "@/lib/api/conversation/team-api";
import { ApiRequestError } from "@/lib/api/core/http-error";
import { useWebSocket } from "@/lib/websocket/use-socket";
import {
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
  subscribeAuthOwnerScopeGeneration,
} from "@/shared/auth/auth-owner-generation";
import { hasTeamAccess, useAuth } from "@/shared/auth/auth-context";
import { generateUuid } from "@/shared/lib/uuid";

import { parseTeamStreamEvent } from "./team-stream-event";
import { useTeamRefresh } from "./use-team-refresh";
import { TeamMessageOutbox, type TeamMessageIntent } from "./team-message-outbox";
import { isTeamCommandUnapplied } from "./team-command-outcome";

export function useTeamRoom(roomId: string | null) {
  const { status } = useAuth();
  const canUseRelay = hasTeamAccess(status);
  const [room, setRoom] = useState<TeamRoomDetails | null>(null);
  const [messages, setMessages] = useState<TeamMessage[]>([]);
  const [error, setError] = useState<"load" | "send" | "rate_limited" | "sync" | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [historyBefore, setHistoryBefore] = useState(0);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [historyPrependToken, setHistoryPrependToken] = useState(0);
  const historyRef = useRef<{ through: number; snapshot: number } | null>(null);
  const pendingReadRef = useRef(0);
  const readControllerRef = useRef<AbortController | null>(null);
  const historyControllerRef = useRef<AbortController | null>(null);
  const [hasUnconfirmedSend, setHasUnconfirmedSend] = useState(false);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const retryControllerRef = useRef<AbortController | null>(null);
  const roomRef = useRef<TeamRoomDetails | null>(null);
  const cursorRef = useRef(0);
  const messagesRef = useRef<TeamMessage[]>([]);
  const syncingRef = useRef<object | null>(null);
  const recoveringRef = useRef(false);
  const reloadRequestRef = useRef(0);
  const sendingRef = useRef(false);
  const pendingHighWaterRef = useRef(0);
  const pendingSendRef = useRef<TeamMessageIntent | null>(null);
  const outboxRef = useRef<TeamMessageOutbox | null>(null);
  const controlUserId = status?.control_user_id ?? status?.user_id;
  const organizationId = status?.organization_id;
  const ownerGeneration = useSyncExternalStore(
    subscribeAuthOwnerScopeGeneration,
    captureAuthOwnerScopeGeneration,
    captureAuthOwnerScopeGeneration,
  );

  const restorePending = useCallback(() => {
    const pending = outboxRef.current?.read()[0] ?? null;
    pendingSendRef.current = pending;
    setHasUnconfirmedSend(Boolean(pending));
    setPendingText(pending?.text ?? null);
  }, []);

  const replaceMessages = useCallback((next: TeamMessage[]) => {
    const merged = mergeTeamMessages(next);
    for (const message of merged) {
      if (message.author_type === "user" && message.author_user_id === controlUserId) outboxRef.current?.confirm(message.client_message_id);
    }
    restorePending();
    messagesRef.current = merged;
    setMessages(merged);
  }, [controlUserId, restorePending]);

  const handleReadFailure = useCallback((cause: unknown) => {
    if (cause instanceof ApiRequestError && [401, 403, 404].includes(cause.status)) {
      // 明确撤权不能保留连接与可发送的旧快照，私有未确认意图仍保留待后续对账。
      roomRef.current = null;
      reloadRequestRef.current += 1;
      setRoom(null);
      messagesRef.current = [];
      setMessages([]);
      setError("load");
      return;
    }
    setError("sync");
  }, []);

  const updateDetails = useCallback((next: TeamRoomDetails) => {
    const current = roomRef.current;
    if (!current || current.room.id !== next.room.id ||
      current.room.membership_version > next.room.membership_version ||
      current.room.configuration_version > next.room.configuration_version) return;
    const deliveries = new Map((current.deliveries ?? []).map((item) => [item.id, item]));
    for (const item of next.deliveries ?? []) deliveries.set(item.id, item);
    const updated = {...next, deliveries: [...deliveries.values()], last_read_message_seq: Math.max(current.last_read_message_seq ?? 0, next.last_read_message_seq ?? 0)};
    roomRef.current = updated;
    setRoom(updated);
  }, []);

  const detailsRequestRef = useRef(0);
  const refreshDetails = useCallback(async (signal?: AbortSignal) => {
    const requestID = ++detailsRequestRef.current;
    const reloadID = reloadRequestRef.current;
    const generation = captureAuthOwnerScopeGeneration();
    const current = roomRef.current;
    if (!current) return;
    try {
      const next = await getTeamRoom(current.room.id, signal);
      if (signal?.aborted || reloadID !== reloadRequestRef.current) return;
      const olderIds = messagesRef.current.filter((item) => item.message_seq <= next.conversation.high_water_message_seq - 100).map((item) => item.id);
      const olderStatuses = await getTeamDeliveryStatuses(current.room.id, olderIds, signal);
      next.deliveries = [...olderStatuses, ...(next.deliveries ?? [])];
      if (!signal?.aborted && requestID === detailsRequestRef.current && reloadID === reloadRequestRef.current && isAuthOwnerScopeGenerationCurrent(generation)) {
        updateDetails(next);
        return next;
      }
    } catch (cause) {
      if (!signal?.aborted && requestID === detailsRequestRef.current && reloadID === reloadRequestRef.current && isAuthOwnerScopeGenerationCurrent(generation)) handleReadFailure(cause);
    }
  }, [handleReadFailure, updateDetails]);

  const reload = useCallback(async (signal?: AbortSignal) => {
    if (!canUseRelay) {
      return false;
    }
    const requestID = ++reloadRequestRef.current;
    readControllerRef.current?.abort();
    readControllerRef.current = null;
    pendingReadRef.current = 0;
    historyControllerRef.current?.abort();
    historyControllerRef.current = null;
    historyRef.current = null;
    setIsHistoryLoading(false);
    setHistoryError(false);
    setHistoryBefore(0);
    const directory = await listTeamRooms(signal);
    const listed = roomId
      ? directory.rooms.find((candidate) => candidate.room.id === roomId)
      : directory.rooms[0];
    if (!listed) {
      throw new ApiRequestError("Team Room 不存在", 404);
    }
	const value = await getTeamRoom(listed.room.id, signal);
    const through = value.conversation.high_water_message_seq;
    const after = Math.max(0, through - 100);
    const snapshot = await getTeamSnapshot(value.conversation.id, new URLSearchParams({
      after_message_seq: String(after), limit: "100",
      through_message_seq: String(through),
      snapshot_seq: String(value.conversation.high_water_sync_event_seq),
      stream_epoch: value.conversation.stream_epoch,
    }), signal);
    if (signal?.aborted || requestID !== reloadRequestRef.current) {
      return false;
    }
    roomRef.current = value;
    outboxRef.current = controlUserId && organizationId
      ? new TeamMessageOutbox(JSON.stringify([organizationId, controlUserId, value.conversation.id]))
      : null;
    cursorRef.current = snapshot.snapshot_seq;
    pendingHighWaterRef.current = snapshot.snapshot_seq;
    historyRef.current = { through, snapshot: snapshot.snapshot_seq };
    setHistoryBefore(after);
    replaceMessages(snapshot.messages);
    setRoom(value);
    setError(null);
    return true;
  }, [canUseRelay, controlUserId, organizationId, replaceMessages, roomId]);

  const markRead = useCallback(async (messageSeq: number) => {
    const value = roomRef.current;
    if (!value || messageSeq <= (value.last_read_message_seq ?? 0)) return;
    pendingReadRef.current = Math.max(pendingReadRef.current, messageSeq);
    if (readControllerRef.current) return;
    const controller = new AbortController();
    const requestID = reloadRequestRef.current;
    readControllerRef.current = controller;
    try {
      while (pendingReadRef.current > (roomRef.current?.last_read_message_seq ?? 0)) {
        const through = pendingReadRef.current;
        const result = await markTeamRoomRead(value.room.id, through, value.conversation.stream_epoch, controller.signal);
        const current = roomRef.current;
        if (controller.signal.aborted || requestID !== reloadRequestRef.current || !current) return;
        if (result.last_read_message_seq < through) throw new Error("阅读水位未确认");
        updateDetails({...current, last_read_message_seq: result.last_read_message_seq});
      }
    } catch (cause) {
      if (!controller.signal.aborted && requestID === reloadRequestRef.current) handleReadFailure(cause);
    } finally {
      if (readControllerRef.current === controller) readControllerRef.current = null;
    }
  }, [handleReadFailure, updateDetails]);

  const loadEarlier = useCallback(async (preparePrepend?: () => void) => {
    const value = roomRef.current;
    const anchor = historyRef.current;
    if (!value || !anchor || !historyBefore || historyControllerRef.current) return false;
    const controller = new AbortController();
    const requestID = reloadRequestRef.current;
    historyControllerRef.current = controller;
    setIsHistoryLoading(true);
    setHistoryError(false);
    const after = Math.max(0, historyBefore - 100);
    try {
      const page = await getTeamSnapshot(value.conversation.id, new URLSearchParams({
        after_message_seq: String(after), limit: String(historyBefore - after),
        through_message_seq: String(anchor.through), snapshot_seq: String(anchor.snapshot),
        stream_epoch: value.conversation.stream_epoch,
      }), controller.signal);
      const deliveries = await getTeamDeliveryStatuses(value.room.id, page.messages.map((item) => item.id), controller.signal);
      if (controller.signal.aborted || requestID !== reloadRequestRef.current) return false;
      if (roomRef.current) updateDetails({...roomRef.current, deliveries});
      // 提交前才记录高度；网络等待期间的新消息增长不属于本次前插。
      preparePrepend?.();
      // 历史前插不改变实时差量游标，也不能覆盖加载期间到达的新消息。
      replaceMessages([...page.messages, ...messagesRef.current]);
      setHistoryBefore(after);
      setHistoryPrependToken((token) => token + 1);
      return true;
    } catch (cause) {
      if (!controller.signal.aborted && requestID === reloadRequestRef.current) {
        setHistoryError(true);
        handleReadFailure(cause);
      }
      return false;
    } finally {
      if (historyControllerRef.current === controller) {
        historyControllerRef.current = null;
        setIsHistoryLoading(false);
      }
    }
  }, [handleReadFailure, historyBefore, replaceMessages, updateDetails]);

  const retryLoad = useCallback(async () => {
    if (retryControllerRef.current) return;
    const controller = new AbortController();
    retryControllerRef.current = controller;
    setIsLoading(true);
    try {
      await reload(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) { handleReadFailure(cause); setError("load"); }
    } finally {
      if (retryControllerRef.current === controller) {
        retryControllerRef.current = null;
        setIsLoading(false);
      }
    }
  }, [handleReadFailure, reload]);

  const synchronize = useCallback(async (highWaterSeq: number) => {
    pendingHighWaterRef.current = Math.max(pendingHighWaterRef.current, highWaterSeq);
    if (syncingRef.current) {
      return;
    }
    const sync = {};
    syncingRef.current = sync;
    try {
      while (cursorRef.current < pendingHighWaterRef.current) {
        const value = roomRef.current;
        if (!value) {
          return;
        }
        try {
          const difference = await getTeamDifference(
            value.conversation.sync_stream_id,
            cursorRef.current,
            value.conversation.stream_epoch,
          );
          if (syncingRef.current !== sync || roomRef.current?.conversation.id !== value.conversation.id || roomRef.current.conversation.stream_epoch !== value.conversation.stream_epoch) {
            return;
          }
          replaceMessages([
            ...messagesRef.current,
            ...difference.events.map((event) => event.message),
          ]);
          if (difference.next_seq <= cursorRef.current) {
            return;
          }
          cursorRef.current = difference.next_seq;
          pendingHighWaterRef.current = Math.max(
            pendingHighWaterRef.current,
            difference.high_water_seq,
          );
        } catch (cause) {
          // 切群或换代后的旧请求失败不能撤销当前会话，也不能触发旧快照恢复。
          if (syncingRef.current !== sync || roomRef.current?.conversation.id !== value.conversation.id || roomRef.current.conversation.stream_epoch !== value.conversation.stream_epoch) {
            return;
          }
          if (cause instanceof ApiRequestError && cause.failure?.code === "team.full_snapshot_required") {
            if (!await reload()) {
              return;
            }
            continue;
          }
          throw cause;
        }
      }
      setError((current) => current === "sync" ? null : current);
    } finally {
      if (syncingRef.current === sync) syncingRef.current = null;
    }
  }, [reload, replaceMessages]);

  useEffect(() => {
    pendingSendRef.current = null;
    outboxRef.current = null;
    setHasUnconfirmedSend(false);
    setPendingText(null);
    if (!canUseRelay) {
      roomRef.current = null;
      replaceMessages([]);
      setRoom(null);
      setError(null);
      setIsLoading(false);
      return;
    }
    const controller = new AbortController();
    recoveringRef.current = false;
    roomRef.current = null;
    cursorRef.current = 0;
    pendingHighWaterRef.current = 0;
    replaceMessages([]);
    setRoom(null);
    setError(null);
    setIsLoading(true);
    void reload(controller.signal)
      .catch(() => {
        if (!controller.signal.aborted) {
          setError("load");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });
    return () => {
      controller.abort();
      readControllerRef.current?.abort();
      readControllerRef.current = null;
      historyControllerRef.current?.abort();
      historyControllerRef.current = null;
      syncingRef.current = null;
      retryControllerRef.current?.abort();
      retryControllerRef.current = null;
      reloadRequestRef.current += 1;
    };
  }, [canUseRelay, ownerGeneration, reload, replaceMessages]);

  const recoverStream = useCallback(async () => {
    if (recoveringRef.current) {
      return;
    }
    recoveringRef.current = true;
    roomRef.current = null;
    cursorRef.current = 0;
    pendingHighWaterRef.current = 0;
    setRoom(null);
    replaceMessages([]);
    setIsLoading(true);
    try {
      await reload();
    } catch {
      setError("load");
    } finally {
      recoveringRef.current = false;
      setIsLoading(false);
    }
  }, [reload, replaceMessages]);

  const refreshRoom = useTeamRefresh(canUseRelay && room ? `${ownerGeneration}:${room.room.id}` : null, async (signal) => {
    const next = await refreshDetails(signal);
    if (!next || signal.aborted || roomRef.current?.room.id !== next.room.id) return;
    try {
      // 目录变更或恢复连接后，按持久水位补读，推送本身不作为消息事实。
      if (next.conversation.stream_epoch !== room?.conversation.stream_epoch) {
        await recoverStream();
      } else {
        await synchronize(next.conversation.high_water_sync_event_seq);
      }
    } catch (cause) {
      if (!signal.aborted) handleReadFailure(cause);
    }
  });

  const handleStreamMessage = useCallback((message: unknown) => {
    const value = roomRef.current;
    const event = value ? parseTeamStreamEvent(message, value) : null;
    if (!event) {
      return;
    }
    if (event.type === "stream.reset_required") {
      void recoverStream();
      return;
    }
    void synchronize(event.high_water_seq).catch(handleReadFailure);
    // 同水位也可能是投递领取或失败提示；共享进度独立于消息序列。
    refreshRoom();
  }, [handleReadFailure, recoverStream, synchronize, refreshRoom]);
  useWebSocket({
    autoConnect: canUseRelay && Boolean(room),
    onMessage: handleStreamMessage,
    reconnect: true,
    url: room
      ? buildTeamStreamUrl(
          room.conversation.sync_stream_id,
          room.conversation.stream_epoch,
        )
      : "",
  });

  const send = useCallback(async (text: string, agentIds: string[] = [], attachments: NonNullable<import("@/lib/api/conversation/team-api").TeamMessageContent["attachments"]> = []) => {
    const generation = captureAuthOwnerScopeGeneration();
    const value = roomRef.current;
    const normalized = (pendingSendRef.current?.text ?? text).trim();
    if (!canUseRelay || !value || (!normalized && !(pendingSendRef.current?.attachments ?? attachments).length) || sendingRef.current) {
      return false;
    }
    sendingRef.current = true;
    setIsSending(true);
    setError(null);
	const normalizedAgentIDs = [...new Set(agentIds)];
    // 未确认的写入必须重放原始意图，不能在刷新成员后替换版本或静默丢弃目标。
    const previous = pendingSendRef.current;
    const command = previous ?? { agentIds: normalizedAgentIDs, id: generateUuid(), text: normalized, membershipVersion: value.room.membership_version, ...(attachments.length ? {attachments} : {}) };
    try {
      if (!outboxRef.current) throw new Error("缺少在线账号的持久化作用域");
      outboxRef.current.save(command);
      pendingSendRef.current = command;
      setPendingText(command.text);
      setHasUnconfirmedSend(true);
      const commit = await postTeamMessage(
        value.conversation.id,
        command.text,
        command.id,
		command.agentIds.length > 0 ? { agentIds: command.agentIds, expectedMembershipVersion: command.membershipVersion } : undefined,
        command.attachments,
      );
      if (!isAuthOwnerScopeGenerationCurrent(generation)) return false;
      outboxRef.current.confirm(command.id);
      replaceMessages([...messagesRef.current, commit.message]);
      try {
        await synchronize(commit.high_water_seq);
      } catch (cause) {
        handleReadFailure(cause);
      }
      return true;
    } catch (cause) {
      if (!isAuthOwnerScopeGenerationCurrent(generation)) return false;
      if (isTeamCommandUnapplied(cause, previous !== null)) {
        outboxRef.current?.confirm(command.id);
        pendingSendRef.current = null;
        setHasUnconfirmedSend(false);
        setPendingText(null);
      }
      await refreshDetails().catch(() => undefined);
      if (roomRef.current) setError(cause instanceof ApiRequestError && cause.failure?.code === "team.agent_rate_limited" ? "rate_limited" : "send");
      return false;
    } finally {
      sendingRef.current = false;
      setIsSending(false);
    }
  }, [canUseRelay, handleReadFailure, refreshDetails, replaceMessages, synchronize]);

  return {
    error: canUseRelay ? error : null,
    isLoading: canUseRelay && isLoading,
    isSending: canUseRelay && isSending,
    hasUnconfirmedSend: canUseRelay && hasUnconfirmedSend,
    pendingText: canUseRelay ? pendingText : null,
    pendingAttachmentNames: canUseRelay ? (pendingSendRef.current?.attachments ?? []).map((file) => file.name) : [],
    messages: canUseRelay ? messages : [],
    retryLoad,
    loadEarlier,
    markRead,
    hasEarlier: canUseRelay && historyBefore > 0,
    isHistoryLoading: canUseRelay && isHistoryLoading,
    historyError: canUseRelay && historyError,
    historyPrependToken,
    room: canUseRelay ? room : null,
    send,
    updateDetails,
  };
}

function mergeTeamMessages(messages: TeamMessage[]): TeamMessage[] {
  return [...new Map(messages.map((message) => [message.id, message])).values()]
    .sort((left, right) => left.message_seq - right.message_seq);
}
