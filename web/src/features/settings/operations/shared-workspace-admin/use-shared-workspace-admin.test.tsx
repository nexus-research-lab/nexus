// INPUT: 共享工作区目录读取、创建请求与刷新事件。
// OUTPUT: 读取与写入共用互斥边界，未知写结果仍允许只读恢复。
// POS: SharedWorkspace Admin 请求顺序回归。
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import { useSharedWorkspaceAdmin } from "./use-shared-workspace-admin";

const api = vi.hoisted(() => ({ get: vi.fn(), create: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/api/account/shared-workspace-api", () => ({ getSharedWorkspacesApi: api.get, createSharedWorkspaceApi: api.create, updateSharedWorkspaceMemberApi: api.update }));
beforeEach(() => { vi.resetAllMocks(); api.get.mockResolvedValue([]); });
afterEach(cleanup);

it("共享工作区刷新与写入串行，旧目录不能在创建后覆盖新结果", async () => {
  let finishRead!: (workspaces: unknown[]) => void;
  api.get.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
  const { result } = renderHook(() => useSharedWorkspaceAdmin({ canManageMembers: true }), { wrapper: I18nProvider });
  act(() => result.current.setNewSharedWorkspaceId("research"));
  await act(async () => { await result.current.createSharedWorkspace(); await result.current.refreshSharedWorkspaces(); });
  expect(api.create).not.toHaveBeenCalled();
  expect(api.get).toHaveBeenCalledTimes(1);
  await act(async () => finishRead([]));
  let finishCreate!: (workspace: unknown) => void;
  api.create.mockImplementationOnce(() => new Promise((resolve) => { finishCreate = resolve; }));
  act(() => { void result.current.createSharedWorkspace(); });
  await act(async () => { await result.current.refreshSharedWorkspaces(); });
  expect(api.get).toHaveBeenCalledTimes(1);
  await act(async () => finishCreate({ shared_workspace_id: "research", root: "/research", members: {} }));
  expect(result.current.viewModel.workspaces.map((workspace) => workspace.shared_workspace_id)).toEqual(["research"]);
});

it("未知写入后读取失败不解锁，后续成功刷新才恢复提交", async () => {
  const { result } = renderHook(() => useSharedWorkspaceAdmin({ canManageMembers: true }), { wrapper: I18nProvider });
  await waitFor(() => expect(result.current.viewModel.loading).toBe(false));
  act(() => result.current.setNewSharedWorkspaceId("research"));
  api.create.mockRejectedValueOnce(new Error("offline"));
  await act(async () => { await result.current.createSharedWorkspace(); });
  expect(result.current.viewModel.mutationsBlocked).toBe(true);
  api.get.mockRejectedValueOnce(new Error("offline"));
  await act(async () => { await result.current.refreshSharedWorkspaces(); });
  expect(result.current.viewModel.mutationsBlocked).toBe(true);
  await act(async () => { await result.current.createSharedWorkspace(); });
  expect(api.create).toHaveBeenCalledTimes(1);
  await act(async () => { await result.current.refreshSharedWorkspaces(); });
  expect(result.current.viewModel.mutationsBlocked).toBe(false);
});
