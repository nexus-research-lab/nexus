// INPUT: 模拟 xterm.js 活动缓冲区（含软换行、尾部空行与超长输出）。
// OUTPUT: extractRecentTerminalOutput 行拼接、裁剪与字符预算截断回归测试。
// POS: 工作台终端最近输出提取纯函数单测。

import { describe, expect, it } from "vitest";

import {
  extractRecentTerminalOutput,
  type TerminalBufferLike,
} from "./terminal-buffer-output";

function makeBuffer(entries: Array<{ isWrapped?: boolean; text: string }>): TerminalBufferLike {
  return {
    getLine: (index) => {
      const entry = entries[index];
      if (!entry) return undefined;
      return {
        isWrapped: Boolean(entry.isWrapped),
        translateToString: (trimRight?: boolean) => (
          trimRight ? entry.text.replace(/\s+$/, "") : entry.text
        ),
      };
    },
    length: entries.length,
  };
}

describe("extractRecentTerminalOutput", () => {
  it("joins soft-wrapped lines and trims trailing blank lines", () => {
    const buffer = makeBuffer([
      { text: "$ pnpm test   " },
      { text: "FAIL src/app.test.tsx " },
      { isWrapped: true, text: "(timeout 5000ms)   " },
      { text: "   " },
      { text: "" },
    ]);

    expect(extractRecentTerminalOutput(buffer, 20, 4096)).toBe(
      "$ pnpm test\nFAIL src/app.test.tsx (timeout 5000ms)",
    );
  });

  it("caps returned lines to the most recent maxLines and keeps tail within maxChars", () => {
    const buffer = makeBuffer(
      Array.from({ length: 10 }, (_, idx) => ({ text: `line-${idx + 1}: output payload` })),
    );

    expect(extractRecentTerminalOutput(buffer, 3, 4096)).toBe(
      "line-8: output payload\nline-9: output payload\nline-10: output payload",
    );

    const truncated = extractRecentTerminalOutput(buffer, 10, 48);
    expect(truncated.length).toBeLessThanOrEqual(48);
    expect(truncated).toContain("line-10: output payload");
    expect(truncated).not.toContain("line-1:");
  });

  it("returns empty string for empty or blank buffers", () => {
    expect(extractRecentTerminalOutput(null)).toBe("");
    expect(extractRecentTerminalOutput(makeBuffer([{ text: "   " }, { text: "" }]))).toBe("");
  });

  it("strips Private Use Area Nerd Font prompt icons while preserving code indentation", () => {
    const buffer = makeBuffer([
      { text: "\uF179 \uF07C ~/.nexus/users/__system__/workspace/nexus       \uF017 10:41:19" },
      { text: "\u276F go test ./..." },
      { text: "    at main.go:42" },
    ]);

    expect(extractRecentTerminalOutput(buffer, 20, 4096)).toBe(
      "~/.nexus/users/__system__/workspace/nexus 10:41:19\n\u276F go test ./...\n    at main.go:42",
    );
  });
});
