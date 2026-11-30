// INPUT: Humation 素材已就绪或仍在加载时的新建 Agent 入口。
// OUTPUT: 已就绪时同一次点击直接打开；加载中先暴露忙碌，到达后打开；关闭或卸载后的迟到结果不打开。
// POS: 联系人页新建弹窗打开事务的行为回归。
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const humation = vi.hoisted(() => ({
  loaded: null as null | { getRandomHumationAvatar: () => string },
  resolve: null as null | ((module: { getRandomHumationAvatar: () => string }) => void),
}));
vi.mock("@/shared/lib/humation/humation-avatar-loader", () => ({
  getLoadedHumationAvatars: () => humation.loaded,
  loadHumationAvatars: () => new Promise((resolve) => { humation.resolve = resolve; }),
}));
vi.mock("@/config/runtime-options", () => ({ getInitialAgentOptions: () => ({}) }));

import { useContactAgentEditor } from "./use-contact-agent-editor";

const module = { getRandomHumationAvatar: () => "h1:random" };
const options = { createAgent: vi.fn(async () => "agent"), validateAgentName: vi.fn() };

afterEach(() => {
  humation.loaded = null;
  humation.resolve = null;
});

it("opens in the same click when Humation is already loaded", () => {
  humation.loaded = module;
  const { result } = renderHook(() => useContactAgentEditor(options));
  act(() => result.current.openCreate());
  expect(result.current.isOpeningCreate).toBe(false);
  expect(result.current.dialogState.kind).not.toBe("closed");
});

it("reports a busy entry while Humation loads, then opens", async () => {
  const { result } = renderHook(() => useContactAgentEditor(options));
  act(() => result.current.openCreate());
  expect(result.current.isOpeningCreate).toBe(true);
  expect(result.current.dialogState.kind).toBe("closed");
  await act(async () => { humation.resolve?.(module); });
  expect(result.current.isOpeningCreate).toBe(false);
  expect(result.current.dialogState.kind).not.toBe("closed");
});

it("ignores a load that finishes after close or unmount", async () => {
  const { result, unmount } = renderHook(() => useContactAgentEditor(options));
  act(() => result.current.openCreate());
  act(() => result.current.close());
  await act(async () => { humation.resolve?.(module); });
  expect(result.current.dialogState.kind).toBe("closed");

  act(() => result.current.openCreate());
  const late = humation.resolve;
  unmount();
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  await act(async () => { late?.(module); });
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
});
