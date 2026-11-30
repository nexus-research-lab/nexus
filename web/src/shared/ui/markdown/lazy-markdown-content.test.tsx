// INPUT: 首屏常驻表面的 Markdown 摘要与正文。
// OUTPUT: 证明解析器分块到达前显示同一表面的纯文本占位，到达后替换为完整 Markdown。
// POS: 懒加载 Markdown 入口的 DOM 行为测试。

import { render, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import { UiLazyMarkdownContent } from "./lazy-markdown-content";

// 懒组件在模块内只解析一次，因此占位与最终渲染在同一用例中验证。
it("shows readable placeholders before the renderer chunk resolves, then full Markdown", async () => {
  const { container } = render(
    <>
      <UiLazyMarkdownContent
        className="summary-probe"
        content={String.raw`**Bold** [link](https://example.com) \[x^2\] tail`}
        summaryMathLabel="[F]"
        variant="summary"
      />
      <UiLazyMarkdownContent className="body-probe" content={"# Title\n\n- item \\(y\\)"} />
    </>,
  );
  const summary = () => container.querySelector(".summary-probe")!;
  const body = () => container.querySelector(".body-probe")!;
  expect(summary().textContent).toBe("Bold link [F] tail");
  expect(summary().querySelector("strong")).toBeNull();
  // 正文占位只去掉标记，公式源文留给最终渲染排版，不替换成摘要标记。
  expect(body().textContent).toBe("Title\n\nitem \\(y\\)");

  await waitFor(() => {
    expect(summary().querySelector("strong")?.textContent).toBe("Bold");
  });
  expect(summary().textContent).toContain("[F]");
  expect(body().querySelector("h1")?.textContent).toBe("Title");
  expect(body().querySelector("li")).not.toBeNull();
});
