// @vitest-environment node
// INPUT: 伪造的版本化桌面桥接 invoke。
// OUTPUT: 证明视觉主题同步只发送固定 schema/kind 与主题值，Web 模式安全跳过。
// POS: app.set_theme 桥接请求的协议边界测试。

import assert from "node:assert/strict";

import { test } from "vitest";

test("视觉主题通过版本化桌面桥接同步，Web 模式安全跳过", async () => {
  const previousWindow = globalThis.window;
  try {
    const { setDesktopTheme } = await import("@/lib/desktop-bridge/desktop-bridge.ts");
    const requests = [];
    globalThis.window = { __NEXUS_DESKTOP_BRIDGE__: { invoke: async (request) => {
      requests.push(request);
      return { updated: true };
    } } };
    setDesktopTheme("dark");
    setDesktopTheme("rain");
    assert.deepEqual(requests, [
      { schema_version: 1, kind: "app.set_theme", payload: { theme: "dark" } },
      { schema_version: 1, kind: "app.set_theme", payload: { theme: "rain" } },
    ]);
    globalThis.window = {};
    setDesktopTheme("light");
    assert.equal(requests.length, 2);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
