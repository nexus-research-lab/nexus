// INPUT: 含单个超预算 round 的会话、真实窗口/历史 Hook 与按高度布局的滚动容器。
// OUTPUT: 验证静止时自动加载会停下，且滚动能逐轮读到包括超大 round 在内的全部历史。
// POS: 历史窗口淘汰、分页与自动加载三者协作的回归边界。
import { act, render } from "@testing-library/react";
import { useLayoutEffect, useMemo, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAgentMessageCollection } from "@/hooks/agent/message/use-agent-message-collection";
import { loadedMessageRoundIds } from "@/hooks/agent/message/message-window-model";
import { hasOlderHistory } from "@/hooks/agent/session/conversation-history-model";
import { useAgentConversationHistory } from "@/hooks/agent/session/use-agent-conversation-history";
import type { AgentConversationIdentity } from "@/types/agent/agent-conversation";
import type {
  ConversationMessagePage,
  ConversationMessagesQuery,
} from "@/types/conversation/conversation";
import type { Message } from "@/types/conversation/message/entity";

import { useContinuousWindowLoader } from "./use-continuous-window-loader";

const api = vi.hoisted(() => ({ getMessages: vi.fn() }));
vi.mock("@/lib/api/conversation/conversation-resources-api", () => ({
  getRoomConversationMessages: api.getMessages,
}));

const VIEWPORT_PX = 600;
const SESSION_KEY = "room:group:conversation";
const IDENTITY: AgentConversationIdentity = {
  chat_type: "group",
  conversation_id: "conversation",
  room_id: "room",
  session_key: SESSION_KEY,
};
// 体积取自一次真实故障：round-10 单独就超过 24 MiB 窗口预算。
const ROUND_CHARS = [
  300, 300, 300, 300, 1_800_000, 1_800_000, 1_860_000, 20_000, 20_000, 300,
  18_800_000, 10_000, 10_000,
];
const HISTORY: Message[] = ROUND_CHARS.map((chars, index) => ({
  agent_id: "amy",
  content: [{ text: "x".repeat(chars), type: "text" }],
  is_complete: true,
  message_id: `message-${index}`,
  role: "assistant",
  round_id: `round-${index}`,
  session_key: SESSION_KEY,
  stop_reason: "end_turn",
  timestamp: index + 1,
}) as unknown as Message);

function historyPage(start: number, end: number): ConversationMessagePage {
  const from = Math.max(0, start);
  return {
    has_more: from > 0,
    items: HISTORY.slice(from, end),
    next_before_round_id: from > 0 ? HISTORY[from].round_id : null,
    next_before_round_timestamp: from > 0 ? HISTORY[from].timestamp : null,
  };
}

function serveHistory(query: ConversationMessagesQuery): ConversationMessagePage {
  const indexOf = (roundId: string) => (
    HISTORY.findIndex((message) => message.round_id === roundId)
  );
  if (query.around_round_id) {
    const target = indexOf(query.around_round_id);
    const radius = query.around_limit ?? 3;
    return historyPage(target - radius, target + radius + 1);
  }
  const end = query.before_round_id ? indexOf(query.before_round_id) : HISTORY.length;
  return historyPage(end - (query.limit ?? 3), end);
}

interface Reader {
  container: HTMLDivElement;
  scrollBy: (delta: number) => void;
  visible: () => string[];
  window: () => string[];
}

const ignoreWindowChange = () => undefined;

/** 渲染真实的窗口 Hook；布局由固定高度推出，前插后保持首个可见 round 的位置。 */
function openConversation(roundHeight: number): Reader {
  let windowRounds: string[] = [];
  const position = { following: true, offset: 0, roundId: "", scrollTop: 0 };
  const contentHeight = () => windowRounds.length * roundHeight;
  const moveTo = (scrollTop: number) => {
    const bottom = Math.max(0, contentHeight() - VIEWPORT_PX);
    position.scrollTop = Math.min(Math.max(0, scrollTop), bottom);
    const first = Math.floor(position.scrollTop / roundHeight);
    position.roundId = windowRounds[first] ?? "";
    position.offset = position.scrollTop - first * roundHeight;
  };

  function Conversation() {
    const activeSessionKeyRef = useRef<string | null>(SESSION_KEY);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const feedRef = useRef<HTMLDivElement | null>(null);
    const collection = useAgentMessageCollection();
    const history = useAgentConversationHistory({
      activeSessionKeyRef,
      identity: IDENTITY,
      updateMessageWindow: collection.updateMessageWindow,
      windowRef: collection.windowRef,
    });
    const roundIds = useMemo(
      () => loadedMessageRoundIds(collection.messages),
      [collection.messages],
    );
    const { setMessages } = collection;
    const { commitHistoryCursor } = history;
    useLayoutEffect(() => {
      const page = serveHistory({ limit: 3 });
      setMessages(page.items);
      commitHistoryCursor({
        before_round_id: page.next_before_round_id,
        before_round_timestamp: page.next_before_round_timestamp,
      }, page.has_more);
    }, [commitHistoryCursor, setMessages]);
    useLayoutEffect(() => {
      windowRounds = roundIds;
      const anchor = roundIds.indexOf(position.roundId);
      moveTo(position.following || anchor < 0
        ? contentHeight()
        : anchor * roundHeight + position.offset);
    }, [roundIds]);
    useLayoutEffect(() => {
      const container = scrollRef.current!;
      Object.defineProperties(container, {
        clientHeight: { value: VIEWPORT_PX },
        scrollHeight: { get: () => Math.max(VIEWPORT_PX, contentHeight()) },
        scrollTop: { get: () => position.scrollTop, set: moveTo },
      });
    }, []);
    useContinuousWindowLoader({
      enabled: true,
      feedRef,
      gapAfterRoundId: collection.gapAfterRoundId,
      hasOlderHistory: hasOlderHistory(
        history.historyStartRoundId,
        history.hasMoreHistory,
        roundIds,
      ),
      isBottomScrollActive: () => false,
      isFollowingLatest: () => position.following,
      isSessionLoading: false,
      loadNewerMessages: history.loadNewerMessages,
      loadOlderMessages: history.loadOlderMessages,
      returnToLatestMessages: history.returnToLatestMessages,
      revision: roundIds.join(),
      scopeKey: SESSION_KEY,
      scrollRef,
      setReadingPosition: collection.setReadingPosition,
      setWindowChangePending: ignoreWindowChange,
      windowRoundIds: roundIds,
    });
    return (
      <div ref={scrollRef} role="log">
        <div ref={feedRef}>
          {roundIds.map((roundId) => (
            <article data-conversation-round-id={roundId} key={roundId} />
          ))}
        </div>
      </div>
    );
  }

  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function rect(this: HTMLElement) {
      const index = windowRounds.indexOf(this.dataset.conversationRoundId ?? "");
      return index < 0
        ? new DOMRect(0, 0, 800, VIEWPORT_PX)
        : new DOMRect(0, index * roundHeight - position.scrollTop, 800, roundHeight);
    },
  );
  const view = render(<Conversation />);
  const container = view.getByRole("log") as HTMLDivElement;
  return {
    container,
    scrollBy: (delta) => {
      moveTo(position.scrollTop + delta);
      position.following = delta > 0
        && windowRounds.at(-1) === HISTORY.at(-1)?.round_id
        && position.scrollTop >= contentHeight() - VIEWPORT_PX;
      container.dispatchEvent(new Event("scroll"));
    },
    visible: () => windowRounds.filter((_, index) => (
      (index + 1) * roundHeight > position.scrollTop
      && index * roundHeight < position.scrollTop + VIEWPORT_PX
    )),
    window: () => windowRounds,
  };
}

/** 读者不再操作时自动加载必须自行停下；返回期间发出的请求数。 */
async function settle(): Promise<number> {
  const started = api.getMessages.mock.calls.length;
  let seen = -1;
  while (seen !== api.getMessages.mock.calls.length) {
    seen = api.getMessages.mock.calls.length;
    if (seen - started > 12) {
      throw new Error("history keeps loading while the reader is idle");
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  }
  return seen - started;
}

// 折叠的 round 一屏能放下多个，展开的 round 高过一屏；两种布局触发边界的方式不同。
describe.each([["collapsed", 150], ["expanded", 900]])("%s rounds around an oversized one", (_, height) => {
  beforeEach(() => {
    api.getMessages.mockReset();
    api.getMessages.mockImplementation(async (
      _roomId: string,
      _conversationId: string,
      query: ConversationMessagesQuery,
    ) => serveHistory(query));
  });
  afterEach(() => vi.restoreAllMocks());

  it("stops loading while the reader is idle at the latest message", async () => {
    const reader = openConversation(height);
    await settle();
    expect(reader.window().at(-1)).toBe(HISTORY.at(-1)?.round_id);
    // 同一阅读位置上的滚动抖动不会重新拉起已经到头的一端。
    reader.scrollBy(0);
    expect(await settle()).toBe(0);
  });

  it("reads every round in order while scrolling to the start and back", async () => {
    const reader = openConversation(height);
    await settle();
    const all = HISTORY.map((message) => message.round_id);
    const walk = async (delta: number, last: string) => {
      const seen = new Set(reader.visible());
      for (let step = 0; step < 80 && !seen.has(last); step += 1) {
        reader.scrollBy(delta);
        await settle();
        reader.visible().forEach((roundId) => seen.add(roundId));
      }
      return [...seen].sort((left, right) => all.indexOf(left) - all.indexOf(right));
    };
    expect(await walk(-300, all[0])).toEqual(all);
    expect(await walk(300, all.at(-1)!)).toEqual(all);
  }, 60_000);
});
