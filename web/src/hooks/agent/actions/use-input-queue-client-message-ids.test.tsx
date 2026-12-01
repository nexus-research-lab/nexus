// INPUT: useInputQueueClientMessageIds 与真实 React root 的提交/挂起过渡。
// OUTPUT: 同作用域保留幂等身份、已提交的作用域切换清空、被挂起丢弃的过渡渲染不清空。
// POS: 输入队列重试身份在并发渲染下的回归；不发送任何协议消息。
import { act, Suspense, startTransition, use } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useInputQueueClientMessageIds } from "./use-input-queue-client-message-ids";

const pending = new Promise<never>(() => undefined);
let latest: Map<string, string> | null = null;

function Probe({ scope, suspend = false }: { scope: string; suspend?: boolean }) {
  latest = useInputQueueClientMessageIds(scope);
  if (suspend) use(pending);
  return null;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  latest = null;
});

afterEach(() => {
  act(() => root.unmount());
});

function render(node: React.ReactNode) {
  act(() => root.render(<Suspense fallback={null}>{node}</Suspense>));
}

describe("useInputQueueClientMessageIds", () => {
  it("keeps ids within a scope and clears them after a committed scope change", () => {
    render(<Probe scope="session-a" />);
    latest?.set("session-a\ndraft", "client-message-1");
    render(<Probe scope="session-a" />);
    expect(latest?.get("session-a\ndraft")).toBe("client-message-1");

    render(<Probe scope="session-b" />);
    expect(latest?.size).toBe(0);
  });

  it("does not clear ids when a transition render for another scope is discarded", () => {
    render(<Probe scope="session-a" />);
    const ids = latest;
    ids?.set("session-a\ndraft", "client-message-1");

    act(() => {
      startTransition(() => {
        root.render(<Suspense fallback={null}><Probe scope="session-b" suspend /></Suspense>);
      });
    });

    expect(ids?.get("session-a\ndraft")).toBe("client-message-1");
  });
});
