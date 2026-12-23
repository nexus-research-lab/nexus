import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { I18nProvider } from "@/shared/i18n/i18n-provider";
import type { PendingPermission } from "@/types/conversation/interaction/permission";
import type { ToolResultContent, ToolUseContent } from "@/types/conversation/message/content";

import { ContentToolBlock } from "./content-tool-block";
import type { UnresolvedToolStatus } from "./content-renderer-contract";
import { projectStructuredContent } from "./content-renderer-model";

vi.mock("@/shared/theme/theme-context", () => ({
  useTheme: () => ({ theme: "light" }),
}));

const widget: ToolUseContent = {
  type: "tool_use",
  id: "summary-widget",
  name: "show_widget",
  input: { title: "Interactive summary", widget_code: "<p>Summary</p>" },
};

function renderableWidget(
  unresolvedToolStatus?: UnresolvedToolStatus,
  result?: ToolResultContent,
  pendingPermission?: PendingPermission,
) {
  return (
    <I18nProvider>
      <ContentToolBlock
        block={widget}
        context={{
          canRespondToPermissions: false,
          pendingPermission,
          projection: projectStructuredContent(result ? [widget, result] : [widget]),
          unresolvedToolStatus,
        }}
      />
    </I18nProvider>
  );
}

it.each([
  ["stopped", "Stopped"],
  ["round_failed", "Round failed"],
  ["no_result", "No tool result received"],
] as const)("replaces the widget preview when its round ends with %s", (status, label) => {
  const { rerender } = render(renderableWidget());
  expect(screen.getByTitle("Interactive summary")).toBeTruthy();

  rerender(renderableWidget(status));
  expect(screen.queryByTitle("Interactive summary")).toBeNull();
  expect(screen.getByText(label)).toBeTruthy();
});

it("replaces a stale approval with the stopped widget status", () => {
  const permission: PendingPermission = {
    request_id: "approve-widget",
    tool_name: widget.name,
    tool_input: widget.input,
    tool_use_id: widget.id,
  };
  const { rerender } = render(renderableWidget(undefined, undefined, permission));
  expect(screen.getByText("Waiting for approval")).toBeTruthy();
  expect(screen.queryByTitle("Interactive summary")).toBeNull();

  rerender(renderableWidget("stopped", undefined, permission));
  expect(screen.queryByText("Waiting for approval")).toBeNull();
  expect(screen.getByText("Stopped")).toBeTruthy();
});

it("shows the returned widget after its round stops", () => {
  render(renderableWidget("stopped", {
    type: "tool_result",
    tool_use_id: widget.id,
    content: "Widget delivered",
  }));

  expect(screen.getByTitle("Interactive summary")).toBeTruthy();
  expect(screen.queryByText("Stopped")).toBeNull();
});

it("shows an interrupted widget receipt even when its round failed", () => {
  render(renderableWidget("round_failed", {
    type: "tool_result",
    tool_use_id: widget.id,
    content: "Interrupted by user",
    is_error: true,
  }));

  expect(screen.queryByTitle("Interactive summary")).toBeNull();
  expect(screen.getByText("Stopped")).toBeTruthy();
});
