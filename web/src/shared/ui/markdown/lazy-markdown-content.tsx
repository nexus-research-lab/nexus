/**
 * INPUT: 与 UiMarkdownContent 相同的内容、变体与受控能力。
 * OUTPUT: 解析器分块到达前同一表面上的纯文本占位，到达后替换为完整 Markdown。
 * POS: 需要完整排版、但不应阻塞壳层首包的 Markdown 入口（如设置阅读预览）；只需单行摘要的常驻表面使用 UiMarkdownPlainSummary，不请求解析器分块。
 */

import { lazy, Suspense } from "react";

import { cn } from "@/shared/ui/class-name";

import type { UiMarkdownContentProps } from "./markdown-content";
import { toPlainMarkdownPreview } from "./markdown-plain-preview";
import {
  MARKDOWN_BODY_CLASS_NAME,
  MARKDOWN_SUMMARY_CLASS_NAME,
} from "./markdown-surface-class-names";

const LazyMarkdownContent = lazy(async () => {
  const module = await import("./markdown-content");
  return { default: module.UiMarkdownContent };
});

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
