/**
 * INPUT: Markdown 摘要源文、当前语言的公式标记与外部布局 class。
 * OUTPUT: 与 summary 变体同一表面配方的单层纯文本，不渲染强调、链接、代码或公式。
 * POS: 常驻列表（侧栏会话摘要）的零解析器摘要；不 import react-markdown/KaTeX，首页与设置窗口因此不请求解析器分块。
 */

import { cn } from "@/shared/ui/class-name";

import { toPlainMarkdownPreview } from "./markdown-plain-preview";
import { MARKDOWN_SUMMARY_CLASS_NAME } from "./markdown-surface-class-names";

export function UiMarkdownPlainSummary({
  className,
  content,
  mathLabel,
}: {
  className?: string;
  content: string;
  mathLabel: string;
}) {
  return (
    <div className={cn(MARKDOWN_SUMMARY_CLASS_NAME, className)}>
      {toPlainMarkdownPreview(content, mathLabel)}
    </div>
  );
}
