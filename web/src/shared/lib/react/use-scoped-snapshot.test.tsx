// INPUT: useScopedSnapshot 与可切换的作用域键。
// OUTPUT: 作用域切换投影初始快照、旧作用域与卸载后的提交被丢弃、同作用域提交生效。
// POS: 共享作用域快照边界回归；不涉及业务资源。
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useScopedSnapshot } from "./use-scoped-snapshot";

interface CounterSnapshot {
  scopeKey: string;
  count: number;
}

const createSnapshot = (scopeKey: string): CounterSnapshot => ({ scopeKey, count: 0 });

function renderScoped(initialScope = "a") {
  return renderHook(({ scope }) => useScopedSnapshot(scope, createSnapshot), {
    initialProps: { scope: initialScope },
  });
}

describe("useScopedSnapshot", () => {
  it("commits within the current scope and projects a fresh snapshot after a switch", () => {
    const view = renderScoped();
    act(() => view.result.current.commit("a", (current) => ({ ...current, count: 2 })));
    expect(view.result.current.snapshot).toEqual({ scopeKey: "a", count: 2 });

    view.rerender({ scope: "b" });
    expect(view.result.current.snapshot).toEqual({ scopeKey: "b", count: 0 });
    expect(view.result.current.isCurrentScope("a")).toBe(false);
    expect(view.result.current.isCurrentScope("b")).toBe(true);
  });

  it("drops a late commit from the previous scope", () => {
    const view = renderScoped();
    const { commit } = view.result.current;
    view.rerender({ scope: "b" });
    act(() => commit("a", (current) => ({ ...current, count: 9 })));
    expect(view.result.current.snapshot).toEqual({ scopeKey: "b", count: 0 });

    act(() => commit("b", (current) => ({ ...current, count: 1 })));
    expect(view.result.current.snapshot).toEqual({ scopeKey: "b", count: 1 });
  });

  it("reports no current scope after unmount", () => {
    const view = renderScoped();
    const { isCurrentScope } = view.result.current;
    view.unmount();
    expect(isCurrentScope("a")).toBe(false);
  });
});
