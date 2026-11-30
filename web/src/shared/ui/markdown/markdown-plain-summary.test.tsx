// INPUT: 带强调、链接、行首标记与显式公式的摘要源文。
// OUTPUT: 证明常驻摘要只输出纯文本，且公式替换为调用方注入的当前语言标记。
// POS: 零解析器摘要的 DOM 行为测试。

import { render } from "@testing-library/react";
import { expect, it } from "vitest";

import { UiMarkdownPlainSummary } from "./markdown-plain-summary";

it("renders readable plain text without Markdown elements", () => {
  const { container } = render(
    <UiMarkdownPlainSummary
      className="probe"
      content={"> **Plan** for [docs](https://example.com): \\(x^2\\) costs $5 and `code`"}
      mathLabel="[公式]"
    />,
  );
  const summary = container.querySelector(".probe")!;
  expect(summary.textContent).toBe("Plan for docs: [公式] costs $5 and code");
  expect(summary.querySelector("strong, a, code, .katex")).toBeNull();
});
