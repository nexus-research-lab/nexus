import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import {
  useConversationHasContent,
  useReportConversationContent,
} from "@/features/conversation/shared/identity-avatar-handoff";

function Panel({ conversationId, hasContent }: { conversationId: string; hasContent: boolean | null }) {
  useReportConversationContent(conversationId, hasContent);
  return null;
}

function Header({ conversationId }: { conversationId: string }) {
  return <span>{useConversationHasContent(conversationId) ? "shown" : "hidden"}</span>;
}

test("header avatar waits for confirmed content and remembers it across switches", () => {
  const view = render(<><Panel conversationId="a" hasContent={null} /><Header conversationId="a" /></>);
  // 加载中不显示，避免切换会话时先闪后收。
  expect(screen.getByText("hidden")).toBeTruthy();

  view.rerender(<><Panel conversationId="a" hasContent={false} /><Header conversationId="a" /></>);
  expect(screen.getByText("hidden")).toBeTruthy();

  view.rerender(<><Panel conversationId="a" hasContent /><Header conversationId="a" /></>);
  expect(screen.getByText("shown")).toBeTruthy();

  view.rerender(<><Panel conversationId="b" hasContent={null} /><Header conversationId="b" /></>);
  expect(screen.getByText("hidden")).toBeTruthy();

  // 切回已确认有内容的会话时，即使面板仍在加载，头像也立即在位。
  view.rerender(<><Panel conversationId="a" hasContent={null} /><Header conversationId="a" /></>);
  expect(screen.getByText("shown")).toBeTruthy();
});
