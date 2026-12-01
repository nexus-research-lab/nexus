/**
 * INPUT: 当前输入队列作用域（Session key）。
 * OUTPUT: 同一作用域内按草稿指纹复用 `client_message_id` 的可变映射；作用域切换提交后清空。
 * POS: 输入队列重试幂等身份的 React 生命周期边界；清空只在提交阶段执行，被丢弃的并发渲染不得抹掉原作用域的在途身份。
 */
import { useLayoutEffect, useRef } from "react";

export function useInputQueueClientMessageIds(scope: string | null): Map<string, string> {
  const idsRef = useRef<Map<string, string>>(new Map());
  const committedScopeRef = useRef(scope);

  useLayoutEffect(() => {
    if (committedScopeRef.current === scope) return;
    committedScopeRef.current = scope;
    idsRef.current.clear();
  }, [scope]);

  return idsRef.current;
}
