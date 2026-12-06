// INPUT: 一轮含思考、工具调用、自动审核与长期记忆系统事件、最终回复的对话，分别在开发态、后台线程与前厅呈现下渲染。
// OUTPUT: 前厅（主窗口、项目协调者）只留最终回复；后台线程不显示系统事件；开发态照常显示。
// POS: 前厅过程隐藏的渲染回归，不 mock 投影与内容渲染器。
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  ConversationPresentationContext,
  type ConversationPresentation,
} from "@/features/conversation/shared/conversation-presentation";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import type { Message } from "@/types/conversation/message/entity";

import { MessageItem } from "./message-item";

const ROUND_ID = "round-front-desk";
const SESSION_KEY = "agent:main:ws:dm:project-coordinator";

const messages = [
  {
    message_id: "user-1",
    session_key: SESSION_KEY,
    agent_id: "main",
    round_id: ROUND_ID,
    role: "user",
    content: "创建一个 HTML，内容是 SVG 鹈鹕骑自行车",
    timestamp: 1,
  },
  {
    message_id: "assistant-1",
    session_key: SESSION_KEY,
    agent_id: "main",
    round_id: ROUND_ID,
    role: "assistant",
    timestamp: 2,
    stream_status: "done",
    content: [
      { type: "thinking", thinking: "User said 继续 — proceed writing the HTML directly" },
      { type: "tool_use", id: "bash-1", name: "Bash", input: { command: "mkdir -p out", description: "Ensure output directory exists" } },
      { type: "tool_result", tool_use_id: "bash-1", content: "" },
      { type: "text", text: "写好了，文件在 out/pelican.html。" },
    ],
  },
  {
    message_id: "system-review-1",
    session_key: SESSION_KEY,
    agent_id: "main",
    round_id: ROUND_ID,
    role: "system",
    timestamp: 3,
    content: "已自动批准：在项目工作区内创建输出目录，风险很低。",
    metadata: { subtype: "permission_review" },
  },
  {
    message_id: "system-memory-1",
    session_key: SESSION_KEY,
    agent_id: "main",
    round_id: ROUND_ID,
    role: "system",
    timestamp: 4,
    content: "长期记忆已保存",
    metadata: { subtype: "memory_saved" },
  },
] as unknown as Message[];

function renderRound(presentation: ConversationPresentation, live = false) {
  return render(
    <I18nProvider>
      <ConversationPresentationContext.Provider value={presentation}>
        <MessageItem
          assistantContentMode={live ? "dm_live" : "dm_archived"}
          isLastRound
          isLoading={live}
          messages={messages}
          roundId={ROUND_ID}
        />
      </ConversationPresentationContext.Provider>
    </I18nProvider>,
  );
}

describe("main-agent resident conversation presentation", () => {
  it("shows only the final reply when a front desk hides its process", () => {
    const text = renderRound({ personal: false, hideProcess: true }).container.textContent ?? "";

    expect(text).toContain("写好了，文件在 out/pelican.html。");
    expect(text).not.toContain("已自动批准");
    expect(text).not.toContain("长期记忆已保存");
    expect(text).not.toContain("proceed writing the HTML");
    expect(text).not.toContain("Ensure output directory exists");
  });

  it("keeps thinking and system events out of a live front-desk round", () => {
    const text = renderRound({ personal: false, hideProcess: true }, true).container.textContent ?? "";

    expect(text).not.toContain("已自动批准");
    expect(text).not.toContain("长期记忆已保存");
    expect(text).not.toContain("proceed writing the HTML");
  });

  it("drops system events in a background thread", () => {
    const text = renderRound({ personal: false, hideSystemEvents: true }).container.textContent ?? "";

    expect(text).toContain("写好了，文件在 out/pelican.html。");
    expect(text).not.toContain("已自动批准");
    expect(text).not.toContain("长期记忆已保存");
  });

  it("keeps system events in the developer presentation", () => {
    const text = renderRound({ personal: false }).container.textContent ?? "";

    expect(text).toContain("写好了，文件在 out/pelican.html。");
    expect(text).toContain("长期记忆已保存");
  });
});
