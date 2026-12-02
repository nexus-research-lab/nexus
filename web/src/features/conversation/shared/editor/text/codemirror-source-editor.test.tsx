// INPUT: CodeMirror 6 源码视图/编辑器组件在可编辑态与只读态下的键盘与焦点交互。
// OUTPUT: 编辑态 Cmd+F 打开搜索栏不触发外部失焦退出、焦点离开容器正常回调 onBlur、只读态可聚焦并响应 Cmd+F。
// POS: CodeMirror 源码编辑器焦点与搜索快捷键回归测试。

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { THEME_CONTEXT } from "@/shared/theme/theme-context";

import { CodeMirrorSourceEditor } from "./codemirror-source-editor";

const LIGHT_THEME = { setTheme: () => {}, theme: "light" as const };

afterEach(() => {
  cleanup();
});

describe("CodeMirrorSourceEditor", () => {
  it("keeps edit mode active when Cmd+F moves focus into the search panel, and fires onBlur when focus leaves the editor", () => {
    const onBlur = vi.fn();
    render(
      <THEME_CONTEXT.Provider value={LIGHT_THEME}>
        <CodeMirrorSourceEditor
          ariaLabel="main.ts"
          focusOnMount
          language="typescript"
          onBlur={onBlur}
          value={"const alpha = 1;\nconst beta = 2;\n"}
        />
        <button type="button">Outside target</button>
      </THEME_CONTEXT.Provider>,
    );

    const content = document.querySelector<HTMLElement>(".cm-content");
    expect(content).not.toBeNull();
    content?.focus();

    fireEvent.keyDown(content as HTMLElement, { key: "f", metaKey: true });

    const searchPanel = document.querySelector<HTMLElement>(".cm-search");
    const searchInput = searchPanel?.querySelector<HTMLInputElement>("input[main-field], input");
    expect(searchPanel).not.toBeNull();
    expect(searchInput).not.toBeNull();

    // 模拟焦点从 .cm-content 切入 .cm-search 输入框，不应触发外部 onBlur（不退出编辑模式）。
    fireEvent.focusOut(content as HTMLElement, { relatedTarget: searchInput });
    expect(onBlur).not.toHaveBeenCalled();

    // 焦点真正移出整个编辑器容器到外部按钮时，应正常触发 onBlur。
    const outsideButton = screen.getByRole("button", { name: "Outside target" });
    fireEvent.focusOut(searchInput as HTMLElement, { relatedTarget: outsideButton });
    expect(onBlur).toHaveBeenCalledTimes(1);
  });

  it("makes read-only preview focusable and opens the search panel on Cmd+F", () => {
    render(
      <THEME_CONTEXT.Provider value={LIGHT_THEME}>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Mirrors PreviewBody's focusable read-only scroll region. */}
        <div aria-label="app.go" role="region" tabIndex={0}>
          <CodeMirrorSourceEditor
            ariaLabel="app.go"
            language="go"
            readOnly
            value={"package main\nfunc main() {}\n"}
          />
        </div>
      </THEME_CONTEXT.Provider>,
    );

    const content = document.querySelector<HTMLElement>(".cm-content");
    expect(content).not.toBeNull();
    expect(content?.getAttribute("tabindex")).toBe("0");

    // 即使焦点落在外层只读滚动 region 上，按 Cmd+F 也应打开 CodeMirror 内置搜索栏。
    const region = screen.getByRole("region", { name: "app.go" });
    region.focus();
    fireEvent.keyDown(region, { key: "f", metaKey: true });

    expect(document.querySelector(".cm-search")).not.toBeNull();
  });
});
