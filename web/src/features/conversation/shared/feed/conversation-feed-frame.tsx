/**
 * INPUT: Feed refs、轮次业务身份/虚拟节点身份、可选导航别名、估高表与按下标渲染的轮次节点。
 * OUTPUT: DM 与 Room 共用的静态 Feed 根节点，以及含首轮跳转、阅读锚点交接、拓扑锚定、重测与尾部锚点的虚拟 Feed 画布。
 * POS: shared Feed 的布局与滚动外壳；不解析轮次、不估算消息高度，领域差异只通过身份、估高和 renderRound 传入。
 */
import { useCallback, useRef, type ReactNode, type Ref } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import { useChatTypography } from "@/shared/theme/chat-typography";

import { CONVERSATION_CONTENT_LANE_CLASS_NAME } from "../conversation-panel-styles";
import { getConversationRoundNavigationTarget } from "../timeline/scroll/round-scroll";
import { scrollConversationElementTo } from "../timeline/scroll/scroll-controller";
import type { ConversationFeedRefs } from "./conversation-feed-model";
import { ConversationFeedTail } from "./conversation-feed-tail";
import { ConversationVirtualCanvas } from "./conversation-virtual-canvas";
import { useConversationRoundNavigation } from "./use-conversation-round-navigation";
import type { ConversationVirtualMetrics } from "./use-conversation-virtual-metrics";
import {
  scrollConversationVirtualElement,
  shouldAdjustConversationVirtualScrollPosition,
  useConversationVirtualHandoff,
  useConversationVirtualItemKey,
  useConversationVirtualRemeasure,
  useConversationVirtualTopologyAnchor,
} from "./use-conversation-virtual-scroll-policy";

const DEFAULT_ROUND_HEIGHT = 200;

export type ConversationVirtualFeedRefs = ConversationFeedRefs & {
  scrollRef: NonNullable<ConversationFeedRefs["scrollRef"]>;
};

interface ConversationStaticFeedFrameProps {
  children: ReactNode;
  isMobileLayout: boolean;
  leadingContent?: ReactNode;
  refs: ConversationFeedRefs;
  roundIdAliases?: ReadonlyMap<string, string>;
  roundIds: string[];
}

export function ConversationStaticFeedFrame({
  children,
  isMobileLayout,
  leadingContent,
  refs,
  roundIdAliases,
  roundIds,
}: ConversationStaticFeedFrameProps) {
  const unavailableScrollRef = useRef<HTMLDivElement>(null);
  useConversationRoundNavigation({
    roundIds,
    roundIdAliases,
    roundScrollRef: refs.roundScrollRef,
    scrollRef: refs.scrollRef ?? unavailableScrollRef,
  });
  const fillsViewport = leadingContent != null && roundIds.length === 0;

  return (
    <div
      ref={refs.feedRef}
      className={
        isMobileLayout
          ? `nexus-chat-feed flex flex-col${fillsViewport ? " min-h-full" : ""}`
          : `nexus-chat-feed ${CONVERSATION_CONTENT_LANE_CLASS_NAME} flex flex-col${fillsViewport ? " min-h-full" : ""}`
      }
    >
      {leadingContent}
      {children}
      <ConversationFeedTail bottomAnchorRef={refs.bottomAnchorRef} />
    </div>
  );
}

interface ConversationVirtualFeedFrameProps {
  heightMap: ReadonlyMap<string, number>;
  isMobileLayout: boolean;
  /** Virtualizer 与阅读锚点使用的稳定节点身份，下标与 roundIds 一一对应。 */
  itemKeys: string[];
  metrics: ConversationVirtualMetrics;
  refs: ConversationVirtualFeedRefs;
  renderRound: (index: number, measureRef: Ref<HTMLDivElement>) => ReactNode;
  roundIdAliases?: ReadonlyMap<string, string>;
  /** 业务导航与估高使用的轮次身份。 */
  roundIds: string[];
}

export function ConversationVirtualFeedFrame({
  heightMap,
  isMobileLayout,
  itemKeys,
  metrics,
  refs,
  renderRound,
  roundIdAliases,
  roundIds,
}: ConversationVirtualFeedFrameProps) {
  const typography = useChatTypography((state) => state.typography);
  const getItemKey = useConversationVirtualItemKey(itemKeys);
  const estimateSize = (index: number) => heightMap.get(roundIds[index]) ?? DEFAULT_ROUND_HEIGHT;
  const isNavigationActive = () => Boolean(
    refs.scrollRef.current
    && getConversationRoundNavigationTarget(refs.scrollRef.current),
  );
  const shouldHoldReading = () => !(
    (refs.isFollowingLatest?.() ?? false)
    || (refs.isBottomScrollActive?.() ?? false)
    || isNavigationActive()
  );
  const handoff = useConversationVirtualHandoff(
    refs.scrollRef,
    { estimateSize, getItemKey, roundIds },
    shouldHoldReading,
  );
  const virtualizer = useVirtualizer({
    count: roundIds.length,
    estimateSize,
    getItemKey,
    getScrollElement: () => refs.scrollRef.current,
    scrollToFn: scrollConversationVirtualElement,
    initialOffset: handoff.initialOffset,
    measureElement: (element) => element.getBoundingClientRect().height,
    overscan: 5,
    scrollPaddingStart: metrics.scrollPaddingStart,
  });
  const getTopologyAnchorIndex = useConversationVirtualTopologyAnchor(
    virtualizer,
    itemKeys,
    shouldHoldReading,
    handoff.readingAnchor,
  );
  useConversationVirtualRemeasure(virtualizer, typography);
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (
    item,
    delta,
    instance,
  ) => shouldAdjustConversationVirtualScrollPosition(
    item,
    delta,
    instance,
    {
      bottomScrollActive: refs.isBottomScrollActive?.() ?? false,
      followingLatest: refs.isFollowingLatest?.() ?? false,
      navigationActive: isNavigationActive(),
      topologyAnchorIndex: getTopologyAnchorIndex(),
      userScrollActive: refs.isUserScrollActive?.() ?? false,
    },
  );
  const scrollToIndex = useCallback((
    index: number,
    options?: { behavior?: ScrollBehavior },
  ) => {
    if (index === 0) {
      const scrollElement = refs.scrollRef.current;
      if (scrollElement) {
        scrollConversationElementTo(scrollElement, "navigation", {
          behavior: options?.behavior ?? "smooth",
          top: 0,
        });
      }
      return;
    }
    virtualizer.scrollToIndex(index, {
      align: "start",
      behavior: options?.behavior ?? "smooth",
    });
  }, [refs.scrollRef, virtualizer]);
  useConversationRoundNavigation({
    fallbackScrollToIndex: scrollToIndex,
    roundIds,
    roundIdAliases,
    roundScrollRef: refs.roundScrollRef,
    scrollRef: refs.scrollRef,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  return (
    <div
      ref={refs.feedRef}
      data-conversation-virtual-feed="true"
      className={
        isMobileLayout
          ? "nexus-chat-feed relative"
          : `nexus-chat-feed relative ${CONVERSATION_CONTENT_LANE_CLASS_NAME}`
      }
      style={{ height: totalSize }}
    >
      <ConversationVirtualCanvas
        offset={virtualItems[0]?.start ?? 0}
        totalSize={totalSize}
      >
        {virtualItems.map((item) => renderRound(item.index, virtualizer.measureElement))}
      </ConversationVirtualCanvas>
      <ConversationFeedTail
        bottomAnchorRef={refs.bottomAnchorRef}
        className="absolute bottom-0 h-px w-full"
      />
    </div>
  );
}
