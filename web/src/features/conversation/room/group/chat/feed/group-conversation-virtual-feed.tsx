/**
 * INPUT: Room 轮次投影、渲染器与共享滚动/feed refs。
 * OUTPUT: 使用稳定节点身份、真实内容高度与 pending slot 估高的群聊虚拟消息流。
 * POS: Room 会话超过虚拟化阈值后的 Feed 渲染入口；滚动、锚定与画布策略复用 shared `ConversationVirtualFeedFrame`。
 */
import { useCallback, useMemo, type Ref } from "react";

import {
  ConversationVirtualFeedFrame,
  type ConversationVirtualFeedRefs,
} from "@/features/conversation/shared/feed/conversation-feed-frame";
import { useConversationVirtualMetrics } from "@/features/conversation/shared/feed/use-conversation-virtual-metrics";
import { useRoundHeights } from "@/hooks/conversation/use-message-height";

import {
  buildGroupConversationRoundAliases,
  isGroupConversationRoundActivelyGrowing,
  resolveGroupConversationRound,
  type GroupConversationFeedProps,
} from "./group-conversation-feed-model";
import { projectGroupRoundHeights } from "./group-conversation-height-model";
import { GroupConversationRound } from "./group-conversation-round";

type GroupConversationVirtualFeedProps = GroupConversationFeedProps & {
  refs: ConversationVirtualFeedRefs;
};

export function GroupConversationVirtualFeed({
  isMobileLayout,
  refs,
  renderer,
  source,
}: GroupConversationVirtualFeedProps) {
  const metrics = useConversationVirtualMetrics(refs.scrollRef, refs.feedRef);
  const roundIdAliases = useMemo(
    () => buildGroupConversationRoundAliases(source),
    [source],
  );
  const activeRoundIds = useMemo(() => new Set(
    source.roundIds.filter((_roundId, index) => isGroupConversationRoundActivelyGrowing(
      source,
      resolveGroupConversationRound(source, index),
    )),
  ), [source]);
  const baseHeights = useRoundHeights(
    source.roundIds,
    source.messageGroups,
    metrics.containerWidth,
    activeRoundIds,
  );
  const heightMap = useMemo(
    () => projectGroupRoundHeights({
      baseHeights,
      messageGroups: source.messageGroups,
      pendingSlotGroups: source.pendingSlotGroups,
      roundIds: source.roundIds,
    }),
    [baseHeights, source.messageGroups, source.pendingSlotGroups, source.roundIds],
  );
  const renderRound = useCallback((index: number, measureRef: Ref<HTMLDivElement>) => {
    const state = resolveGroupConversationRound(source, index);
    return (
      <GroupConversationRound
        key={state.roundId}
        measureRef={measureRef}
        renderer={renderer}
        state={state}
      />
    );
  }, [renderer, source]);

  return (
    <ConversationVirtualFeedFrame
      heightMap={heightMap}
      isMobileLayout={isMobileLayout}
      itemKeys={source.roundIds}
      metrics={metrics}
      refs={refs}
      renderRound={renderRound}
      roundIdAliases={roundIdAliases}
      roundIds={source.roundIds}
    />
  );
}
