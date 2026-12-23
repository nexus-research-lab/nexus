import { readMessageRoundOutcome } from "@/lib/conversation/round-outcome";
import type {
  AssistantMessage,
  AssistantMessageStatus,
  Message,
} from "@/types/conversation/message/entity";
import type { ChatAckData } from "@/types/conversation/message/event";
import type { RoundLifecycleStatus } from "@/types/conversation/message/event";
import type {
  AgentConversationChatType,
  AgentConversationRuntimePhase,
  AgentConversationRuntimeStatus,
} from "@/types/agent/agent-conversation";

import {
  areRuntimeSnapshotsEqual,
  type AgentConversationRuntimeSnapshot,
} from "./conversation-runtime-state";

interface ActiveMessageTracker {
  roundId: string;
  status: AssistantMessageStatus;
}

type IsRoundTerminal = (roundId: string) => boolean;

function isTerminalAssistantStatus(status?: AssistantMessageStatus): boolean {
  return status === "done" || status === "cancelled" || status === "error";
}

function hasTerminalAssistantProjection(message: AssistantMessage): boolean {
  return Boolean(message.result_summary)
    || Boolean(message.stop_reason)
    || isTerminalAssistantStatus(message.stream_status);
}

function collectTerminalMessageIds(messages: Message[]): Set<string> {
  const terminalMessageIds = new Set<string>();
  for (const message of messages) {
    if (
      message.role === "assistant" &&
      hasTerminalAssistantProjection(message)
    ) {
      terminalMessageIds.add(message.message_id);
    }
  }
  return terminalMessageIds;
}

function preserveActiveMessageTrackers(
  trackers: Map<string, ActiveMessageTracker>,
  terminalMessageIds: Set<string>,
  isRoundTerminal: IsRoundTerminal,
): Map<string, ActiveMessageTracker> {
  const nextTrackers = new Map<string, ActiveMessageTracker>();
  for (const [messageId, tracker] of trackers) {
    if (
      !terminalMessageIds.has(messageId) &&
      !isRoundTerminal(tracker.roundId)
    ) {
      nextTrackers.set(messageId, tracker);
    }
  }
  return nextTrackers;
}

function appendSnapshotMessageTrackers(
  trackers: Map<string, ActiveMessageTracker>,
  messages: Message[],
  isRoundTerminal: IsRoundTerminal,
): void {
  for (const message of messages) {
    if (
      message.role !== "assistant" ||
      hasTerminalAssistantProjection(message) ||
      isRoundTerminal(message.round_id)
    ) {
      continue;
    }
    trackers.set(message.message_id, {
      roundId: message.round_id,
      status: message.stream_status ?? "streaming",
    });
  }
}

export class AgentConversationRuntimeMachine {
  private chatType: AgentConversationChatType;

  private pendingRequestIds = new Set<string>();

  private runningRoundIds = new Set<string>();

  private terminalRoundIds = new Set<string>();

  private activeMessageTrackers = new Map<string, ActiveMessageTracker>();

  private pendingPermissionCount = 0;

  private runtimeStatus: AgentConversationRuntimeStatus = null;

  private listeners = new Set<() => void>();

  private snapshotCache: AgentConversationRuntimeSnapshot | null = null;

  public constructor(chatType: AgentConversationChatType) {
    this.chatType = chatType;
  }

  // useSyncExternalStore 订阅入口，返回取消订阅函数。
  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // 每次状态变更后重算快照，只在真实变化时通知订阅者。
  public emit(): void {
    const next = this.computeSnapshot();
    if (this.snapshotCache && areRuntimeSnapshotsEqual(this.snapshotCache, next)) {
      return;
    }
    this.snapshotCache = next;
    for (const listener of this.listeners) {
      listener();
    }
  }

  public setChatType(chatType: AgentConversationChatType): void {
    this.chatType = chatType;
  }

  public reset(): void {
    this.pendingRequestIds.clear();
    this.runningRoundIds.clear();
    this.terminalRoundIds.clear();
    this.activeMessageTrackers.clear();
    this.pendingPermissionCount = 0;
    this.runtimeStatus = null;
  }

  /** 发送中状态按 client_request_id 追踪，ack 后转为 canonical round。 */
  public trackOutboundRequest(clientRequestId: string): void {
    this.pendingRequestIds.add(clientRequestId);
  }

  public clearOutboundRequest(clientRequestId?: string | null): void {
    if (clientRequestId) {
      this.pendingRequestIds.delete(clientRequestId);
    }
  }

  public updateMessageStatus(
    messageId: string,
    status: AssistantMessageStatus,
    roundId?: string | null,
  ): void {
    const currentTracker = this.activeMessageTrackers.get(messageId);
    const resolvedRoundId = roundId ?? currentTracker?.roundId ?? "";
    if (resolvedRoundId && this.isRoundTerminal(resolvedRoundId)) {
      this.activeMessageTrackers.delete(messageId);
      return;
    }

    if (isTerminalAssistantStatus(status)) {
      this.activeMessageTrackers.delete(messageId);
      return;
    }

    this.activeMessageTrackers.set(messageId, {
      roundId: resolvedRoundId,
      status,
    });
  }

  public trackChatAck(ack: ChatAckData): void {
    if (ack.client_request_id) {
      this.pendingRequestIds.delete(ack.client_request_id);
    }
    if (ack.pending_snapshot) {
      this.activeMessageTrackers.clear();
    }

    for (const slot of ack.pending) {
      const roundId = slot.round_id?.trim() || ack.round_id;
      if (this.isRoundTerminal(roundId)) {
        continue;
      }
      this.terminalRoundIds.delete(roundId);
      this.activeMessageTrackers.set(slot.msg_id, {
        roundId,
        status: slot.status,
      });
    }
  }

  public trackAssistantMessage(message: AssistantMessage): void {
    if (this.isRoundTerminal(message.round_id)) {
      this.activeMessageTrackers.delete(message.message_id);
      return;
    }

    if (hasTerminalAssistantProjection(message)) {
      this.activeMessageTrackers.delete(message.message_id);
      return;
    }

    this.activeMessageTrackers.set(message.message_id, {
      roundId: message.round_id,
      status: message.stream_status ?? "streaming",
    });
  }

  public trackRoundStatus(
    roundId: string,
    status: RoundLifecycleStatus,
  ): void {
    if (status === "running") {
      this.terminalRoundIds.delete(roundId);
      this.runningRoundIds.add(roundId);
      return;
    }

    this.terminalRoundIds.add(roundId);
    this.runningRoundIds.delete(roundId);
    for (const [messageId, tracker] of this.activeMessageTrackers.entries()) {
      if (tracker.roundId === roundId) {
        this.activeMessageTrackers.delete(messageId);
      }
    }
  }

  public syncRunningRounds(roundIds: string[]): void {
    const nextRunningRoundIds = new Set(
      roundIds
        .map((roundId) => roundId.trim())
        .filter(Boolean),
    );

    this.runningRoundIds = nextRunningRoundIds;
    for (const roundId of nextRunningRoundIds) {
      this.terminalRoundIds.delete(roundId);
    }
  }

  public setPendingPermissionCount(count: number): void {
    this.pendingPermissionCount = Math.max(0, count);
  }

  public setRuntimeStatus(status: AgentConversationRuntimeStatus): void {
    this.runtimeStatus = status;
  }

  public reconcileFromSnapshot(messages: Message[]): void {
    if (this.chatType === "dm") {
      this.reconcileSavedDmOutcomes(messages);
    }
    const isRoundTerminal = (roundId: string) => this.isRoundTerminal(roundId);
    const nextTrackers = preserveActiveMessageTrackers(
      this.activeMessageTrackers,
      collectTerminalMessageIds(messages),
      isRoundTerminal,
    );
    if (this.chatType === "dm") {
      appendSnapshotMessageTrackers(
        nextTrackers,
        messages,
        isRoundTerminal,
      );
    }
    this.activeMessageTrackers = nextTrackers;
  }

  private reconcileSavedDmOutcomes(messages: Message[]): void {
    let closedRunningRound = false;
    for (const message of messages) {
      const outcome = readMessageRoundOutcome(message);
      // 合成摘要只说明快照时该轮已离线，不推断用户停止，也不覆盖实时运行信号。
      if (!outcome || (outcome === "unconfirmed" && this.runningRoundIds.has(message.round_id))) {
        continue;
      }
      this.terminalRoundIds.add(message.round_id);
      if (this.runningRoundIds.delete(message.round_id)) {
        closedRunningRound = true;
      }
    }
    if (closedRunningRound && this.runningRoundIds.size === 0) {
      this.runtimeStatus = null;
    }
  }

  // useSyncExternalStore 的 getSnapshot，emit 之间保持引用稳定。
  public snapshot(): AgentConversationRuntimeSnapshot {
    return (this.snapshotCache ??= this.computeSnapshot());
  }

  private computeSnapshot(): AgentConversationRuntimeSnapshot {
    const phase = this.resolvePhase();
    const liveRoundIds = new Set<string>(this.runningRoundIds);
    for (const tracker of this.activeMessageTrackers.values()) {
      if (tracker.roundId) {
        liveRoundIds.add(tracker.roundId);
      }
    }
    return {
      phase,
      terminalRoundIds: [...this.terminalRoundIds],
      liveRoundIds: [...liveRoundIds],
      isLoading: phase !== "idle",
    };
  }

  public isRoundTerminal(roundId: string): boolean {
    return Boolean(roundId) && this.terminalRoundIds.has(roundId);
  }

  private resolvePhase(): AgentConversationRuntimePhase {
    if (this.runtimeStatus === "compacting") {
      return "compacting";
    }

    if (this.pendingPermissionCount > 0) {
      return "awaiting_permission";
    }

    for (const tracker of this.activeMessageTrackers.values()) {
      if (tracker.status === "streaming") {
        return "streaming";
      }
    }

    if (this.pendingRequestIds.size > 0) {
      return "sending";
    }

    if (this.runningRoundIds.size > 0 || this.activeMessageTrackers.size > 0) {
      return "running";
    }

    return "idle";
  }
}
