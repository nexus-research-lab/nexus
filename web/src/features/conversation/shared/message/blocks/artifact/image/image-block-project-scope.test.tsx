// INPUT: 项目页里引用工作目录图片的图片内容块。
// OUTPUT: 图片从项目工作目录预览接口取图，点开交给项目文件面。
// POS: 图片内容块按当前文件作用域取图的回归（项目页不能读主智能体 workspace）。
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { WorkspaceFileScopeProvider } from "@/hooks/agent/workspace-file-scope";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import { resetWorkspaceFilesOwnerScope } from "@/store/workspace-files";

import { ImageBlock } from "./image-block";

afterEach(() => resetWorkspaceFilesOwnerScope());

it("loads a work-dir image from the project preview API inside a project", async () => {
  const user = userEvent.setup();
  const openFile = vi.fn();
  render(
    <I18nProvider>
      <WorkspaceFileScopeProvider scope={{ kind: "project", projectId: "proj_demo", workDir: "/Users/demo/Projects/nexus" }}>
        <ImageBlock
          block={{ alt: "chart", path: "output/chart.png", type: "image" }}
          onOpenWorkspaceFile={openFile}
          workspaceAgentId="nexus"
        />
      </WorkspaceFileScopeProvider>
    </I18nProvider>,
  );

  const image = screen.getByRole("img", { name: "chart" });
  expect(image.getAttribute("src")).toContain("/projects/proj_demo/files/download?path=output%2Fchart.png");
  expect(image.getAttribute("src")).not.toContain("/agents/");
  await user.click(screen.getByRole("button", { name: "chart" }));
  expect(openFile).toHaveBeenCalledWith("output/chart.png", "nexus");
});
