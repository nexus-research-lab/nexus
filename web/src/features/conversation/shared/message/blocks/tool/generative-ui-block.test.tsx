// INPUT: An isolated widget reporting failure and explicit user retry; workspace image references inside an Agent or project scope.
// OUTPUT: Retry creates a fresh iframe instead of replaying the failed final HTML cache.
// POS: Generative UI recovery regression without browser or network access.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceFileScopeProvider } from "@/hooks/agent/workspace-file-scope";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import { GenerativeUIBlock } from "./generative-ui-block";
import { materializeWorkspaceImages } from "./generative-ui-workspace-images";
import { GENERATIVE_UI_ERROR_MESSAGE, GENERATIVE_UI_MESSAGE_SOURCE } from "./generative-ui-document";
vi.mock("@/shared/theme/theme-context", () => ({ useTheme: () => ({ theme: "light" }) }));
afterEach(() => vi.restoreAllMocks());

it("materializes host workspace image references without granting iframe same-origin access", async () => {
  const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:nexus-preview");
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("image"));
  const html = await materializeWorkspaceImages(
    '<img src="nexus://workspace/.cloud-photo/preview.jpg">',
    "photo-agent",
    new Map(),
    (agentId, path) => `/agents/${agentId}/workspace/download?path=${encodeURIComponent(path)}`,
  );
  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringContaining("/agents/photo-agent/workspace/download?"),
    expect.objectContaining({ credentials: "include" }),
  );
  expect(html).toContain('src="blob:nexus-preview"');
  createObjectURL.mockRestore();
  fetchMock.mockRestore();
});

it("never creates a Blob URL for an image that resolves after the block unmounts", async () => {
  const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:late");
  const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  let respond!: (response: Response) => void;
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise((resolve) => { respond = resolve; }));
  const view = render(<I18nProvider><GenerativeUIBlock complete workspaceAgentId="agent" toolUse={{ type: "tool_use", id: "widget", name: "show_widget", input: { widget_code: '<img src="nexus://workspace/chart.png">' } }} /></I18nProvider>);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(fetchMock).toHaveBeenCalledOnce();
  view.unmount();
  await act(async () => { respond(new Response("image")); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(createObjectURL).not.toHaveBeenCalled();
  expect(revokeObjectURL).not.toHaveBeenCalled();
  createObjectURL.mockRestore();
  revokeObjectURL.mockRestore();
  fetchMock.mockRestore();
});

it("loads workspace image references from the project work dir inside a project", async () => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:project");
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("image"));
  render(
    <I18nProvider>
      <WorkspaceFileScopeProvider scope={{ kind: "project", projectId: "proj_demo" }}>
        <GenerativeUIBlock complete workspaceAgentId="nexus" toolUse={{ type: "tool_use", id: "widget", name: "show_widget", input: { widget_code: '<img src="nexus://workspace/output/chart.png">' } }} />
      </WorkspaceFileScopeProvider>
    </I18nProvider>,
  );
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringContaining("/projects/proj_demo/files/download?path=output%2Fchart.png"),
    expect.objectContaining({ credentials: "include" }),
  );
});

it("does not reuse one Agent's workspace image for another Agent with the same path", async () => {
  const createObjectURL = vi.spyOn(URL, "createObjectURL")
    .mockReturnValueOnce("blob:first")
    .mockReturnValueOnce("blob:second");
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("image"));
  const cache = new Map<string, string>();
  const preview = (agentId: string, path: string) => `/agents/${agentId}/${path}`;
  const html = '<img src="nexus://workspace/chart.png">';
  expect(await materializeWorkspaceImages(html, "first", cache, preview)).toContain("blob:first");
  expect(await materializeWorkspaceImages(html, "second", cache, preview)).toContain("blob:second");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  createObjectURL.mockRestore();
  fetchMock.mockRestore();
});

it("replaces the failed iframe on retry and rejects messages from its old window", async () => {
  const { container } = render(<I18nProvider><GenerativeUIBlock complete toolUse={{ type: "tool_use", id: "widget", name: "show_widget", input: { widget_code: "<p>Hello</p>" } }} /></I18nProvider>);
  const frame = container.querySelector("iframe")!;
  const source = frame.contentWindow;
  const fail = () => window.dispatchEvent(new MessageEvent("message", { source, data: { source: GENERATIVE_UI_MESSAGE_SOURCE, type: GENERATIVE_UI_ERROR_MESSAGE, message: "Failed" } }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  act(fail);
  expect(container.querySelector('[data-generative-ui-status="error"]')).toBeTruthy();
  expect(container.querySelector("[data-generative-ui-error-overlay]")).toBeTruthy();
  expect(container.querySelectorAll("iframe")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: /Display again|重新显示|重试/i }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.querySelector("iframe")).not.toBe(frame);
  expect(container.querySelector("iframe")?.getAttribute("sandbox")).toBe("allow-scripts");
  act(fail);
  expect(container.querySelector('[data-generative-ui-status="loading"]')).toBeTruthy();
});

it("keeps the streaming placeholder at the iframe initial height", () => {
  const { container } = render(
    <I18nProvider>
      <GenerativeUIBlock
        complete={false}
        toolUse={{ type: "tool_use", id: "widget", name: "show_widget", input: {} }}
      />
    </I18nProvider>,
  );

  const placeholder = Array.from(container.querySelectorAll("span[aria-hidden='true']"))
    .find((element) => element.className.includes("w-full")) as HTMLElement | undefined;
  expect(placeholder?.style.height).toBe("320px");
});

it("keeps a missing widget error in the reserved content slot", () => {
  const { container } = render(
    <I18nProvider>
      <GenerativeUIBlock
        complete
        toolUse={{ type: "tool_use", id: "widget", name: "show_widget", input: {} }}
      />
    </I18nProvider>,
  );

  const errorSurface = container.querySelector("[data-generative-ui-error-overlay]") as HTMLElement | null;
  expect(errorSurface?.style.height).toBe("320px");
  expect(errorSurface?.textContent).toContain("No interactive content to display");
});
