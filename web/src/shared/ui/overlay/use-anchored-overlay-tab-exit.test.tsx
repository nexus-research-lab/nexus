// INPUT: 由真实触发器打开的锚定浮层，以及浮层之后的下一个表单控件。
// OUTPUT: 边界 Tab 关闭浮层并续接下一个控件；内部 Tab 保持原生顺序；任意范围在首个 Tab 即退出。
// POS: 共享 Tab 退出协议的行为回归，替代各浮层复制的 keydown effect。
import { fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAnchoredOverlayTabExit } from "./use-anchored-overlay-tab-exit";

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{} as DOMRect] as unknown as DOMRectList);
});
afterEach(() => vi.restoreAllMocks());

function Harness({ scope }: { scope?: "anywhere" | "boundary" }) {
  const [open, setOpen] = useState(true);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  useAnchoredOverlayTabExit({ active: open, anchorRef, onClose: () => setOpen(false), overlayRef, scope });
  return <>
    <button ref={anchorRef} type="button">Trigger</button>
    <button type="button">Next field</button>
    {open ? <div data-testid="overlay" ref={overlayRef} tabIndex={-1}>
      <button type="button">First</button>
      <button type="button">Last</button>
    </div> : null}
  </>;
}

it("exits at the last control and continues with the field after the trigger", () => {
  render(<Harness />);
  screen.getByRole("button", { name: "First" }).focus();
  expect(fireEvent.keyDown(document.activeElement!, { key: "Tab" })).toBe(true);
  expect(screen.queryByTestId("overlay")).not.toBeNull();

  screen.getByRole("button", { name: "Last" }).focus();
  expect(fireEvent.keyDown(document.activeElement!, { key: "Tab" })).toBe(false);
  expect(screen.queryByTestId("overlay")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Next field" }));
});

it("returns to the trigger side when leaving backwards and ignores IME composition", () => {
  render(<Harness />);
  screen.getByRole("button", { name: "First" }).focus();
  fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true, isComposing: true });
  expect(screen.queryByTestId("overlay")).not.toBeNull();
  fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
  expect(screen.queryByTestId("overlay")).toBeNull();
  expect(document.activeElement?.textContent).not.toBe("First");
});

it("lets read-only details exit from anywhere", () => {
  render(<Harness scope="anywhere" />);
  screen.getByRole("button", { name: "First" }).focus();
  fireEvent.keyDown(document.activeElement!, { key: "Tab" });
  expect(screen.queryByTestId("overlay")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Next field" }));
});
