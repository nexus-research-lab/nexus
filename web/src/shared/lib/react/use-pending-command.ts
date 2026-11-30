/**
 * INPUT: 调用方定义的进行中动作身份与一次异步命令。
 * OUTPUT: 同一作用域内唯一在途写命令的同步互斥锁与可渲染的进行中动作。
 * POS: 通用单飞命令锁；业务只定义动作判别联合，不复制 ref + state 锁模板。
 */
import { useCallback, useRef, useState } from "react";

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
