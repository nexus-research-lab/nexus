// INPUT: 同一帧内重复触发的写命令与命令失败。
// OUTPUT: 验证只有首个命令执行、进行中动作可见，且失败后锁被释放。
// POS: 通用单飞命令锁的行为测试。

import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { usePendingCommand } from "./use-pending-command";

it("runs one command at a time and releases the lock after failure", async () => {
  const { result } = renderHook(() => usePendingCommand<{ kind: "save" }>());
  let finish!: () => void;
  const first = vi.fn(() => new Promise<string>((resolve) => { finish = () => resolve("done"); }));
  const second = vi.fn(() => Promise.resolve("skipped"));
  const action = { kind: "save" as const };

  let firstResult: Promise<string | undefined>;
  let secondResult: Promise<string | undefined>;
  act(() => {
    firstResult = result.current.runCommand(action, first);
    secondResult = result.current.runCommand(action, second);
  });
  expect(result.current.pendingAction).toBe(action);
  await act(async () => finish());
  await expect(firstResult!).resolves.toBe("done");
  await expect(secondResult!).resolves.toBeUndefined();
  expect(second).not.toHaveBeenCalled();
  expect(result.current.pendingAction).toBeNull();

  await act(async () => {
    await expect(result.current.runCommand(action, () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
  });
  await act(async () => {
    await expect(result.current.runCommand(action, () => Promise.resolve("again"))).resolves.toBe("again");
  });
});
