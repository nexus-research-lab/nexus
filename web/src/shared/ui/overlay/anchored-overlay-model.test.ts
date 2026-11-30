// INPUT: 模拟锚点矩形与视口尺寸。
// OUTPUT: 验证右侧锚定浮层贴右、底边对齐锚点并在右侧不足时翻到左侧。
// POS: anchored-overlay-model 几何行为测试。

import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveAnchoredOverlayPosition } from "./anchored-overlay-model";

function anchorAt(rect: Partial<DOMRect>): HTMLElement {
  const anchor = document.createElement("button");
  vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue({
    bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0, x: 0, y: 0, toJSON: () => ({}), ...rect,
  } as DOMRect);
  return anchor;
}

describe("resolveAnchoredOverlayPosition right placement", () => {
  afterEach(() => vi.restoreAllMocks());

  it("opens beside the anchor with its bottom edge aligned to the anchor", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1280);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    const position = resolveAnchoredOverlayPosition({
      anchor: anchorAt({ left: 10, right: 46, top: 752, bottom: 788 }),
      estimatedHeight: 260, maxHeight: 320, minHeight: 36, minWidth: 240, placement: "right",
    });
    expect(position).toMatchObject({ left: 52, bottom: 12, width: 240, maxHeight: 260 });
  });

  it("flips to the left side when the viewport has no room on the right", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(400);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    const position = resolveAnchoredOverlayPosition({
      anchor: anchorAt({ left: 300, right: 336, top: 700, bottom: 736 }),
      estimatedHeight: 200, maxHeight: 320, minHeight: 36, minWidth: 240, placement: "right",
    });
    expect(position.left).toBe(54);
    expect(position.bottom).toBe(64);
  });
});
