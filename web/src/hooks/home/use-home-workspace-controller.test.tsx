// INPUT: 多 Agent Room 首次进入时的工作区文件预载。
// OUTPUT: 验证每个 Agent 只发一次文件列表请求，已加载 Agent 的文件刷新不让页面控制器重渲染。
// POS: 首页工作区协调的预载请求计数回归。

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import * as agentApi from "@/lib/api/agent/agent-api";
import { resetWorkspaceFilesOwnerScope, useWorkspaceFilesStore } from "@/store/workspace-files";
import type { WorkspaceFileEntry } from "@/types/agent/agent";

import { useHomeWorkspaceController } from "./use-home-workspace-controller";

afterEach(() => {
  cleanup();
  resetWorkspaceFilesOwnerScope();
  vi.restoreAllMocks();
});

it("requests each preloaded agent workspace once while others are in flight", async () => {
  const resolvers = new Map<string, (files: WorkspaceFileEntry[]) => void>();
  const request = vi.spyOn(agentApi, "getWorkspaceFilesApi").mockImplementation(
    (agentId: string) => new Promise((resolve) => resolvers.set(agentId, resolve)),
  );
  const workspaceAgentIds = ["agent-b", "agent-c", "agent-d"];

  renderHook(() => useHomeWorkspaceController({
    currentAgentId: "agent-a",
    workspaceAgentIds,
  }));
  expect(request).toHaveBeenCalledTimes(4);

  for (const agentId of ["agent-a", "agent-b", "agent-c", "agent-d"]) {
    await act(async () => resolvers.get(agentId)?.([]));
  }
  expect(request).toHaveBeenCalledTimes(4);
});

it("does not re-render when an already loaded agent's files refresh", async () => {
  vi.spyOn(agentApi, "getWorkspaceFilesApi").mockResolvedValue([]);
  let renders = 0;
  renderHook(() => {
    renders += 1;
    return useHomeWorkspaceController({ currentAgentId: "agent-a", workspaceAgentIds: [] });
  });
  await act(async () => undefined);
  const settledRenders = renders;

  act(() => useWorkspaceFilesStore.getState().set_files("agent-a", []));
  act(() => useWorkspaceFilesStore.getState().set_files("agent-other", []));
  expect(renders).toBe(settledRenders);
});
