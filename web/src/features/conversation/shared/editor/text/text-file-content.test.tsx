// INPUT: 预览文件的 exact Agent、不同的全局选择与未知格式纯文本。
// OUTPUT: Markdown 图片跟随文件归属，未知文本保留空白且不被解释成 DOM。
// POS: Workspace 文本正文到共享 Markdown 能力注入的实际消费行为测试。

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";
import { THEME_CONTEXT } from "@/shared/theme/theme-context";
import { useAgentStore } from "@/store/agent";

import { LARGE_PLAIN_TEXT_VIRTUALIZE_CHARS } from "../workspace-file-preview-kind";
import { TextFileContent } from "./text-file-content";

const LIGHT_THEME = { setTheme: () => {}, theme: "light" as const };
const TEST_I18N = { locale: "en" as const, setLocale: () => {}, t: (key: string) => key };

afterEach(() => {
  cleanup();
  useAgentStore.setState({ current_agent_id: null });
});

it("previews images for the file Agent even when another Agent is selected", () => {
  useAgentStore.setState({ current_agent_id: "selected-agent" });
  const props = { content: "![Chart](images/chart.png)", fileName: "report.md", fileType: "markdown" as const, isLoading: false, isStreaming: false };
  const { rerender } = render(<TextFileContent {...props} agentId="file-agent" />);
  expect(screen.getByRole("img", { name: "Chart" }).getAttribute("src")).toContain("/agents/file-agent/workspace/download?");

  act(() => useAgentStore.setState({ current_agent_id: "another-selection" }));
  expect(screen.getByRole("img", { name: "Chart" }).getAttribute("src")).toContain("/agents/file-agent/workspace/download?");
  rerender(<TextFileContent {...props} agentId="new-file-agent" />);
  expect(screen.getByRole("img", { name: "Chart" }).getAttribute("src")).toContain("/agents/new-file-agent/workspace/download?");
});

it("virtualizes large plain-text files with CodeMirror instead of dumping into a raw <pre>", async () => {
  const smallRender = render(
    <I18N_CONTEXT.Provider value={TEST_I18N}>
      <THEME_CONTEXT.Provider value={LIGHT_THEME}>
        <TextFileContent
          agentId="file-agent"
          content="small note"
          fileName="notes.txt"
          fileType="text"
          isLoading={false}
          isStreaming={false}
        />
      </THEME_CONTEXT.Provider>
    </I18N_CONTEXT.Provider>,
  );
  expect(smallRender.container.querySelector("pre")?.textContent).toBe("small note");
  smallRender.unmount();

  const largeContent = "line of plain log text\n".repeat(
    Math.ceil(LARGE_PLAIN_TEXT_VIRTUALIZE_CHARS / 23) + 10,
  );
  const largeRender = render(
    <I18N_CONTEXT.Provider value={TEST_I18N}>
      <THEME_CONTEXT.Provider value={LIGHT_THEME}>
        <TextFileContent
          agentId="file-agent"
          content={largeContent}
          fileName="server.log"
          fileType="text"
          isLoading={false}
          isStreaming={false}
        />
      </THEME_CONTEXT.Provider>
    </I18N_CONTEXT.Provider>,
  );

  await waitFor(() => {
    expect(largeRender.container.querySelector(".cm-editor")).not.toBeNull();
  });
  expect(largeRender.container.querySelector("pre")).toBeNull();
});
