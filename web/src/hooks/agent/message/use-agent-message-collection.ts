/**
 * INPUT: 历史、实时和乐观消息状态更新，以及读者的阅读位置。
 * OUTPUT: 去重且按完整 round/估算字节受限的 React 消息窗口与其断点；windowRef 随每次写入同步前进。
 * POS: Agent 会话消息数组的唯一内存预算入口。
 */
import { useCallback, useRef, useState } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";

import type { Message } from "@/types/conversation/message/entity";

import type { HistoryReadingPosition } from "@/types/agent/agent-conversation";

import { dedupeMessagesById } from "./message-collection-model";
import {
  boundMessageWindow,
  type LoadedMessageWindow,
} from "./message-window-model";

export type MessageWindowUpdater = (
  current: LoadedMessageWindow,
) => LoadedMessageWindow;

/**
 * 写入窗口并按预算淘汰。默认围绕读者当前位置；分页用 evict 指定让出哪一端，
 * 跳转用 roundIds 把阅读位置移到目标 round。
 */
export type UpdateMessageWindow = (
  updater: MessageWindowUpdater,
  position?: Partial<HistoryReadingPosition>,
) => void;

const EMPTY_WINDOW: LoadedMessageWindow = {
  gapAfterRoundId: null,
  messages: [],
};

export function useAgentMessageCollection(): {
  gapAfterRoundId: string | null;
  messages: Message[];
  setMessages: Dispatch<SetStateAction<Message[]>>;
  setReadingPosition: (position: HistoryReadingPosition) => void;
  updateMessageWindow: UpdateMessageWindow;
  windowRef: RefObject<LoadedMessageWindow>;
} {
  const [window, setWindow] = useState<LoadedMessageWindow>(EMPTY_WINDOW);
  // windowRef 是窗口的唯一真相，写入时同步前进，React state 只驱动渲染。历史游标在页面
  // 落地时同步提交；若窗口要等下一次 render 才前进，React 渲染前触发的边界检查就会拿
  // 新游标配旧窗口头部，判定游标失效，再按旧头部把刚取回的同一页重复请求一次。
  const windowRef = useRef(window);
  // 淘汰围绕阅读位置进行；该位置不参与渲染。
  const readingRef = useRef<HistoryReadingPosition>({ evict: "head", roundIds: [] });

  const setReadingPosition = useCallback((position: HistoryReadingPosition) => {
    readingRef.current = position;
  }, []);

  const updateMessageWindow = useCallback<UpdateMessageWindow>((updater, position) => {
    if (position?.roundIds) {
      // 跳转后到视口落定之前，实时写入也要围绕目标淘汰。
      readingRef.current = { ...readingRef.current, roundIds: position.roundIds };
    }
    const { evict, roundIds } = { ...readingRef.current, ...position };
    const current = windowRef.current;
    const next = updater(current);
    const bounded = boundMessageWindow(
      { ...next, messages: dedupeMessagesById(next.messages) },
      { anchorRoundIds: roundIds, evict },
    );
    if (
      bounded.messages === current.messages
      && bounded.gapAfterRoundId === current.gapAfterRoundId
    ) {
      return;
    }
    windowRef.current = bounded;
    setWindow(bounded);
  }, []);

  const setMessages = useCallback<Dispatch<SetStateAction<Message[]>>>(
    (nextState) => {
      updateMessageWindow((current) => ({
        gapAfterRoundId: current.gapAfterRoundId,
        messages: typeof nextState === "function"
          ? nextState(current.messages)
          : nextState,
      }));
    },
    [updateMessageWindow],
  );

  return {
    gapAfterRoundId: window.gapAfterRoundId,
    messages: window.messages,
    setMessages,
    setReadingPosition,
    updateMessageWindow,
    windowRef,
  };
}
