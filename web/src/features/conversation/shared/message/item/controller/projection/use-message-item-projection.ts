/**
 * INPUT: 一个 root round 的消息（含结构化来源 metadata）、权限、runtime 状态与是否按个人助理呈现。
 * OUTPUT: MessageItem 所需的 user/assistant 内容、排除 ephemeral 的身份、欢迎语模型隐藏、即时自然语言活动标签，
 *         本轮计划清单，以及个人助理呈现下本轮开出的后台任务引用（管道工具与系统事件不进入可见内容）。
 * POS: 会话消息实体到单轮视图模型的投影边界。
 */
import { useMemo } from "react";

import { projectRoundTodos } from "@/features/conversation/shared/todos/todo-projection-model";
import { useAssistantContentMerge } from "@/hooks/conversation/use-assistant-content-merge";
import { findRoundOutcome, type RoundOutcome } from "@/lib/conversation/round-outcome";
import type { AgentConversationRuntimePhase } from "@/types/agent/agent-conversation";
import type {
  AssistantMessage,
  GoalCompletionReceipt,
  Message,
  RecalledMemoryReference,
  ResultSummary,
} from "@/types/conversation/message/entity";
import type { ContentBlock, SystemEventContent } from "@/types/conversation/message/content";
import type { PendingPermission } from "@/types/conversation/interaction/permission";

import type { UnresolvedToolStatus } from "../../../blocks/tool/tool-block-types";
import { resolveLiveActivityState } from "../../activity/message-live-activity";
import type { MessageActivityState } from "../../activity/message-activity-state";
import {
  projectionFromOrderedEntries,
  type AssistantContentMode,
  type ToolUseSummaryProjection,
} from "../../message-item-projection";
import { buildProcessSummary } from "../../process/message-process-summary";
import { resolveMessageItemFinalProjection } from "./message-item-final-projection";
import {
  buildVisibleAssistantTurns,
  buildVisibleOrderedAssistantEntries,
  collectHiddenToolUseIds,
} from "./message-item-ordering";
import { resolveMessageItemPermissions } from "./message-item-permissions";
import { buildMessageStats } from "./message-item-stats";
import { buildSystemEventBlocks } from "./message-item-system-events";
import {
  collectThreadReferences,
  type ThreadReference,
} from "@/features/conversation/shared/resident-threads/thread-reference-model";

interface MessageItemProjectionOptions {
  activityState?: MessageActivityState | null;
  assistantContentMode: AssistantContentMode;
  hiddenToolNames: readonly string[];
  hidePipelineTools: boolean;
  /** 主智能体常驻对话不显示系统事件（自动审核、长期记忆、状态更新等）。 */
  hideSystemEvents: boolean;
  /** 主窗口本身不显示过程：思考块在可见性投影入口移除，运行中也不进入回复面。 */
  hideThinking: boolean;
  isLastRound?: boolean;
  isLoading?: boolean;
  messages: Message[];
  pendingPermissions: PendingPermission[];
  roundId: string;
  runtimePhase?: AgentConversationRuntimePhase | null;
  unresolvedToolStatus?: UnresolvedToolStatus;
}

interface OrderedContentProjectionOptions {
  hiddenToolNames: readonly string[];
  hidePipelineTools: boolean;
  hideSystemEvents: boolean;
  /** 主窗口本身不显示过程：思考块在可见性投影入口移除，运行中也不进入回复面。 */
  hideThinking: boolean;
  isLastRound?: boolean;
  isLoading?: boolean;
  messages: Message[];
}

interface AssistantIdentityProjection {
  assistantAgentId: string | null;
  automationTaskName: string | null;
  echo: boolean;
  firstAssistantMessageId: string | null;
  model: string | undefined;
  stopReason: string | null;
  streamStatus: string | null;
}

const NO_PENDING_PERMISSIONS: PendingPermission[] = [];

export function useMessageItemProjection({
  activityState,
  assistantContentMode,
  hiddenToolNames,
  hidePipelineTools,
  hideSystemEvents,
  hideThinking,
  isLastRound,
  isLoading: reportedLoading,
  messages,
  pendingPermissions: reportedPermissions,
  roundId,
  runtimePhase,
  unresolvedToolStatus,
}: MessageItemProjectionOptions) {
  const messageOutcome = useMemo(() => findRoundOutcome(messages), [messages]);
  const outcome = messageOutcome && messageOutcome !== "unconfirmed" ? messageOutcome
    : unresolvedToolStatus === "stopped" ? "stopped"
    : unresolvedToolStatus === "round_failed" ? "error"
    : messageOutcome;
  // 合成中断摘要只说明历史缺少终态，不能推翻仍在运行的实时信号。
  const isActive = isLastRound !== false
    && (reportedLoading ?? reportedPermissions.length > 0)
    && unresolvedToolStatus === undefined
    && (outcome === undefined || outcome === "unconfirmed");
  const toolStatus: UnresolvedToolStatus | undefined = outcome === "stopped" ? "stopped"
    : outcome === "error" ? "round_failed"
    : isActive ? undefined : "no_result";
  const pendingPermissions = isActive ? reportedPermissions : NO_PENDING_PERMISSIONS;
  const orderedContent = useOrderedContentProjection({
    hiddenToolNames,
    hidePipelineTools,
    hideSystemEvents,
    hideThinking,
    isLastRound,
    isLoading: isActive,
    messages,
  });
  const { contentMerge } = orderedContent;
  const identityAssistant = selectAssistantIdentity(
    contentMerge.assistantMessages,
  );
  const assistantIdentity = projectAssistantIdentity(
    contentMerge.assistantMessages,
    identityAssistant,
  );
  const streamStatus = resolveDisplayStreamStatus(
    assistantIdentity.streamStatus,
    outcome,
    isActive,
  );
  const goalCompletionReceipt = resolveGoalCompletionReceipt(
    contentMerge.assistantMessages,
  );
  const finalProjection = useMemo(
    () => resolveMessageItemFinalProjection({
      assistantContentMode,
      assistantMessages: contentMerge.assistantMessages,
      orderedProjection: orderedContent.orderedProjection,
      resultSummary: contentMerge.resultSummary,
      roundId,
      userMessageId: contentMerge.userMessages.at(0)?.message_id ?? null,
      streamingBlockIndexes: contentMerge.streamingBlockIndexes,
      visibleAssistantTurns: orderedContent.visibleAssistantTurns,
      visibleOrderedAssistantEntries:
        orderedContent.visibleOrderedAssistantEntries,
    }),
    [
      assistantContentMode,
      contentMerge.assistantMessages,
      contentMerge.resultSummary,
      contentMerge.streamingBlockIndexes,
      contentMerge.userMessages,
      orderedContent.orderedProjection,
      orderedContent.visibleAssistantTurns,
      orderedContent.visibleOrderedAssistantEntries,
      roundId,
    ],
  );
  const permissionMatch = useMemo(
    () => resolveMessageItemPermissions(
      messages,
      pendingPermissions,
      collectVisibleToolUseIds(finalProjection),
    ),
    [finalProjection, messages, pendingPermissions],
  );
  const liveActivityState = useMemo(
    () => resolveLiveActivityState({
      activityState,
      isLastRound,
      isLoading: isActive,
      mergedContent: contentMerge.mergedContent,
      pendingPermissions,
      runtimePhase,
      streamStatus,
      streamingBlockIndexes: contentMerge.streamingBlockIndexes,
    }),
    [
      activityState,
      contentMerge.mergedContent,
      contentMerge.streamingBlockIndexes,
      isActive,
      isLastRound,
      pendingPermissions,
      runtimePhase,
      streamStatus,
    ],
  );
  const liveToolUseSummary = useMemo(
    () => resolveActivityToolUseSummary(
      contentMerge.mergedContent,
      liveActivityState,
    ),
    [contentMerge.mergedContent, liveActivityState],
  );
  const liveActivityLabel = liveToolUseSummary?.text ?? null;
  const processSummary = useMemo(
    () => buildProcessSummary({
      pendingPermissionCount: pendingPermissions.length,
      processContent: finalProjection.processProjection.content,
    }),
    [pendingPermissions.length, finalProjection.processProjection.content],
  );
  const threadReferences = useMemo(
    (): ThreadReference[] => (hidePipelineTools ? collectThreadReferences(contentMerge.mergedContent) : NO_THREAD_REFERENCES),
    [contentMerge.mergedContent, hidePipelineTools],
  );
  // 计划清单在对话里原位显示，不浮在输入框上方。
  const plan = useMemo(
    () => projectRoundTodos(messages, { settleActiveSteps: !isActive }),
    [isActive, messages],
  );
  const recalledMemories = useMemo(
    () => collectRecalledMemoryReferences(contentMerge.assistantMessages),
    [contentMerge.assistantMessages],
  );
  return {
    assistantMessages: contentMerge.assistantMessages,
    mergedContent: contentMerge.mergedContent,
    resultSummary: contentMerge.resultSummary,
    streamingBlockIndexes: contentMerge.streamingBlockIndexes,
    ...assistantIdentity,
    ...finalProjection,
    ...permissionMatch,
    isActive,
    streamStatus,
    unresolvedToolStatus: toolStatus,
    userMessages: contentMerge.userMessages,
    liveActivityState,
    liveActivityLabel,
    liveToolUseSummary,
    goalCompletionReceipt,
    plan,
    processSummary,
    recalledMemories,
    threadReferences,
    stats: buildMessageStats(contentMerge.resultSummary),
    timestamp: resolveMessageTimestamp(
      identityAssistant,
      orderedContent.firstSystemEventTimestamp,
      contentMerge.resultSummary,
    ),
  };
}

function resolveDisplayStreamStatus(
  streamStatus: string | null,
  outcome: RoundOutcome | undefined,
  isActive: boolean,
): string | null {
  if (outcome === "stopped") return "cancelled";
  if (outcome === "error") return "error";
  if (outcome === "complete") return "done";
  if (isActive) return streamStatus;
  return outcome === "unconfirmed" || streamStatus === "streaming" || streamStatus === "pending"
    ? null
    : streamStatus;
}

const NO_THREAD_REFERENCES: ThreadReference[] = [];
const NO_SYSTEM_EVENTS: SystemEventContent[] = [];

const PROGRESS_LABEL_ACTIVITY_STATES = new Set<MessageActivityState>([
  "browsing",
  "executing",
  "replying",
  "thinking",
]);

export function resolveActivityToolUseSummary(
  content: readonly ContentBlock[],
  activityState: MessageActivityState | null,
): ToolUseSummaryProjection | null {
  if (!activityState || !PROGRESS_LABEL_ACTIVITY_STATES.has(activityState)) {
    return null;
  }
  for (let index = content.length - 1; index >= 0; index -= 1) {
    const block = content[index];
    if (block.type === "progress_update") {
      const text = block.text.trim();
      if (!text) {
        return null;
      }
      return {
        precedingToolUseIds: [...new Set(
          (block.preceding_tool_use_ids ?? [])
            .map((toolUseId) => toolUseId.trim())
            .filter(Boolean),
        )],
        text,
      };
    }
  }
  return null;
}

function resolveGoalCompletionReceipt(
  messages: readonly AssistantMessage[],
): GoalCompletionReceipt | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const receipt = messages[index]?.goal_completion_receipt;
    if (receipt?.goal_id?.trim() && receipt.round_id?.trim()) {
      return receipt;
    }
  }
  return null;
}

export function collectRecalledMemoryReferences(
  messages: readonly AssistantMessage[],
): RecalledMemoryReference[] {
  const seen = new Set<string>();
  const references: RecalledMemoryReference[] = [];
  for (const message of messages) {
    for (const reference of message.recalled_memories ?? []) {
      const name = reference.name?.trim() ?? "";
      const description = reference.description?.trim() ?? "";
      if (!description) {
        continue;
      }
      const key = `${name}\u0000${description}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      references.push({ description, name });
    }
  }
  return references;
}

function collectVisibleToolUseIds(projection: {
  directOrderedProjection: { content: readonly ContentBlock[] };
  finalAssistantContent: string | readonly ContentBlock[] | null;
  processProjection: { content: readonly ContentBlock[] };
}): Set<string> {
  const ids = new Set<string>();
  const collect = (content: readonly ContentBlock[]): void => {
    for (const block of content) {
      if (block.type === "tool_use") {
        ids.add(block.id);
      }
    }
  };
  collect(projection.directOrderedProjection.content);
  collect(projection.processProjection.content);
  if (
    projection.finalAssistantContent
    && typeof projection.finalAssistantContent !== "string"
  ) {
    collect(projection.finalAssistantContent);
  }
  return ids;
}

function useOrderedContentProjection({
  hiddenToolNames,
  hidePipelineTools,
  hideSystemEvents: hideSystemEventsOption,
  hideThinking,
  isLastRound,
  isLoading,
  messages,
}: OrderedContentProjectionOptions) {
  const contentMerge = useAssistantContentMerge({
    isLastRound,
    isLoading,
    messages,
  });
  // 主智能体常驻对话（个人助理呈现、不显示过程的前厅与项目线程）不显示系统事件（自动审核说明、长期记忆、状态更新、重试等），
  // 进展由活动行与清单表达。
  const hideSystemEvents = hideSystemEventsOption || hidePipelineTools || hideThinking;
  const systemEventBlocks = useMemo(
    () => hideSystemEvents ? NO_SYSTEM_EVENTS : buildSystemEventBlocks(
      messages,
      shouldIncludeTransientSystemEvents(isLastRound, isLoading),
    ),
    [hideSystemEvents, isLastRound, isLoading, messages],
  );
  const sourceMessageOrderById = useMemo(
    () => new Map(messages.map((message, index) => [message.message_id, index])),
    [messages],
  );
  const hiddenToolNameSet = useMemo(
    () => new Set(hiddenToolNames),
    [hiddenToolNames],
  );
  const hiddenToolUseIds = useMemo(
    () => collectHiddenToolUseIds(
      contentMerge.mergedContent,
      hiddenToolNameSet,
      hidePipelineTools,
    ),
    [contentMerge.mergedContent, hiddenToolNameSet, hidePipelineTools],
  );
  const visibleOrderedAssistantEntries = useMemo(
    () => buildVisibleOrderedAssistantEntries({
      hiddenToolNames: hiddenToolNameSet,
      hiddenToolUseIds,
      hideThinking,
      hideToolErrors: hidePipelineTools,
      isLoading,
      mergedContent: contentMerge.mergedContent,
      mergedContentSourceMessageIds: contentMerge.mergedContentSourceMessageIds,
      sourceMessageOrderById,
      systemEventBlocks,
    }),
    [
      contentMerge.mergedContent,
      contentMerge.mergedContentSourceMessageIds,
      hiddenToolNameSet,
      hiddenToolUseIds,
      hidePipelineTools,
      hideThinking,
      isLoading,
      sourceMessageOrderById,
      systemEventBlocks,
    ],
  );
  const orderedProjection = useMemo(
    () => projectionFromOrderedEntries(
      visibleOrderedAssistantEntries,
      contentMerge.streamingBlockIndexes,
    ),
    [contentMerge.streamingBlockIndexes, visibleOrderedAssistantEntries],
  );
  const visibleAssistantTurns = useMemo(
    () => buildVisibleAssistantTurns({
      assistantMessages: contentMerge.assistantMessages,
      streamingBlockIndexes: contentMerge.streamingBlockIndexes,
      visibleOrderedAssistantEntries,
    }),
    [
      contentMerge.assistantMessages,
      contentMerge.streamingBlockIndexes,
      visibleOrderedAssistantEntries,
    ],
  );

  return {
    contentMerge,
    firstSystemEventTimestamp: systemEventBlocks.at(0)?.timestamp,
    orderedProjection,
    visibleAssistantTurns,
    visibleOrderedAssistantEntries,
  };
}

function shouldIncludeTransientSystemEvents(
  isLastRound: boolean | undefined,
  isLoading: boolean | undefined,
): boolean {
  return [isLastRound, isLoading].every(Boolean);
}

function projectAssistantIdentity(
  messages: AssistantMessage[],
  identityAssistant: AssistantMessage | undefined,
): AssistantIdentityProjection {
  if (!identityAssistant) {
    return {
      assistantAgentId: null,
      automationTaskName: null,
      echo: false,
      firstAssistantMessageId: null,
      model: undefined,
      stopReason: null,
      streamStatus: null,
    };
  }
  return {
    assistantAgentId: identityAssistant.agent_id ?? null,
    automationTaskName: resolveAutomationTaskName(identityAssistant),
    echo: identityAssistant.metadata?.source === "echo",
    firstAssistantMessageId: messages[0]?.message_id ?? null,
    model: resolveAssistantModel(messages, identityAssistant),
    stopReason: identityAssistant.stop_reason ?? null,
    streamStatus: identityAssistant.stream_status ?? null,
  };
}

function resolveAutomationTaskName(message: AssistantMessage): string | null {
  if (message.metadata?.source !== "automation_delivery") {
    return null;
  }
  const taskName = message.metadata.task_name;
  return typeof taskName === "string" && taskName.trim() ? taskName.trim() : "";
}

function selectAssistantIdentity(
  messages: AssistantMessage[],
): AssistantMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (
      message.delivery_mode !== "ephemeral"
      && (message.result_summary || message.stop_reason || message.is_complete)
    ) {
      return message;
    }
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].delivery_mode !== "ephemeral") {
      return messages[index];
    }
  }
  return messages.at(-1);
}

export function resolveAssistantModel(
  messages: AssistantMessage[],
  identity: AssistantMessage,
): string | undefined {
  if (identity.model?.trim()) {
    return identity.model;
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const model = messages[index].model?.trim();
    if (model) {
      return model;
    }
  }
  return undefined;
}

function resolveMessageTimestamp(
  identityAssistant: AssistantMessage | undefined,
  firstSystemEventTimestamp: number | undefined,
  resultSummary: ResultSummary | undefined,
): number | undefined {
  return resultSummary?.timestamp
    ?? identityAssistant?.timestamp
    ?? firstSystemEventTimestamp;
}
