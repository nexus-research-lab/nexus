// INPUT: 本地初始值、reset key，以及调用方定义的进行中动作身份与单飞异步命令。
// OUTPUT: key 变化时同步重置的本地状态 Hook，以及同一作用域唯一在途写命令的同步互斥锁 Hook。
// POS: 中立 React 状态与命令锁适配；不解释业务身份、持久化草稿或领域恢复策略。

import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react";

export function useResettableState<T>(
  initialValue: T,
  resetKey: unknown,
): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState(initialValue);
  const [stateResetKey, setStateResetKey] = useState(resetKey);

  if (!Object.is(stateResetKey, resetKey)) {
    setStateResetKey(resetKey);
    setState(initialValue);
    return [initialValue, setState];
  }

  return [state, setState];
}

export type RunPendingCommand<Action> = <Result>(
  action: Action,
  command: () => Promise<Result>,
) => Promise<Result | undefined>;

export function usePendingCommand<Action>(): {
  pendingAction: Action | null;
  runCommand: RunPendingCommand<Action>;
} {
  const pendingRef = useRef<Action | null>(null);
  const [pendingAction, setPendingAction] = useState<Action | null>(null);

  const runCommand = useCallback<RunPendingCommand<Action>>(async (action, command) => {
    // React 状态提交前仍可能发生重复点击，锁必须在事件同一帧内同步写入 ref。
    if (pendingRef.current !== null) {
      return undefined;
    }
    pendingRef.current = action;
    setPendingAction(action);
    try {
      return await command();
    } finally {
      if (pendingRef.current === action) {
        pendingRef.current = null;
        setPendingAction(null);
      }
    }
  }, []);

  return { pendingAction, runCommand };
}
