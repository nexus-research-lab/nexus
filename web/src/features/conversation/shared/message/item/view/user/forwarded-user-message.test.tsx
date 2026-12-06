// INPUT: 协调者交给线程的输入行（附用户原话 / 用户从任务列表直开 / 没有原话 / 线程之间的消息）。
// OUTPUT: 附了原话的行显示为用户本人的只读气泡，转发的标出来源；协调者的补充不显示，只有线程之间的消息画分隔条。
// POS: 线程时间线里用户原话转发的展示回归。
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { ConversationPresentationContext } from "@/features/conversation/shared/conversation-presentation";
import { I18nProvider } from "@/shared/i18n/i18n-provider";
import type { ThreadScope } from "@/types/conversation/conversation";
import type { UserMessage } from "@/types/conversation/message/entity";

import { MessageUserSection } from "./message-user-section";

function coordinatorMessage(metadata: Record<string, unknown>): UserMessage {
  return {
    message_id: "msg_user_inbox_1",
    session_key: "agent:main:ws:dm:tconv_1",
    agent_id: "main",
    round_id: "round-1",
    role: "user",
    content: "<coordinator-message>…</coordinator-message>",
    timestamp: Date.UTC(2026, 11, 5, 6, 21),
    is_synthetic: true,
    metadata: { input_kind: "coordinator_message", thread_id: "thr_1", thread_title: "画秦始皇", ...metadata },
  };
}

function renderInThread(
  message: UserMessage,
  personal: boolean,
  onEditUserMessage?: (id: string, content: string) => void,
  threadScope?: ThreadScope,
) {
  return render(
    <I18nProvider>
      <ConversationPresentationContext.Provider value={{ personal, threadScope }}>
        <MessageUserSection compact={false} message={message} onEditUserMessage={onEditUserMessage} />
      </ConversationPresentationContext.Provider>
    </I18nProvider>,
  );
}

it("shows forwarded user words as read-only user bubbles labeled with where they came from", () => {
  const onEdit = vi.fn();
  renderInThread(coordinatorMessage({
    coordinator_note: "在火车版基础上再套一层",
    cited_user_messages: JSON.stringify(["那再加一个秦始皇骑火车骑火车", "要双层"]),
  }), true, onEdit);

  expect(screen.getByText("那再加一个秦始皇骑火车骑火车")).toBeTruthy();
  expect(screen.getByText("要双层")).toBeTruthy();
  // 协调者的转述不再作为分隔条摘要出现在时间线上。
  expect(screen.queryByRole("note")).toBeNull();
  expect(screen.queryByText("在火车版基础上再套一层")).toBeNull();
  // 只标一次来源，且转发的原话不能编辑或重跑。
  expect(screen.getAllByText("Forwarded from main chat")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Edit message" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Run again" })).toBeNull();
  expect(screen.getAllByRole("button", { name: "Copy message" })).toHaveLength(2);
});

it("labels forwarded words from a project coordinator as project chat without revealing the coordinator note", async () => {
  // 项目线程与主窗口线程同用个人助理呈现，来源按线程作用域区分。
  renderInThread(coordinatorMessage({
    coordinator_note: "只改上下文面板",
    cited_user_messages: JSON.stringify(["这部分去掉吧"]),
    thread_start: "true",
  }), true, undefined, { kind: "project", projectId: "proj_1" });
  expect(screen.getByText("这部分去掉吧")).toBeTruthy();
  fireEvent.mouseEnter(screen.getByText("Forwarded from project chat"));
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(screen.queryByText(/只改上下文面板/)).toBeNull();
});

it("shows a task the user opened from the task list as their own message without a forwarded label", () => {
  renderInThread(coordinatorMessage({
    coordinator_note: "整理今天日程",
    cited_user_messages: JSON.stringify(["整理今天日程"]),
    thread_start: "true",
    thread_by_user: "true",
  }), true);
  expect(screen.getByText("整理今天日程")).toBeTruthy();
  expect(screen.queryByText("Forwarded from main chat")).toBeNull();
});

it("hides coordinator notes without user words and keeps the divider for messages between threads", () => {
  const { container, unmount } = renderInThread(coordinatorMessage({ coordinator_note: "顺便看下日志" }), true);
  expect(container.textContent).toBe("");
  unmount();

  renderInThread(coordinatorMessage({
    coordinator_note: "我这边改了接口",
    from_thread_id: "thr_2",
    from_thread_title: "改接口",
    cited_user_messages: JSON.stringify(["不该出现"]),
  }), true);
  expect(screen.getByRole("note").textContent).toContain("Thread message");
  expect(screen.getByRole("note").textContent).toContain("我这边改了接口");
  expect(screen.queryByText("不该出现")).toBeNull();
});
