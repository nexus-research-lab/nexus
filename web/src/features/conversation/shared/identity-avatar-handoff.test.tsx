import { render, screen } from "@testing-library/react";
import { useRef } from "react";
import { expect, test } from "vitest";

import {
  useIdentityAvatarStaged,
  useStageIdentityAvatar,
} from "@/features/conversation/shared/identity-avatar-handoff";

function Hero({ conversationId }: { conversationId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useStageIdentityAvatar(conversationId, ref);
  return <div ref={ref} />;
}

function Header({ conversationId }: { conversationId: string }) {
  return <span>{useIdentityAvatarStaged(conversationId) ? "hidden" : "shown"}</span>;
}

test("header avatar yields only to the empty-state avatar of the same conversation", () => {
  const view = render(<><Hero conversationId="c1" /><Header conversationId="c1" /></>);
  expect(screen.getByText("hidden")).toBeTruthy();

  view.rerender(<><Hero conversationId="c1" /><Header conversationId="c2" /></>);
  expect(screen.getByText("shown")).toBeTruthy();

  view.rerender(<Header conversationId="c1" />);
  expect(screen.getByText("shown")).toBeTruthy();
});
