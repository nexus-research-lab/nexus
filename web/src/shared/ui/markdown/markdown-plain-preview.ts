/**
 * INPUT: Markdown 源文与可选的摘要公式标记。
 * OUTPUT: 去掉常见行内/行首标记后的可读纯文本。
 * POS: 无解析器的轻量投影；懒加载占位与常驻纯文本摘要共用，保证两者与最终摘要的可读文本一致。
 */

// 只剥离常见行内/行首标记，让占位与最终摘要的可读文本一致；不是 Markdown 解析器。
const PLAIN_PREVIEW_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/!?\[([^\]]*)\]\([^)]*\)/g, "$1"],
  [/^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, ""],
  [/(\*\*|__|~~|`+)/g, ""],
  [/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2"],
];
// 显式分隔的公式在占位中直接投影为摘要标记，不闪现 LaTeX 源文；单个 `$` 可能是价格，保留原样。
const EXPLICIT_MATH_PATTERN = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/g;

export function toPlainMarkdownPreview(content: string, summaryMathLabel: string | null): string {
  return PLAIN_PREVIEW_RULES.reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    summaryMathLabel === null ? content : content.replace(EXPLICIT_MATH_PATTERN, summaryMathLabel),
  );
}
