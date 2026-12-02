// INPUT: 文件目录快照与用户展开、选择、上下文和独立次动作。
// OUTPUT: 验证层级展开偏好、精确 entry 命令与具名原生操作。
// POS: Workspace 文件树 DOM 回归；文件读取、持久写入与权限归调用方。

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";
import type { WorkspaceTreeEntry } from "./workspace-file-tree-model";

import { WorkspaceFileTree } from "./workspace-file-tree";

const entries: WorkspaceTreeEntry[] = [
  { path: "docs", name: "docs", is_dir: true, size: 0 },
  { path: "docs/nested", name: "nested", is_dir: true, size: 0 },
  { path: "docs/nested/readme.md", name: "readme.md", is_dir: false, size: 24 },
  { path: "notes.txt", name: "notes.txt", is_dir: false, size: 12 },
].map((entry) => ({ ...entry, modified_at: "2026-09-06T00:00:00Z", depth: entry.path.split("/").length - 1 }));

function setup() {
  const actions = {
    onClickDirectory: vi.fn(), onClickFile: vi.fn(), onContextMenu: vi.fn(),
    onDeleteEntry: vi.fn(), onRenameEntry: vi.fn(),
  };
  const onRootContextMenu = vi.fn();
  const node = (files = entries, activePath: string | null = null) => (
    <I18N_CONTEXT.Provider value={{ locale: "en", setLocale: vi.fn(), t: (key) => key }}>
      <div onContextMenu={onRootContextMenu}>
        <WorkspaceFileTree activePath={activePath} entries={files} focusedDirectoryPath={null} {...actions} />
      </div>
    </I18N_CONTEXT.Provider>
  );
  const view = render(node());
  return { actions, onRootContextMenu, rerender: (files = entries, activePath: string | null = null) => view.rerender(node(files, activePath)) };
}

describe("WorkspaceFileTree", () => {
  it("preserves nested expansion when the parent is collapsed and reopened", async () => {
    const user = userEvent.setup();
    const { actions, rerender } = setup();
    await user.click(screen.getByRole("button", { name: "nested" }));
    expect(screen.getByRole("button", { name: "readme.md" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "docs" }));
    expect(screen.queryByRole("button", { name: "readme.md" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "docs" }));
    expect(screen.getByRole("button", { name: "readme.md" })).toBeTruthy();
    rerender(entries.map((entry) => ({ ...entry })));
    expect(screen.getByRole("button", { name: "readme.md" })).toBeTruthy();
    expect(actions.onClickDirectory.mock.calls).toEqual([["docs/nested"], ["docs"], ["docs"]]);
    expect(actions.onClickFile).not.toHaveBeenCalled();
  });

  it("keeps keyboard rename and delete independent of directory navigation", async () => {
    const user = userEvent.setup();
    const { actions } = setup();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "docs" }));
    await user.keyboard("{Enter}");
    expect(actions.onClickDirectory).toHaveBeenCalledOnce();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "common.more_actions docs" }));
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(await screen.findByRole("menuitem", { name: "home.rename" }));
    await user.keyboard("{Enter}");
    expect(actions.onRenameEntry).toHaveBeenCalledWith(entries[0]);
    const more = screen.getByRole("button", { name: "common.more_actions docs" });
    expect(document.activeElement).toBe(more);
    await user.keyboard("{Enter}");
    await screen.findByRole("menuitem", { name: "common.delete" });
    await user.keyboard("{ArrowDown}{Enter}");
    expect(actions.onDeleteEntry).toHaveBeenCalledWith(entries[0]);
    expect(actions.onClickDirectory).toHaveBeenCalledOnce();
    expect(actions.onClickFile).not.toHaveBeenCalled();
  });

  it("drops removed directory preferences before a path appears again", async () => {
    const user = userEvent.setup();
    const { rerender } = setup();
    await user.click(screen.getByRole("button", { name: "nested" }));
    expect(screen.getByRole("button", { name: "nested" }).getAttribute("aria-expanded")).toBe("true");
    rerender(entries.filter((entry) => !entry.path.startsWith("docs/nested")));
    rerender(entries);
    expect(screen.getByRole("button", { name: "nested" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "readme.md" })).toBeNull();
  });

  it("triggers onExpandDirectory synchronously on click and hides expand chevrons on empty directories", async () => {
    const user = userEvent.setup();
    const onExpandDirectory = vi.fn();
    const onClickDirectory = vi.fn();
    const lazyEntries: WorkspaceTreeEntry[] = [
      { path: "lazy-dir", name: "lazy-dir", is_dir: true, has_children: true, depth: 0, modified_at: "" },
      { path: "empty-dir", name: "empty-dir", is_dir: true, has_children: false, depth: 0, modified_at: "" },
    ];
    render(
      <I18N_CONTEXT.Provider value={{ locale: "en", setLocale: vi.fn(), t: (key) => key }}>
        <WorkspaceFileTree
          activePath={null}
          entries={lazyEntries}
          focusedDirectoryPath={null}
          onClickDirectory={onClickDirectory}
          onClickFile={vi.fn()}
          onExpandDirectory={onExpandDirectory}
        />
      </I18N_CONTEXT.Provider>,
    );

    const lazyButton = screen.getByRole("button", { name: "lazy-dir" });
    const emptyButton = screen.getByRole("button", { name: "empty-dir" });
    expect(lazyButton.querySelector("svg")).not.toBeNull();
    expect(emptyButton.querySelector("svg")).toBeNull();
    expect(emptyButton.getAttribute("aria-expanded")).toBeNull();

    await user.click(lazyButton);
    expect(onExpandDirectory).toHaveBeenCalledTimes(1);
    expect(onExpandDirectory).toHaveBeenCalledWith("lazy-dir");

    // 再次点击收起时不应触发 onExpandDirectory。
    await user.click(lazyButton);
    expect(onExpandDirectory).toHaveBeenCalledTimes(1);
  });

});
