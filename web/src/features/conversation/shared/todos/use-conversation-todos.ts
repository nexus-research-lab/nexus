/**
 * INPUT: 当前会话消息与 session。
 * OUTPUT: 引用稳定、按 Agent round 隔离的节点局部 Task run。
 * POS: Todo 纯投影与 React 会话控制器之间的 memo 边界；分组投影缓存按 sessionKey 自行失效，跨流式帧复用未变化的 Agent round。
 */
import { useMemo, useRef, useState } from "react";

import type { Message } from "@/types/conversation/message/entity";

import {
  areTaskRunListsEqual,
  createTodoGroupProjectionCache,
  projectConversationTaskRuns,
  type ConversationTaskRun,
} from "./todo-projection-model";

export function useConversationTaskRuns(
  messages: Message[],
  sessionKey: string | null,
): ConversationTaskRun[] {
  const stableRunsRef = useRef<ConversationTaskRun[]>([]);
  const [cache] = useState(createTodoGroupProjectionCache);
  const projectedRuns = useMemo(
    () => projectConversationTaskRuns(messages, sessionKey, cache),
    [cache, messages, sessionKey],
  );

  if (!areTaskRunListsEqual(stableRunsRef.current, projectedRuns)) {
    stableRunsRef.current = projectedRuns;
  }
  return stableRunsRef.current;
}
