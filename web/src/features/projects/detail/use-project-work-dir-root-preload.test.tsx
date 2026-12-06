// INPUT: 进入一个工作目录正常 / 失效的项目。
// OUTPUT: 正常时读一次项目工作目录根并进入项目作用域的文件快照；失效时不读。
// POS: 项目详情文件快照预载的行为回归。
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import * as projectApi from "@/lib/api/project/project-api";
import { resetWorkspaceFilesOwnerScope, useWorkspaceFilesStore } from "@/store/workspace-files";

import { useProjectWorkDirRootPreload } from "./use-project-work-dir-root-preload";

afterEach(() => {
  resetWorkspaceFilesOwnerScope();
  vi.restoreAllMocks();
});

it("preloads the work-dir root into the project file snapshot", async () => {
  const list = vi.spyOn(projectApi, "listProjectWorkDirApi").mockResolvedValue({
    dir: "",
    entries: [{ depth: 1, is_dir: false, modified_at: "2026-12-06", name: "pelican-bicycle.html", path: "pelican-bicycle.html" }],
    truncated: false,
  });
  renderHook(() => useProjectWorkDirRootPreload({ project_id: "proj_demo", work_dir_state: "ok" }));
  await waitFor(() => expect(useWorkspaceFilesStore.getState().files_by_agent["project:proj_demo"]?.map((entry) => entry.path))
    .toEqual(["pelican-bicycle.html"]));
  expect(list).toHaveBeenCalledOnce();
});

it("does not read a missing work dir", () => {
  const list = vi.spyOn(projectApi, "listProjectWorkDirApi");
  renderHook(() => useProjectWorkDirRootPreload({ project_id: "proj_demo", work_dir_state: "missing" }));
  expect(list).not.toHaveBeenCalled();
});
