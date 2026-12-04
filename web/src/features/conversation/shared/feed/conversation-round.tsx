/**
 * INPUT: DM 单轮状态、消息 source 与渲染动作。
 * OUTPUT: 通用 MessageItem（与上一轮隔得够久时前面带一条时间分段线），或保持索引估高的未加载轮次测量边界。
 * POS: DM 静态与虚拟 Feed 共用的轮次展示节点。
 */
import { useCallback, type Ref } from "react";

import type { PendingPermission } from "@/types/conversation/interaction/permission";

import { MessageItem } from "@/features/conversation/shared/message/item/message-item";

import {
  resolveRoundWorkspaceAgentId,
  type ConversationRoundRenderer,
  type ConversationRoundState,
  type ConversationRoundSource,
} from "./conversation-feed-model";
import { ConversationTimeDivider } from "./conversation-time-divider";

interface ConversationRoundProps {
  measureRef?: Ref<HTMLDivElement>;
  renderer: ConversationRoundRenderer;
  source: ConversationRoundSource;
  state: ConversationRoundState;
}

// 历史轮次必须拿到稳定的空数组和回调，memo(MessageItem) 才能在流式输出时跳过它们。
const NO_PENDING_PERMISSIONS: PendingPermission[] = [];

export function ConversationRound({
  measureRef,
  renderer,
  source,
  state,
}: ConversationRoundProps) {
  const workspaceAgentId = resolveRoundWorkspaceAgentId(
    state.messages,
    renderer.workspaceAgentId,
  );
  const onForkRound = renderer.onForkRound;
  const canFork = !state.isLive && Boolean(onForkRound);
  const roundId = state.roundId;
  const handleForkConversation = useCallback(
    () => onForkRound?.(roundId) ?? Promise.resolve(),
    [onForkRound, roundId],
  );
  const showHistoryDivider = state.index > 0 && state.messages.some(
    (message) => message.role === "assistant"
      && message.metadata?.source === "echo",
  );

  return (
    <div
      ref={measureRef}
      className="nexus-chat-round"
      data-index={measureRef ? state.index : undefined}
      data-conversation-round-id={state.roundId}
      data-conversation-round-index={state.index}
    >
      {showHistoryDivider ? (
        <div
          aria-label={renderer.historyDividerLabel}
          className="flex items-center gap-3 px-2 pb-2 pt-1 text-xs font-medium text-(--text-soft)"
          role="separator"
        >
          <span className="h-px flex-1 bg-(--content-divider-color)" />
          {renderer.historyDividerLabel ? (
            <span className="shrink-0">{renderer.historyDividerLabel}</span>
          ) : null}
          <span className="h-px flex-1 bg-(--content-divider-color)" />
        </div>
      ) : null}
      {state.isLoaded && state.timeDividerAt !== null ? (
        <ConversationTimeDivider timestamp={state.timeDividerAt} />
      ) : null}
      {state.isLoaded ? (
        <MessageItem
          animateEntry={false}
          assistantContentMode={state.isLive ? "dm_live" : "dm_archived"}
          compact={renderer.compact ?? false}
          currentAgentAvatar={renderer.currentAgentAvatar}
          currentAgentName={renderer.currentAgentName}
          isLastRound={state.isLast}
          isLoading={state.isLive}
          messages={state.messages}
          onEditUserMessage={
            state.isLast && !state.isLive
              ? renderer.onEditLastUserMessage
              : undefined
          }
          onOpenAgentContact={renderer.onOpenAgentContact}
          onForkConversation={canFork ? handleForkConversation : undefined}
          onOpenSubagentTask={renderer.onOpenSubagentTask}
          onOpenWorkspaceFile={renderer.onOpenWorkspaceFile}
          pendingPermissions={state.isLive ? source.pendingPermissions : NO_PENDING_PERMISSIONS}
          roundId={state.roundId}
          // DM 页头已经是对方身份，每轮不再重复头像与名称。
          showAssistantIdentity={false}
          runtimePhase={state.isLive ? source.runtimePhase : null}
          workspaceAgentId={workspaceAgentId}
        />
      ) : null}
    </div>
  );
}
