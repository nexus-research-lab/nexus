/**
 * INPUT: DM 轮次数据、渲染器与共享滚动/feed refs。
 * OUTPUT: 使用稳定节点身份（跨 optimistic ACK）、真实轨道估高与共享虚拟外壳的 DM 虚拟消息流。
 * POS: 普通会话超过虚拟化阈值后的 Feed 渲染入口；滚动、锚定与画布策略归 `conversation-feed-frame.tsx`。
 */
import { useCallback, useMemo, type Ref } from "react";

import { useRoundHeights } from "@/hooks/conversation/use-message-height";

import {
  ConversationVirtualFeedFrame,
  type ConversationVirtualFeedRefs,
} from "./conversation-feed-frame";
import {
  isConversationRoundActivelyGrowing,
  resolveConversationRound,
  type ConversationFeedProps,
} from "./conversation-feed-model";
import { ConversationRound } from "./conversation-round";
import { useConversationVirtualMetrics } from "./use-conversation-virtual-metrics";

type ConversationVirtualFeedProps = ConversationFeedProps & {
  refs: ConversationVirtualFeedRefs;
};

export function ConversationVirtualFeed({
  isMobileLayout,
  refs,
  renderer,
  source,
}: ConversationVirtualFeedProps) {
  const metrics = useConversationVirtualMetrics(refs.scrollRef, refs.feedRef);
  const roundNodeIds = useMemo(
    () => source.roundIds.map(
      (_roundId, index) => resolveConversationRound(source, index).nodeId,
    ),
    [source],
  );
  const activeRoundIds = useMemo(() => new Set(
    source.roundIds.filter((_roundId, index) => isConversationRoundActivelyGrowing(
      source,
      resolveConversationRound(source, index),
    )),
  ), [source]);
  const heightMap = useRoundHeights(
    source.roundIds,
    source.messageGroups,
    metrics.containerWidth,
    activeRoundIds,
  );
  const renderRound = useCallback((index: number, measureRef: Ref<HTMLDivElement>) => {
    const state = resolveConversationRound(source, index);
    return (
      <ConversationRound
        key={state.nodeId}
        measureRef={measureRef}
        renderer={renderer}
        source={source}
        state={state}
      />
    );
  }, [renderer, source]);

  return (
    <ConversationVirtualFeedFrame
      heightMap={heightMap}
      isMobileLayout={isMobileLayout}
      itemKeys={roundNodeIds}
      metrics={metrics}
      refs={refs}
      renderRound={renderRound}
      roundIds={source.roundIds}
    />
  );
}
