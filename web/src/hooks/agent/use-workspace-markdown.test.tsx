// INPUT: exact Agent scope、当前选择、其他 Agent 刷新、跨 owner 的迟到文件请求与项目文件作用域。
// OUTPUT: 验证资源能力身份稳定、owner reset 后不会恢复旧文件缓存，项目对话里提到的工作目录文件可以点开。
// POS: Workspace Markdown 业务资源 Hook 的行为测试。

import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import * as agentApi from "@/lib/api/agent/agent-api";
import * as projectApi from "@/lib/api/project/project-api";
import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import { UiMarkdownContent } from "@/shared/ui/markdown/markdown-content";
import { useAgentStore } from "@/store/agent";
import { resetWorkspaceFilesOwnerScope, useWorkspaceFilesStore } from "@/store/workspace-files";
import type { WorkspaceFileEntry } from "@/types/agent/agent";

import { useWorkspaceFileExternalAction } from "./use-workspace-file-external-action";
import { useWorkspaceMarkdown } from "./use-workspace-markdown";
import { WorkspaceFileScopeProvider } from "./workspace-file-scope";

const FILE: WorkspaceFileEntry = {
  depth: 1,
  is_dir: false,
  modified_at: "2026-09-05",
  name: "report.md",
  path: "private/report.md",
};

afterEach(() => {
  cleanup();
  resetWorkspaceFilesOwnerScope();
  useAgentStore.setState({ current_agent_id: null });
  vi.restoreAllMocks();
});

it("does not repopulate the new owner's resolver when an old owner request settles late", async () => {
  let resolveRequest!: (files: WorkspaceFileEntry[]) => void;
  vi.spyOn(agentApi, "getWorkspaceFilesApi").mockImplementationOnce(() => new Promise((resolve) => {
    resolveRequest = resolve;
  }));
  useWorkspaceFilesStore.getState().set_files("same-agent", [FILE]);
  const { result } = renderHook(() => useWorkspaceMarkdown("same-agent"));
  const pending = useWorkspaceFilesStore.getState().refresh_files("same-agent");

  act(() => resetWorkspaceFilesOwnerScope());
  expect(result.current.resolveFilePath("report.md")).toBeNull();
  await act(async () => {
    resolveRequest([FILE]);
    await pending;
  });
  expect(result.current.resolveFilePath("report.md")).toBeNull();
  expect(useWorkspaceFilesStore.getState().files_by_agent).toEqual({});
});

it("routes preview URLs and external file actions to project workdir APIs inside project scope", () => {
  const projectDownload = vi.spyOn(projectApi, "downloadProjectWorkDirFileApi").mockResolvedValue(undefined);
  const agentDownload = vi.spyOn(agentApi, "downloadWorkspaceFileApi").mockResolvedValue(undefined);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18N_CONTEXT.Provider value={{ locale: "zh", setLocale: () => undefined, t: (key) => key }}>
      <WorkspaceFileScopeProvider scope={{ kind: "project", projectId: "proj_demo" }}>
        {children}
      </WorkspaceFileScopeProvider>
    </I18N_CONTEXT.Provider>
  );

  const md = renderHook(() => useWorkspaceMarkdown("nexus"), { wrapper });
  expect(md.result.current.getFilePreviewUrl?.("output/qinshi.html")).toContain(
    "/projects/proj_demo/files/download?path=output%2Fqinshi.html&disposition=inline",
  );

  const action = renderHook(
    () => useWorkspaceFileExternalAction({ agentId: "nexus", fileName: "qinshi.html", path: "output/qinshi.html" }),
    { wrapper },
  );
  act(() => action.result.current.onAction());
  expect(projectDownload).toHaveBeenCalledWith("proj_demo", "output/qinshi.html", "qinshi.html");
  expect(agentDownload).not.toHaveBeenCalled();
});

it("turns work-dir file mentions in a project chat into clickable file chips", async () => {
  const user = userEvent.setup();
  // 主智能体 workspace 里同名的文件不应被当成项目文件。
  useWorkspaceFilesStore.getState().set_files("nexus", [{ ...FILE, name: "notes.md", path: "notes.md" }]);
  useWorkspaceFilesStore.getState().set_files("project:proj_demo", [{ ...FILE, name: "pelican-bicycle.html", path: "output/pelican-bicycle.html" }]);
  const openFile = vi.fn();
  function ProjectReply({ content }: { content: string }) {
    const md = useWorkspaceMarkdown("nexus", openFile);
    return (
      <UiMarkdownContent
        content={content}
        getFilePreviewUrl={md.getFilePreviewUrl}
        onOpenWorkspaceFile={md.onOpenWorkspaceFile}
        resolveFilePath={md.resolveFilePath}
      />
    );
  }
  render(
    <I18nProvider>
      <WorkspaceFileScopeProvider scope={{ kind: "project", projectId: "proj_demo", workDir: "/Users/demo/Projects/nexus" }}>
        <ProjectReply
          content={[
            "线程改完了 `output/qinshi-tower-ride.html`，早期版本是 `pelican-bicycle.html`。",
            "",
            "完整路径 `/Users/demo/Projects/nexus/output/qinshi-tower-ride.html`，参考 `example.com/a.html` 与 `notes.md`。",
          ].join("\n")}
        />
      </WorkspaceFileScopeProvider>
    </I18nProvider>,
  );

  await user.click(screen.getByRole("button", { name: /^output\/qinshi-tower-ride\.html/ }));
  expect(openFile).toHaveBeenLastCalledWith("output/qinshi-tower-ride.html", "nexus");
  await user.click(screen.getByRole("button", { name: /^pelican-bicycle\.html/ }));
  expect(openFile).toHaveBeenLastCalledWith("output/pelican-bicycle.html", "nexus");
  await user.click(screen.getByRole("button", { name: /^\/Users\/demo\/Projects\/nexus\/output\/qinshi-tower-ride\.html/ }));
  expect(openFile).toHaveBeenLastCalledWith("output/qinshi-tower-ride.html", "nexus");
  expect(screen.queryByRole("button", { name: /example\.com/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /notes\.md/ })).toBeNull();
});
