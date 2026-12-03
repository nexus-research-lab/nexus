/**
 * INPUT: Goal 事件刷新信号。
 * OUTPUT: Goal 面板刷新序列。
 * POS: DM Goal 展示控制器；Goal 创建由 Composer 的独立宿主控制链负责。DM 没有续跑 hold：
 * Plan 只作用于单次 /plan 请求，不是 Agent 可保存的权限档位。
 */
import { useCallback, useState } from "react";

export interface DmGoalControllerModel {
  refresh: () => void;
  refreshSequence: number;
}

export function useDmGoalController(): DmGoalControllerModel {
  const [refreshSequence, setRefreshSequence] = useState(0);
  const refresh = useCallback(() => {
    setRefreshSequence((value) => value + 1);
  }, []);
  return {
    refresh,
    refreshSequence,
  };
}
