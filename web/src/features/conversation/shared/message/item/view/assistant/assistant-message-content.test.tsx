/**
 * INPUT: live DM 的过程区、final surface（Widget / 叙述）与运行中活动状态。
 * OUTPUT: 证明尾部活动行只有一个 owner，且始终位于整条回复最底部；计划清单固定在文字下方，活动行接在清单下面。
 * POS: AssistantMessageContent 编排回归；不 mock 过程组或内容渲染器。
 */
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { I18nProvider } from "@/shared/i18n/i18n-provider";
import type { ContentBlock } from "@/types/conversation/message/content";
import type { TodoItem } from "@/types/conversation/conversation";

import { AssistantMessageContent } from "./assistant-message-content";
import type {
  AssistantActivityState,
  AssistantFinalState,
  AssistantProcessState,
} from "./assistant-message-model";

const activity: AssistantActivityState = {
  emptyStreamStatus: null,
  label: null,
  showCursor: true,
  standalone: false,
  state: "thinking",
  toolUseSummary: null,
};

const directContent: ContentBlock[] = [
  { type: "thinking", thinking: "Check the SVG" },
  { type: "tool_use", id: "bash-a", name: "Bash", input: { command: "grep -c feather a.svg" } },
  { type: "tool_result", tool_use_id: "bash-a", content: "12" },
];

const process = {
  anchorRef: { current: null },
  expanded: false,
  projection: { content: [], streamingIndexes: new Set<number>() },
  summary: null,
  toggle: () => {},
  visible: false,
} as unknown as AssistantProcessState;

function renderContent(final: Partial<AssistantFinalState>, plan: TodoItem[] = []) {
  return render(
    <I18nProvider>
      <AssistantMessageContent
        activity={activity}
        direct={{ projection: { content: directContent, streamingIndexes: new Set() }, visible: true }}
        environment={{ mode: "dm_live", hiddenToolNames: [], canRespondToPermissions: false }}
        final={{
          content: null,
          isStreaming: false,
          mentions: [],
          streamingIndexes: new Set(),
          visible: false,
          ...final,
        }}
        permissions={{ all: [], matchedByToolUseId: new Map(), unmatched: [] }}
        process={process}
        plan={plan} showMaxTokensWarning={false} threadReferences={[]}
      />
    </I18nProvider>,
  );
}

function activityRows(container: HTMLElement): Element[] {
  return Array.from(container.querySelectorAll("[data-message-activity-icon]"));
}

describe("AssistantMessageContent tail activity", () => {

  it("moves the single activity row below final content that is not streaming text", () => {
    const { container } = renderContent({
      // 现场形态：final 里是仍在生成的 Widget 与一句已写完的叙述，二者都不处于流式正文。
      content: [{ type: "text", text: "校验干净。渲染羽翼版：" }],
      visible: true,
    });
    const rows = activityRows(container);
    expect(rows).toHaveLength(1);
    expect(rows[0].closest("[data-tool-run-id]")).toBeNull();
    const narrative = Array.from(container.querySelectorAll(".nexus-chat-final-content")).at(-1)!;
    expect(narrative.compareDocumentPosition(rows[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(narrative.contains(rows[0])).toBe(false);
  });

  it("keeps the single activity row below the plan checklist until the reply starts", () => {
    const { container, getByRole } = renderContent({}, [
      { content: "读取既有 HTML", status: "in_progress" },
      { content: "编写生成脚本", status: "pending" },
    ]);
    const rows = activityRows(container);
    expect(rows).toHaveLength(1);
    expect(rows[0].closest("[data-tool-run-id]")).toBeNull();
    const checklist = getByRole("list");
    expect(checklist.compareDocumentPosition(rows[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps reply text above the plan checklist and the activity row below it", () => {
    const { container, getByRole } = renderContent({
      content: [{ type: "text", text: "既有实现已读完，开始写生成脚本。" }],
      visible: true,
    }, [{ content: "编写生成脚本", status: "in_progress" }]);
    const checklist = getByRole("list");
    const narrative = Array.from(container.querySelectorAll(".nexus-chat-final-content")).at(-1)!;
    expect(narrative.compareDocumentPosition(checklist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const rows = activityRows(container);
    expect(rows).toHaveLength(1);
    expect(checklist.compareDocumentPosition(rows[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
