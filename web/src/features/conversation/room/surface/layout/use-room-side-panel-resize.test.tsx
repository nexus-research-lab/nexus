// INPUT: 现有右栏宽度偏好、CSS 限制和受控容器/视口变化。
// OUTPUT: 键盘从有效宽度调整、范围变化与测量监听释放回归。
// POS: 右栏几何适配的 DOM 功能测试；使用给定尺寸，不做视觉验证。

import { act, fireEvent, render as renderDom, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { I18N_CONTEXT } from "@/shared/i18n/i18n-context";

import { PanelResizeHandle } from "@/shared/ui/layout/panel-resize-handle";

import {
  getRoomSidePanelRenderedWidth,
  getRoomSidePanelWidthRange,
  getRoomSidePanelWidthStyle,
  type RoomSidePanelKind,
} from "./room-side-panel-width";
import { RoomSidePanelContainer } from "./room-side-panel-container";
import { useRoomSidePanelResize } from "./use-room-side-panel-resize";
import { shouldAutoCollapseWidePanel } from "./use-room-surface-layout-controller";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function render(children: ReactNode) {
  const wrapper = ({ children }: { children: ReactNode }) => <I18N_CONTEXT.Provider value={{
    locale: "en", setLocale: vi.fn(), t: (key, params) => key === "common.panel_width_pixels" ? `${params?.width} pixels wide` : key,
  }}>{children}</I18N_CONTEXT.Provider>;
  return renderDom(children, { wrapper });
}

it("retains the original CSS bounds and projects the effective resize range", () => {
  expect(getRoomSidePanelWidthStyle("thread")).toEqual({ minWidth: "360px", maxWidth: "560px" });
  expect(getRoomSidePanelWidthStyle("auxiliary")).toEqual({ minWidth: "min(520px, 40%)", maxWidth: "min(860px, 56%)" });
  expect(getRoomSidePanelWidthRange("thread", 56, 1600)).toEqual({ min: 480, max: 560, value: 560 });
  expect(getRoomSidePanelWidthRange("auxiliary", 56, 1000)).toEqual({ min: 400, max: 560, value: 560 });
  expect(getRoomSidePanelWidthRange("auxiliary", 56, 1600)).toEqual({ min: 520, max: 860, value: 860 });
  expect(getRoomSidePanelWidthRange("thread", 56, 600)).toEqual({ min: 360, max: 360, value: 360 });
  expect(getRoomSidePanelWidthRange("auxiliary", 56, 0)).toBeNull();
});

it("keeps the auxiliary separator draggable when an expanded sidebar narrows the split container", () => {
  // 1280px 窗口展开主侧栏后，分栏容器约 870px；旧的视口限宽会让 min 与 max 同为 520px。
  const range = getRoomSidePanelWidthRange("auxiliary", 56, 870);
  expect(range?.min).toBeCloseTo(348);
  expect(range?.max).toBeCloseTo(487.2);
  expect(range!.max - range!.min).toBeGreaterThan(100);
});

it("moves immediately from a CSS-capped width and updates geometry without rewriting the saved preference", async () => {
  let containerWidth = 1600;
  let notifyResize = () => {};
  const disconnect = vi.fn();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width: containerWidth } as DOMRect));
  vi.stubGlobal("innerWidth", 1600);
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { notifyResize = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const changed = vi.fn();
  function Harness({ kind }: { kind: RoomSidePanelKind }) {
    const [percent, setPercent] = useState(56);
    const resize = useRoomSidePanelResize(kind, percent, (next) => { changed(next); setPercent(next); });
    return <div>
      <PanelResizeHandle ariaLabel="Details" controls={resize.panelId} control={resize.control} onResizeStart={vi.fn()} />
      <section id={resize.panelId} ref={resize.panelRef} style={{ width: `${percent}%`, ...resize.widthStyle }} />
    </div>;
  }
  const user = userEvent.setup();
  const { rerender, unmount } = render(<Harness kind="thread" />);
  const handle = screen.getByRole("separator");
  const panel = document.getElementById(handle.getAttribute("aria-controls")!);
  expect(panel).not.toBeNull();
  expect(handle.getAttribute("aria-valuenow")).toBe("560");
  await user.tab();
  await user.keyboard("{ArrowRight}");
  expect(changed).toHaveBeenLastCalledWith(34);
  expect(panel?.style.width).toBe("34%");
  expect(handle.getAttribute("aria-valuenow")).toBe("544");
  await user.keyboard("{Home}{End}");
  expect(changed.mock.calls.map(([value]) => value)).toEqual([34, 30, 35]);

  containerWidth = 1200;
  act(() => notifyResize());
  expect(handle.getAttribute("aria-valuenow")).toBe("420");
  expect(changed).toHaveBeenCalledTimes(3);
  rerender(<Harness kind="auxiliary" />);
  expect(handle.getAttribute("aria-valuenow")).toBe("480");
  containerWidth = 1000;
  fireEvent(window, new Event("resize"));
  expect(handle.getAttribute("aria-valuemin")).toBe("400");
  expect(handle.getAttribute("aria-valuemax")).toBe("560");
  expect(changed).toHaveBeenCalledTimes(3);

  containerWidth = 0;
  act(() => notifyResize());
  expect(handle.getAttribute("aria-disabled")).toBe("true");
  unmount();
  expect(disconnect).toHaveBeenCalledOnce();
  act(() => notifyResize());
  fireEvent(window, new Event("resize"));
  expect(changed).toHaveBeenCalledTimes(3);
});

it("drags within the CSS-effective range so dragging back never crosses a hidden dead zone", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ right: 1000, width: 1000 } as DOMRect));
  const changed = vi.fn();
  function Harness() {
    const [percent, setPercent] = useState(56);
    const resize = useRoomSidePanelResize("auxiliary", percent, (next) => { changed(next); setPercent(next); });
    return <div>
      <PanelResizeHandle ariaLabel="Details" controls={resize.panelId} control={resize.control} onResizeStart={resize.startDragging} />
      <section id={resize.panelId} ref={resize.panelRef} style={{ width: `${percent}%`, ...resize.widthStyle }} />
    </div>;
  }
  render(<Harness />);
  const handle = screen.getByRole("separator");
  fireEvent.mouseDown(handle, { button: 0 });
  expect(document.documentElement.getAttribute("data-resize-cursor")).toBe("col-resize");
  // 1000px 容器的 CSS 下限是 min(520px, 40%) = 400px；越过它也只记 40%，不再滑到 30%。
  fireEvent.mouseMove(window, { buttons: 1, clientX: 900 });
  expect(changed).toHaveBeenLastCalledWith(40);
  fireEvent.mouseMove(window, { buttons: 1, clientX: 550 });
  expect(changed).toHaveBeenLastCalledWith(45);
  fireEvent.mouseMove(window, { buttons: 1, clientX: 0 });
  expect(changed.mock.lastCall?.[0]).toBeCloseTo(56);
  fireEvent.blur(window);
  expect(document.documentElement.hasAttribute("data-resize-cursor")).toBe(false);
  fireEvent.mouseMove(window, { buttons: 1, clientX: 600 });
  expect(changed).toHaveBeenCalledTimes(3);
});

it("shows the separator whenever its inline panel is shown, and hides both together for wide-only panels", () => {
  // 右栏只在 559px 以下转为 compact；分隔条若自带 lg 断点，560–1023px 会出现有面板却无法拖动/悬停的区间。
  const { rerender } = render(<RoomSidePanelContainer kind="auxiliary" onSidePanelWidthChange={vi.fn()} sidePanelWidthPercent={56}>panel</RoomSidePanelContainer>);
  const handle = screen.getByRole("separator");
  expect(handle.className).not.toMatch(/\bhidden\b|lg:/);
  rerender(<RoomSidePanelContainer kind="thread" onSidePanelWidthChange={vi.fn()} sidePanelWidthPercent={56} wideOnly>panel</RoomSidePanelContainer>);
  expect(screen.getByRole("separator").className).toMatch(/\bhidden lg:block\b/);
  expect(document.getElementById(screen.getByRole("separator").getAttribute("aria-controls")!)?.className).toMatch(/\bhidden lg:flex\b/);
});

it("auto-collapses the wide panel with a restore hysteresis band instead of toggling at one pixel", () => {
  // 1280px 视口 + 264px 宽侧栏：展开态分栏容器 952px。默认 56% 右栏约 533px，聊天栏约 419px < 440 -> 收起。
  const base = { rightPanelKind: "auxiliary" as const, viewportWidth: 1280, widePanelWidth: 264 };
  expect(shouldAutoCollapseWidePanel({ ...base, isCurrentlyCollapsed: false, widthPercent: 56 })).toBe(true);
  expect(shouldAutoCollapseWidePanel({ ...base, isCurrentlyCollapsed: true, widthPercent: 56 })).toBe(true);

  // 聊天栏 452px 落在 [440, 464) 滞回带：展开态不收起，收起态也不恢复。
  const bandPercent = (952 - 452) / 952 * 100;
  expect(shouldAutoCollapseWidePanel({ ...base, isCurrentlyCollapsed: false, widthPercent: bandPercent })).toBe(false);
  expect(shouldAutoCollapseWidePanel({ ...base, isCurrentlyCollapsed: true, widthPercent: bandPercent })).toBe(true);

  // 收起后把右栏拖窄到展开态也放得下（聊天栏 ≥ 464px），松手即可恢复，不会被卡在收起态。
  expect(shouldAutoCollapseWidePanel({ ...base, isCurrentlyCollapsed: true, widthPercent: 30 })).toBe(false);
});

it("measures the expanded workbench by its rendered 72% width rather than the 56% drag ceiling", () => {
  // 1440px 视口：展开态容器 1112px，72% 渲染约 800px，聊天栏只剩约 312px，必须收起。
  expect(shouldAutoCollapseWidePanel({
    isCurrentlyCollapsed: false,
    rightPanelKind: "auxiliary-expanded",
    viewportWidth: 1440,
    widePanelWidth: 264,
    widthPercent: 72,
  })).toBe(true);
  expect(getRoomSidePanelRenderedWidth("auxiliary-expanded", 72, 1112)).toBeCloseTo(800.64);
});

it("reports active resizing state on mousedown/mouseup so auto-collapse waits until drag completes", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ right: 1000, width: 1000 } as DOMRect));
  const onResizingChange = vi.fn();
  render(
    <RoomSidePanelContainer
      kind="auxiliary"
      onResizingChange={onResizingChange}
      onSidePanelWidthChange={vi.fn()}
      sidePanelWidthPercent={45}
    >
      panel
    </RoomSidePanelContainer>,
  );

  const handle = screen.getByRole("separator");
  onResizingChange.mockClear();
  fireEvent.mouseDown(handle, { button: 0 });
  expect(onResizingChange).toHaveBeenLastCalledWith(true);

  fireEvent.mouseUp(window, { buttons: 0 });
  expect(onResizingChange).toHaveBeenLastCalledWith(false);
});
