// INPUT: 含行内代码、转义反引号、围栏代码、公式与链接目标的 Markdown 源文。
// OUTPUT: 验证文件名包装只发生在普通正文，且长正文规范化保持线性规模。
// POS: 预处理保护区间索引的行为测试；覆盖从逐点重扫迁移到单次索引后的边界。
// @vitest-environment node

import { expect, it } from "vitest";

import { normalizeMarkdownContent } from "./markdown-renderer-shared";

const resolve = (path: string) => path;
const open = () => undefined;
const normalize = (content: string, isStreaming = false) => normalizeMarkdownContent(
  content,
  resolve,
  open,
  { is_streaming: isStreaming },
);

it("wraps workspace file names only outside protected regions", () => {
  expect(normalize("see a.ts and `b.ts`")).toBe("see `a.ts` and `b.ts`");
  expect(normalize("``x `c.ts` y`` d.ts")).toBe("``x `c.ts` y`` `d.ts`");
  expect(normalize("\\`e.ts` f.ts")).toBe("\\``e.ts`` `f.ts`");
  expect(normalize("$g.ts$ h.ts")).toBe("$g.ts$ `h.ts`");
  expect(normalize("[link](i.ts) j.ts")).toBe("[link](i.ts) `j.ts`");
});

it("treats open and partially typed fences as protected", () => {
  expect(normalize("```ts\nconst a = b.ts\n```\nc.ts")).toBe("```ts\nconst a = b.ts\n```\n`c.ts`");
  expect(normalize("```ts\nstill.ts", true)).toBe("```ts\nstill.ts");
  expect(normalize("~~~\n```\nin.ts\n~~~\nout.ts")).toBe("~~~\n```\nin.ts\n~~~\n`out.ts`");
  expect(normalize("```x.ts")).toBe("```x.ts");
});

it("normalizes long streaming messages without rescanning per candidate", () => {
  const unit = "See `a.ts` and foo.ts in v1.2 with $x$ and [l](b.md).\n```ts\nconst a = c.ts;\n```\n";
  const content = unit.repeat(4000);
  const startedAt = performance.now();
  const normalized = normalize(content, true);
  // 旧实现在该规模需要数十秒；线性索引应在数百毫秒内完成，阈值留足 CI 抖动余量。
  expect(performance.now() - startedAt).toBeLessThan(5_000);
  expect(normalized.startsWith("See `a.ts` and `foo.ts`")).toBe(true);
});
