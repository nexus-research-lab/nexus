// @vitest-environment node
// INPUT: 伪造的版本化桌面桥接 invoke。
// OUTPUT: 证明字体目录请求只发送固定 schema/kind，不携带字体文件。
// POS: desktop-bridge 的协议边界测试；从 shared Markdown 测试迁回所属的 lib 层。

import assert from "node:assert/strict";

import { test } from "vitest";

test("字体目录通过版本化桌面桥接读取且不发送字体文件", async () => {
  const { getDesktopSystemFonts } = await import("@/lib/desktop-bridge/desktop-bridge.ts");
  const previousWindow = globalThis.window;
  let request;
  try {
    globalThis.window = { __NEXUS_DESKTOP_BRIDGE__: { invoke: async (message) => {
      request = message;
      return { families: ["Academy Engraved LET", "Al Bayan", "PT Mono"] };
    } } };
    assert.deepEqual(await getDesktopSystemFonts(), { families: ["Academy Engraved LET", "Al Bayan", "PT Mono"] });
    assert.deepEqual(request, { schema_version: 1, kind: "app.get_system_fonts", payload: {} });
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
