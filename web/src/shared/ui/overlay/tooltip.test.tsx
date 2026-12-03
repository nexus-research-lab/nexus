// INPUT: Tooltip 文案、触发器以及用户的焦点、悬停、键盘和指针事件。
// OUTPUT: 证明共享 Tooltip 的延迟、ARIA 关联、关闭行为和语义层级合同。
// POS: Tooltip primitive DOM 行为测试；锚点坐标数学由 overlay model 合同测试负责。

import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NATIVE_SURFACE_DATA_ATTRIBUTES } from "@/shared/ui/overlay/overlay-contract";
import { UiTooltip } from "@/shared/ui/overlay/tooltip";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function rect(top: number, left: number, width: number, height: number): DOMRect {
  return { bottom: top + height, height, left, right: left + width, top, width, x: left, y: top, toJSON: () => ({}) };
}

describe("UiTooltip", () => {
  it("skips repeated visible text but reveals clipped text", () => {
    render(<UiTooltip label="子智能体"><button type="button">子智能体</button></UiTooltip>);
    const trigger = screen.getByRole("button");
    act(() => trigger.focus());
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => trigger.blur());
    Object.defineProperties(trigger, { clientWidth: { value: 40 }, scrollWidth: { value: 80 } });
    act(() => trigger.focus());
    expect(screen.getByRole("tooltip").textContent).toBe("子智能体");
  });

  it("flips auto placement away from a native surface drawn above the DOM", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(28);
    render(
      <>
        <UiTooltip label="复制链接"><button type="button">复制</button></UiTooltip>
        <div data-testid="native" {...NATIVE_SURFACE_DATA_ATTRIBUTES} />
      </>,
    );
    const trigger = screen.getByRole("button");
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(rect(100, 100, 30, 20));
    vi.spyOn(screen.getByTestId("native"), "getBoundingClientRect").mockReturnValue(rect(130, 0, 800, 500));
    Object.defineProperty(trigger, "textContent", { value: "" });
    act(() => trigger.focus());
    expect(screen.getByRole("tooltip").getAttribute("data-placement")).toBe("top");
  });
});
