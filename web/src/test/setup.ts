// INPUT: 每个 Vitest jsdom 测试文件的完成生命周期。
// OUTPUT: 自动卸载 React 树、启用 React act 环境，并像启动入口一样预载翻译目录。
// POS: 组件测试公共环境；不提供业务 mock 或跨测试共享状态。

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { loadMessageCatalog } from "@/shared/i18n/messages";

// 生产启动在首次渲染前预载当前语言；测试覆盖两种语言，因此同步渲染前预载全部目录。
await Promise.all([loadMessageCatalog("zh"), loadMessageCatalog("en")]);

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

class TestResizeObserver implements ResizeObserver {
  disconnect() {}

  observe() {}

  unobserve() {}
}

globalThis.ResizeObserver ??= TestResizeObserver;
globalThis.requestAnimationFrame ??= (callback) => window.setTimeout(
  () => callback(performance.now()),
  0,
);
globalThis.cancelAnimationFrame ??= (handle) => window.clearTimeout(handle);

afterEach(() => {
  cleanup();
});
