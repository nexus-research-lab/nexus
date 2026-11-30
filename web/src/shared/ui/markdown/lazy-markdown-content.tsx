/**
 * INPUT: 与 UiMarkdownContent 相同的内容、变体与受控能力。
 * OUTPUT: 解析器分块到达前同一表面上的纯文本占位，到达后替换为完整 Markdown。
 * POS: 首屏常驻表面（侧栏摘要、设置预览）的 Markdown 入口；不让 react-markdown/KaTeX 进入壳层首包。
 */

import { lazy, Suspense } from "react";

import { cn } from "@/shared/ui/class-name";

import type { UiMarkdownContentProps } from "./markdown-content";
import {
  MARKDOWN_BODY_CLASS_NAME,
  MARKDOWN_SUMMARY_CLASS_NAME,
} from "./markdown-surface-class-names";

const LazyMarkdownContent = lazy(async () => {
  const module = await import("./markdown-content");
  return { default: module.UiMarkdownContent };
});

// 只剥离常见行内/行首标记，让占位与最终摘要的可读文本一致；不是 Markdown 解析器。
const PLAIN_PREVIEW_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/!?\[([^\]]*)\]\([^)]*\)/g, "$1"],
  [/^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, ""],
  [/(\*\*|__|~~|`+)/g, ""],
  [/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2"],
];
// 显式分隔的公式在占位中直接投影为摘要标记，不闪现 LaTeX 源文；单个 `$` 可能是价格，保留原样。
const EXPLICIT_MATH_PATTERN = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/g;

function toPlainMarkdownPreview(content: string, summaryMathLabel: string | null): string {
  return PLAIN_PREVIEW_RULES.reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    summaryMathLabel === null ? content : content.replace(EXPLICIT_MATH_PATTERN, summaryMathLabel),
  );
}

export function UiLazyMarkdownContent(props: UiMarkdownContentProps) {
  const summary = props.variant === "summary";
  const fallback = (
    <div
      className={cn(
        summary ? MARKDOWN_SUMMARY_CLASS_NAME : MARKDOWN_BODY_CLASS_NAME,
        !summary && "whitespace-pre-wrap",
        props.className,
      )}
    >
      {toPlainMarkdownPreview(
        props.content,
        summary ? props.summaryMathLabel ?? "[Formula]" : null,
      )}
    </div>
  );
  return (
    <Suspense fallback={fallback}>
      <LazyMarkdownContent {...props} />
    </Suspense>
  );
}
