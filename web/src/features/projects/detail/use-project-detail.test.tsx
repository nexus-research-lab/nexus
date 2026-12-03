// INPUT: 真实详情资源 Hook 与延迟返回的项目读取。
// OUTPUT: 切换项目或 owner 后，旧项目的迟到响应不能写入新作用域。
// POS: 项目详情资源作用域隔离测试，只 mock 传输层。
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { getProjectApi } from "@/lib/api/project/project-api";
import { advanceAuthOwnerScopeGeneration, publishAuthOwnerScopeGeneration } from "@/shared/auth/auth-owner-generation";
import type { Project } from "@/types/project/project";

import { useProjectDetail } from "./use-project-detail";

vi.mock("@/lib/api/project/project-api", () => ({ getProjectApi: vi.fn() }));

function project(id: string): Project {
  return {
    created_at: "2026-12-01T00:00:00Z", goal: "", instructions: "", name: id, project_id: id, revision: 1,
    settings: {}, status: "active", updated_at: "2026-12-01T00:00:00Z", work_dir: `/w/${id}`, work_dir_state: "ok",
  };
}

function deferred() {
  let resolve!: (value: Project) => void;
  const promise = new Promise<Project>((done) => { resolve = done; });
  return { promise, resolve };
}

it("drops a late response from the previous project or owner", async () => {
  const first = deferred();
  const oldOwner = deferred();
  vi.mocked(getProjectApi)
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(project("b"))
    .mockReturnValueOnce(oldOwner.promise)
    .mockResolvedValueOnce({ ...project("b"), name: "new owner" });
  const hook = renderHook(({ id }) => useProjectDetail(id), { initialProps: { id: "a" } });
  hook.rerender({ id: "b" });
  await waitFor(() => expect(hook.result.current.project?.project_id).toBe("b"));
  await act(async () => first.resolve(project("a")));
  expect(hook.result.current.project?.project_id).toBe("b");

  void hook.result.current.reload();
  act(() => {
    advanceAuthOwnerScopeGeneration();
    publishAuthOwnerScopeGeneration();
  });
  await waitFor(() => expect(hook.result.current.project?.name).toBe("new owner"));
  await act(async () => oldOwner.resolve({ ...project("b"), name: "old owner" }));
  expect(hook.result.current.project?.name).toBe("new owner");
});
