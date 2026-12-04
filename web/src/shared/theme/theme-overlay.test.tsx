// INPUT: 主题、动态偏好及浏览器媒体/Canvas 可用性。
// OUTPUT: 验证不必要的动画不启动，媒体离开主题时停止。
// POS: 装饰生命周期回归，不做像素验收。
import { act, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { THEME_CONTEXT, type Theme } from "./theme-context";
import { ThemeOverlay } from "./theme-overlay";
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("@/shared/lib/react/dom-hooks", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/shared/lib/react/dom-hooks")>(),
  usePrefersReducedMotion: () => motion.reduced,
}));
afterEach(() => { motion.reduced = false; vi.restoreAllMocks(); });
function Scene({ theme }: { theme: Theme }) {
  return <THEME_CONTEXT.Provider value={{ theme, setTheme: vi.fn() }}><ThemeOverlay /></THEME_CONTEXT.Provider>;
}
it("does not start decorative media or canvas for reduced motion", () => {
  motion.reduced = true;
  const view = render(<Scene theme="sunny" />);
  expect(view.container.querySelector("video")).toBeNull();
  view.rerender(<Scene theme="rain" />);
  expect(view.container.querySelector("canvas")).toBeNull();
  expect((view.container.firstElementChild as HTMLElement).style.animation).toBe("none");
});
it("keeps a rain theme usable when a Canvas context is unavailable", () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const raf = vi.spyOn(window, "requestAnimationFrame");
  const view = render(<Scene theme="rain" />);
  expect(view.container.querySelector("canvas")).not.toBeNull();
  expect(raf).not.toHaveBeenCalled();
});
it("stops the video when motion is reduced or the theme is left", () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const view = render(<Scene theme="sunny" />);
  expect(play).toHaveBeenCalledOnce();
  motion.reduced = true;
  view.rerender(<Scene theme="sunny" />);
  expect(pause).toHaveBeenCalledOnce();
  expect(view.container.querySelector("video")).toBeNull();
  motion.reduced = false;
  view.rerender(<Scene theme="sunny" />);
  expect(play).toHaveBeenCalledTimes(2);
  view.rerender(<Scene theme="dark" />);
  expect(pause).toHaveBeenCalledTimes(2);
});
it("pauses decorative media and canvas frames while the document is hidden", () => {
  let visibility: DocumentVisibilityState = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const view = render(<Scene theme="sunny" />);
  expect(play).toHaveBeenCalledOnce();
  visibility = "hidden";
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(pause).toHaveBeenCalled();
  visibility = "visible";
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(play).toHaveBeenCalledTimes(2);

  const context = { clearRect: vi.fn(), setTransform: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
  const raf = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
  const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  view.rerender(<Scene theme="rain" />);
  expect(raf).toHaveBeenCalledOnce();
  visibility = "hidden";
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(cancel).toHaveBeenCalled();
  expect(raf).toHaveBeenCalledOnce();
  visibility = "visible";
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(raf).toHaveBeenCalledTimes(2);
});

it("strokes each rain opacity batch once per frame instead of once per drop", () => {
  const strokes: number[] = [];
  const context = new Proxy({ strokes }, {
    get: (target, key) => key === "stroke" ? () => { strokes.push(1); } : (key in target ? (target as Record<string | symbol, unknown>)[key] : () => {}),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
  let frame: FrameRequestCallback | null = null;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { frame = callback; return 1; });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  // 所有雨滴从顶部开始，首帧不会落地生成水花。
  vi.spyOn(Math, "random").mockReturnValue(0);
  render(<Scene theme="rain" />);
  act(() => { frame?.(0); });
  // 3 层 × 4 个透明度档位；旧实现每滴一次（340 次）。
  expect(strokes).toHaveLength(12);
});

it("caps rain canvas DPR and releases backing buffer while hidden", () => {
  let visibility: DocumentVisibilityState = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(3);
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(1000);
  vi.spyOn(window, "innerHeight", "get").mockReturnValue(600);
  const context = { clearRect: vi.fn(), setTransform: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
  vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

  const view = render(<Scene theme="rain" />);
  const canvas = view.container.querySelector("canvas") as HTMLCanvasElement;
  expect(canvas.width).toBe(1500);
  expect(canvas.height).toBe(900);

  visibility = "hidden";
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(canvas.width).toBe(0);
  expect(canvas.height).toBe(0);

  visibility = "visible";
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(canvas.width).toBe(1500);
  expect(canvas.height).toBe(900);
});
