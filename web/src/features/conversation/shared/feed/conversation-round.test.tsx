// INPUT: 流式输出期间父级为历史轮次重建的 renderer 与 source 对象。
// OUTPUT: 验证历史轮次的 MessageItem 不随父级重建 renderer/source 而重渲染。
// POS: 锁定 ConversationRound 传给 memo(MessageItem) 的引用稳定性。

import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import type { Message } from "@/types/conversation/message/entity";

import type {
  ConversationRoundRenderer,
  ConversationRoundSource,
  ConversationRoundState,
} from "./conversation-feed-model";
import { ConversationRound } from "./conversation-round";

const renderMessageItem = vi.hoisted(() => vi.fn());
vi.mock("@/features/conversation/shared/message/item/message-item", async () => {
  const { memo: reactMemo } = await import("react");
  return {
    MessageItem: reactMemo((props: { roundId: string }) => {
      renderMessageItem(props.roundId);
      return null;
    }),
  };
});

const messages = [{ message_id: "m1", role: "user", round_id: "r1" }] as unknown as Message[];
const onForkRound = vi.fn(() => Promise.resolve());
const onPermissionResponse = vi.fn(() => true);

function renderer(): ConversationRoundRenderer {
  return { currentAgentName: "Agent", onForkRound, onPermissionResponse };
}

function source(): ConversationRoundSource {
  return {
    liveLayoutActive: true,
    liveRoundIds: ["r2"],
    messageGroups: new Map(),
    pendingPermissions: [],
    roundIds: ["r1", "r2"],
    scopeKey: "s",
  };
}

const archivedState: ConversationRoundState = {
  index: 0,
  isLast: false,
  isLive: false,
  isLoaded: true,
  messages,
  nodeId: "r1",
  roundId: "r1",
};


it("keeps archived rounds memoized when the parent rebuilds renderer objects", () => {
  const { rerender } = render(
    <ConversationRound renderer={renderer()} source={source()} state={archivedState} />,
  );
  rerender(<ConversationRound renderer={renderer()} source={source()} state={archivedState} />);
  rerender(<ConversationRound renderer={renderer()} source={source()} state={archivedState} />);
  expect(renderMessageItem).toHaveBeenCalledTimes(1);
});
