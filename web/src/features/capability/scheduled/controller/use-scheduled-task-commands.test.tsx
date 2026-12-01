// INPUT: 模拟的 Scheduled API、资源刷新/写回能力与 owner scope。
// OUTPUT: 写命令共用事务的成功落地、结果未知锁、同任务互斥与 scope 栅栏行为证据。
// POS: use-scheduled-task-commands 的行为回归；锁定统一命令模板不能改变的对外语义。
import { act, renderHook } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";
import type { ScheduledTaskItem } from "@/types/capability/scheduled-task/task";
import type { ScheduledTaskRunItem } from "@/types/capability/scheduled-task/run";

import { useScheduledTaskCommands } from "./use-scheduled-task-commands";

const api = vi.hoisted(() => ({
  confirmScheduledTaskDeletionStoppedApi: vi.fn(),
  decideAutomationPermissionRequestApi: vi.fn(),
  deleteScheduledTaskApi: vi.fn(),
  recoverScheduledTaskRunApi: vi.fn(),
  resumeAutomationPermissionRunApi: vi.fn(),
  retryScheduledTaskRunDeliveryApi: vi.fn(),
  runScheduledTaskApi: vi.fn(),
  updateScheduledTaskStatusApi: vi.fn(),
}));
vi.mock("@/lib/api/capability/scheduled-task-api", () => api);

const notifySummary = vi.hoisted(() => vi.fn());
vi.mock("../../capability-summary-events", () => ({
  notifyCapabilitySummaryMutated: notifySummary,
}));

const wrapper = ({ children }: PropsWithChildren) => (
  <I18N_CONTEXT.Provider value={{ locale: "zh", setLocale: vi.fn(), t: (key) => key }}>
    {children}
  </I18N_CONTEXT.Provider>
);

function task(overrides: Partial<ScheduledTaskItem> = {}): ScheduledTaskItem {
  return {
    agent_id: "agent-1",
    configuration_version: 3,
    enabled: true,
    job_id: "job-1",
    name: "日报",
    session_target: { kind: "isolated" },
    ...overrides,
  } as ScheduledTaskItem;
}

function run(overrides: Partial<ScheduledTaskRunItem> = {}): ScheduledTaskRunItem {
  return {
    delivery_attempts: 1,
    run_id: "run-1",
    ...overrides,
  } as ScheduledTaskRunItem;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

function createResource() {
  return {
    invalidateAccess: vi.fn(),
    isAccessInvalidated: vi.fn(() => false),
    refresh: vi.fn(async () => ({ items: [] }) as never),
    refreshPermissionRequests: vi.fn(async () => []),
    removeTask: vi.fn(),
    upsertTask: vi.fn(),
  };
}

function renderCommands(resource = createResource(), scopeKey: string | null = "owner-a") {
  const view = renderHook(
    ({ scope }: { scope: string | null }) => useScheduledTaskCommands(resource, scope),
    { initialProps: { scope: scopeKey }, wrapper },
  );
  return { ...view, resource };
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  notifySummary.mockReset();
});

describe("useScheduledTaskCommands", () => {
  it("commits a toggle receipt locally, then refreshes and reports success", async () => {
    const updated = task({ configuration_version: 4, enabled: false });
    api.updateScheduledTaskStatusApi.mockResolvedValue(updated);
    const { result, resource } = renderCommands();

    await act(async () => {
      await expect(result.current.toggleTask(task())).resolves.toBe(updated);
    });

    expect(api.updateScheduledTaskStatusApi).toHaveBeenCalledWith("job-1", {
      enabled: false,
      expected_configuration_version: 3,
    });
    expect(resource.upsertTask).toHaveBeenCalledWith(updated, "owner-a");
    expect(resource.upsertTask.mock.invocationCallOrder[0])
      .toBeLessThan(resource.refresh.mock.invocationCallOrder[0]);
    expect(resource.refresh).toHaveBeenCalledWith({ silent: true });
    expect(notifySummary).toHaveBeenCalledWith({ agent_id: "agent-1", source: "scheduled_tasks" });
    expect(result.current.feedback).toMatchObject({ title: "任务已暂停", tone: "success" });
    expect(result.current.pending.get("toggle")?.size ?? 0).toBe(0);
  });

  it("removes a deleted task before refreshing and leaves no lock behind", async () => {
    api.deleteScheduledTaskApi.mockResolvedValue(undefined);
    const { result, resource } = renderCommands();

    await act(async () => {
      await result.current.deleteTask(task());
    });

    expect(api.deleteScheduledTaskApi).toHaveBeenCalledWith("job-1", 3);
    expect(resource.removeTask).toHaveBeenCalledWith("job-1", "owner-a");
    expect(resource.upsertTask).not.toHaveBeenCalled();
    expect(result.current.feedback).toMatchObject({ title: "任务已删除", tone: "success" });
    expect(result.current.isTaskMutationBlocked("job-1")).toBe(false);
  });

  it("retries a delivery without writing the task list", async () => {
    api.retryScheduledTaskRunDeliveryApi.mockResolvedValue({ delivery_status: "succeeded" });
    const { result, resource } = renderCommands();

    await act(async () => {
      await result.current.retryDelivery(task(), run());
    });

    expect(api.retryScheduledTaskRunDeliveryApi).toHaveBeenCalledWith("job-1", "run-1", 3, 1, false);
    expect(resource.upsertTask).not.toHaveBeenCalled();
    expect(resource.removeTask).not.toHaveBeenCalled();
    expect(result.current.feedback).toMatchObject({ title: "投递已恢复", tone: "success" });
  });

  it("blocks a second command on the same task while one is in flight", async () => {
    const pendingRun = deferred<{ run_id: string }>();
    api.runScheduledTaskApi.mockReturnValue(pendingRun.promise);
    const { result } = renderCommands();

    let first!: Promise<unknown>;
    act(() => {
      first = result.current.runTask(task());
    });
    expect(result.current.isTaskMutationBlocked("job-1")).toBe(true);
    await expect(result.current.toggleTask(task()))
      .rejects.toThrow("capability.scheduled_mutation_conflict_locked");
    expect(api.updateScheduledTaskStatusApi).not.toHaveBeenCalled();

    await act(async () => {
      pendingRun.resolve({ run_id: "run-9" });
      await first;
    });
    expect(result.current.isTaskMutationBlocked("job-1")).toBe(false);
  });

  it("locks the same intent when the outcome is unknown instead of allowing a blind repeat", async () => {
    api.updateScheduledTaskStatusApi.mockRejectedValue(new Error("socket hang up"));
    const { result, resource } = renderCommands();

    await act(async () => {
      await expect(result.current.toggleTask(task())).rejects.toThrow("socket hang up");
    });

    expect(resource.upsertTask).not.toHaveBeenCalled();
    expect(result.current.unconfirmed.get("toggle")?.size).toBe(1);
    expect(result.current.feedback?.tone).not.toBe("success");
    await expect(result.current.toggleTask(task()))
      .rejects.toThrow("capability.scheduled_mutation_locked");
    expect(api.updateScheduledTaskStatusApi).toHaveBeenCalledTimes(1);
  });

  it("drops a late receipt after the owner scope changes", async () => {
    const pendingToggle = deferred<ScheduledTaskItem>();
    api.updateScheduledTaskStatusApi.mockReturnValue(pendingToggle.promise);
    const { result, rerender, resource } = renderCommands();

    let toggle!: Promise<unknown>;
    act(() => {
      toggle = result.current.toggleTask(task());
    });
    rerender({ scope: "owner-b" });

    await act(async () => {
      pendingToggle.resolve(task({ enabled: false }));
      await expect(toggle).rejects.toMatchObject({ name: "ScheduledTaskCommandScopeSupersededError" });
    });

    expect(resource.refresh).not.toHaveBeenCalled();
    expect(notifySummary).not.toHaveBeenCalled();
    expect(result.current.feedback).toBeNull();
    expect(result.current.isTaskMutationBlocked("job-1")).toBe(false);
  });

  it("confirming stopped deletion clears the earlier unconfirmed delete lock", async () => {
    api.deleteScheduledTaskApi.mockRejectedValue(new Error("timeout"));
    api.confirmScheduledTaskDeletionStoppedApi.mockResolvedValue(undefined);
    const { result, resource } = renderCommands();

    await act(async () => {
      await expect(result.current.deleteTask(task())).rejects.toThrow("timeout");
    });
    expect(result.current.unconfirmed.get("delete")?.size).toBe(1);

    await act(async () => {
      await result.current.confirmDeletionStopped(task({ deletion_state: "review_required" }));
    });

    expect(api.confirmScheduledTaskDeletionStoppedApi).toHaveBeenCalledWith("job-1", 3);
    expect(result.current.unconfirmed.get("delete")?.size ?? 0).toBe(0);
    expect(resource.removeTask).toHaveBeenCalledWith("job-1", "owner-a");
    expect(result.current.feedback).toMatchObject({ title: "任务已删除", tone: "success" });
  });

  it("rejects permission commands whose request has already changed without calling the API", async () => {
    const { result } = renderCommands();

    await expect(result.current.decidePermission(task(), "allow_once" as never))
      .rejects.toThrow("权限请求已变化");
    await expect(result.current.resumePermissionRun(task()))
      .rejects.toThrow("待重试的运行记录已变化");
    expect(api.decideAutomationPermissionRequestApi).not.toHaveBeenCalled();
    expect(api.resumeAutomationPermissionRunApi).not.toHaveBeenCalled();
  });

  it("releases a stuck run occupancy and writes back the recovered task", async () => {
    const recovered = task({ configuration_version: 5 });
    api.recoverScheduledTaskRunApi.mockResolvedValue(recovered);
    const { result, resource } = renderCommands();

    await act(async () => {
      await expect(result.current.recoverRun(task(), run())).resolves.toBe(recovered);
    });

    expect(api.recoverScheduledTaskRunApi).toHaveBeenCalledWith("job-1", { run_id: "run-1" });
    expect(resource.upsertTask).toHaveBeenCalledWith(recovered, "owner-a");
    expect(result.current.feedback).toMatchObject({ title: "运行占用已释放", tone: "success" });
  });
});
