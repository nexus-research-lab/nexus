// INPUT: 浏览器地址与 Nexus 页面源。
// OUTPUT: 地址归一化与 iframe 沙箱同源降权回归。
// POS: browser-url-model.ts 纯函数单元测试。

import { describe, expect, it } from "vitest";

import { normalizeBrowserUrl, resolveIframeSandbox } from "./browser-url-model";

describe("browser url model", () => {
  it("rejects non-network schemes and expands loopback shorthands", () => {
    expect(normalizeBrowserUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeBrowserUrl("file:///etc/passwd")).toBeNull();
    expect(normalizeBrowserUrl(":5173")).toBe("http://localhost:5173/");
  });

  it("never grants allow-same-origin to pages that share the Nexus origin", () => {
    const pageOrigin = "http://localhost:3000";
    expect(resolveIframeSandbox("http://localhost:3000/app", pageOrigin)).not.toContain("allow-same-origin");
    expect(resolveIframeSandbox("http://localhost:5173/", pageOrigin)).toContain("allow-same-origin");
    expect(resolveIframeSandbox("not a url", pageOrigin)).not.toContain("allow-same-origin");
  });
});
