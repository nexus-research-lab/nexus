/**
 * INPUT: DM 轮次 source、可选同栈前导内容、渲染器与共享滚动 refs。
 * OUTPUT: 含本地前导内容的静态 Feed 或普通虚拟 Feed；空前导 Feed 填满 viewport，其余内容以真实高度驱动贴底增长。
 * POS: DM 主消息流的分支装配入口。
 */
import { memo } from "react";

import { ConversationStaticFeedFrame } from "./conversation-feed-frame";
import {
  resolveConversationRound,
  type ConversationFeedProps,
} from "./conversation-feed-model";
import { ConversationRound } from "./conversation-round";
import { ConversationVirtualFeed } from "./conversation-virtual-feed";
import { useConversationVirtualizationPolicy } from "./use-conversation-virtualization-policy";

const VIRTUAL_ROUND_THRESHOLD = 20;

export const ConversationFeed = memo(function ConversationFeed(
  props: ConversationFeedProps,
) {
  const virtualizationEnabled = useConversationVirtualizationPolicy({
    active: props.source.liveLayoutActive,
    count: props.source.roundIds.length,
    scopeKey: props.source.scopeKey,
    threshold: VIRTUAL_ROUND_THRESHOLD,
  });
  const shouldVirtualize = props.leadingContent == null
    && virtualizationEnabled
    && Boolean(props.refs.scrollRef);

  if (shouldVirtualize && props.refs.scrollRef) {
    return (
      <ConversationVirtualFeed
        {...props}
        refs={{ ...props.refs, scrollRef: props.refs.scrollRef }}
      />
    );
  }
  return <StaticConversationFeed {...props} />;
});

function StaticConversationFeed({
  isMobileLayout,
  leadingContent,
  refs,
  renderer,
  source,
}: ConversationFeedProps) {
  return (
    <ConversationStaticFeedFrame
      isMobileLayout={isMobileLayout}
      leadingContent={leadingContent}
      refs={refs}
      roundIds={source.roundIds}
    >
      {source.roundIds.map((_roundId, index) => {
        const state = resolveConversationRound(source, index);
        return (
          <ConversationRound
            key={state.nodeId}
            renderer={renderer}
            source={source}
            state={state}
          />
        );
      })}
    </ConversationStaticFeedFrame>
  );
}
