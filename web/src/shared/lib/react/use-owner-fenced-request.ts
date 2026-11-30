/**
 * INPUT: 同一资源内一次只允许一个的异步读/写事务。
 * OUTPUT: 同步单飞票据、最新请求 + auth owner 代次栅栏、可渲染的进行中状态与显式重置。
 * POS: 版本化 CAS 等设置事务共用的请求栅栏；领域状态、失败分类与对账规则留在调用方。
 */
import { useCallback, useMemo, useRef, useState } from "react";

import {
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
} from "@/shared/auth/auth-owner-generation";

export interface OwnerFencedRequestTicket {
  readonly id: number;
  readonly ownerGeneration: number;
}

export interface OwnerFencedRequest {
  /** 已有在途请求时返回 null；否则同步占用并标记进行中。 */
  begin: () => OwnerFencedRequestTicket | null;
  /** 只有仍是最新请求、且 owner 未切换时才允许写回结果。 */
  isCurrent: (ticket: OwnerFencedRequestTicket) => boolean;
  /** 在 finally 中调用；旧票据不释放新请求，owner 已切换时不再写 React 状态。 */
  finish: (ticket: OwnerFencedRequestTicket) => void;
  /** 资源重新加载或作用域重置时作废全部在途票据。 */
  reset: () => void;
  isInFlight: () => boolean;
  pending: boolean;
}

export function useOwnerFencedRequest(): OwnerFencedRequest {
  const requestRef = useRef(0);
  const inFlightRef = useRef(false);
  const [pending, setPending] = useState(false);

  const begin = useCallback(() => {
    // 状态提交前的重复触发也必须被拦住，因此锁写在 ref 上。
    if (inFlightRef.current) {
      return null;
    }
    requestRef.current += 1;
    inFlightRef.current = true;
    setPending(true);
    return { id: requestRef.current, ownerGeneration: captureAuthOwnerScopeGeneration() };
  }, []);

  const isCurrent = useCallback((ticket: OwnerFencedRequestTicket) => (
    requestRef.current === ticket.id
    && isAuthOwnerScopeGenerationCurrent(ticket.ownerGeneration)
  ), []);

  const finish = useCallback((ticket: OwnerFencedRequestTicket) => {
    if (requestRef.current !== ticket.id) {
      return;
    }
    inFlightRef.current = false;
    if (isAuthOwnerScopeGenerationCurrent(ticket.ownerGeneration)) {
      setPending(false);
    }
  }, []);

  const reset = useCallback(() => {
    requestRef.current += 1;
    inFlightRef.current = false;
    setPending(false);
  }, []);

  const isInFlight = useCallback(() => inFlightRef.current, []);

  return useMemo(
    () => ({ begin, finish, isCurrent, isInFlight, pending, reset }),
    [begin, finish, isCurrent, isInFlight, pending, reset],
  );
}
