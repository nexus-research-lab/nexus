/**
 * INPUT: MessageItem 投影参数、对话呈现（个人助理呈现隐藏宿主管道工具）与用户交互回调。
 * OUTPUT: 用户消息列表、assistant 展示状态（含本轮计划清单）及复制/展开动作。
 * POS: 单轮消息视图的 controller 装配层。
 */
import { useCallback, useEffect, useRef } from "react";

import { useConversationPresentation } from "@/features/conversation/shared/conversation-presentation";
import { useScrollAnchoredState } from "@/features/conversation/shared/timeline/scroll/use-scroll-anchored-state";
import { useCopyToClipboard } from "@/shared/lib/react/use-copy-to-clipboard";

import type { PendingPermission } from "@/types/conversation/interaction/permission";

import type { MessageItemProps } from "../message-item-types";
import { resolveAssistantDisplayState } from "./display/message-item-display-model";
import { useMessageItemProjection } from "./projection/use-message-item-projection";

type MessageItemControllerOptions = Pick<
  MessageItemProps,
  | "assistantContentMode"
  | "activityState"
  | "defaultProcessExpanded"
  | "hiddenToolNames"
  | "isLastRound"
  | "isLoading"
  | "messages"
  | "onStopMessage"
  | "pendingPermissions"
  | "roundId"
  | "runtimePhase"
  | "unresolvedToolStatus"
>;

// 默认值必须保持引用稳定，否则每次渲染都会让下游 useMemo 失效。
const NO_HIDDEN_TOOL_NAMES: string[] = [];
const NO_PENDING_PERMISSIONS: PendingPermission[] = [];

export function useMessageItemController({
  assistantContentMode = "dm_archived",
  activityState,
  defaultProcessExpanded = false,
  hiddenToolNames = NO_HIDDEN_TOOL_NAMES,
  isLastRound,
  isLoading,
  messages,
  onStopMessage,
  pendingPermissions = NO_PENDING_PERMISSIONS,
  roundId,
  runtimePhase,
  unresolvedToolStatus,
}: MessageItemControllerOptions) {
  const { hideProcess = false, hideSystemEvents = false, personal } = useConversationPresentation();
  const { copied: copiedAssistant, copy: copyAssistant } = useCopyToClipboard();
  const {
    isOpen: isProcessExpanded,
    toggle: toggleProcessExpanded,
    setOpen: setIsProcessExpanded,
    anchorRef: processAnchorRef,
  } = useScrollAnchoredState(defaultProcessExpanded);
  const projection = useMessageItemProjection({
    assistantContentMode,
    activityState,
    hiddenToolNames,
    hidePipelineTools: personal,
    hideSystemEvents,
    hideThinking: hideProcess,
    isLastRound,
    isLoading,
    messages,
    pendingPermissions,
    roundId,
    runtimePhase,
    unresolvedToolStatus,
  });
  const display = resolveAssistantDisplayState({
    assistantContentMode,
    hasStopHandler: Boolean(onStopMessage),
    hideProcess,
    isLastRound: Boolean(isLastRound),
    isLoading: projection.isActive,
    pendingPermissionCount: projection.pendingInteractionPermissions.length,
    projection,
  });

  const hasPendingPermissions = projection.pendingInteractionPermissions.length > 0;
  const wasLiveModeRef = useRef(assistantContentMode === "dm_live");
  useEffect(() => {
    if (hasPendingPermissions) setIsProcessExpanded(true);
  }, [hasPendingPermissions, setIsProcessExpanded]);
  useEffect(() => {
    const isLiveMode = assistantContentMode === "dm_live";
    if (wasLiveModeRef.current && !isLiveMode) setIsProcessExpanded(false);
    wasLiveModeRef.current = isLiveMode;
  }, [assistantContentMode, setIsProcessExpanded]);

  const handleCopyAssistant = useCallback(async () => {
    if (projection.finalAssistantText) {
      await copyAssistant(projection.finalAssistantText);
    }
  }, [copyAssistant, projection.finalAssistantText]);
  const handleStopMessage = useCallback(() => {
    if (onStopMessage && projection.firstAssistantMessageId) {
      onStopMessage(projection.firstAssistantMessageId);
    }
  }, [onStopMessage, projection.firstAssistantMessageId]);
  return {
    userMessages: projection.userMessages,
    unresolvedToolStatus: projection.unresolvedToolStatus,
    assistant: {
      hidden: display.hidden,
      model: display.resultModel,
      header: {
        agentId: projection.assistantAgentId,
        automationTaskName: projection.automationTaskName,
        echo: projection.echo,
        canStop: display.canStop,
        handoffReply: projection.finalAssistantHandoffReply,
        stop: handleStopMessage,
        timestamp: projection.timestamp,
      },
      permissions: {
        all: projection.pendingInteractionPermissions,
        matchedByToolUseId: projection.matchedPendingPermissionsByToolUseId,
        unmatched: projection.unmatchedPendingPermissions,
      },
      direct: {
        projection: projection.directOrderedProjection,
        visible: display.directVisible,
      },
      process: {
        anchorRef: processAnchorRef,
        expanded: isProcessExpanded,
        projection: projection.processProjection,
        summary: projection.processSummary,
        toggle: toggleProcessExpanded,
        visible: display.processVisible,
      },
      final: {
        content: projection.finalAssistantContent,
        mentions: projection.finalAssistantMentions,
        isStreaming: display.finalStreaming,
        streamingIndexes: projection.finalAssistantStreamingIndexes,
        visible: display.finalVisible,
      },
      activity: {
        emptyStreamStatus: display.emptyStreamStatus,
        label: projection.liveActivityLabel,
        showCursor: display.showCursor,
        standalone: display.standaloneActivity,
        state: projection.liveActivityState,
        toolUseSummary: projection.liveToolUseSummary,
      },
      footer: {
        copied: copiedAssistant,
        goalCompletionReceipt: projection.goalCompletionReceipt,
        memories: projection.recalledMemories,
        onCopy: display.canCopy ? handleCopyAssistant : undefined,
        stats: projection.stats,
        visible: display.footerVisible,
      },
      plan: projection.plan,
      showMaxTokensWarning: projection.stopReason === "max_tokens",
      threadReferences: projection.threadReferences,
    },
  };
}
