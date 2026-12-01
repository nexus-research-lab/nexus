// INPUT: 用户在工作台 Omnibox 中输入的原始文本。
// OUTPUT: 归一化后的可访问 URL（或非 URL 时返回 null）。
// POS: 工作台启动器纯函数辅助模块，隔离非组件导出以满足 React Fast Refresh 边界。

const COMMON_SOURCE_FILE_EXTENSIONS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "json", "md", "txt", "go", "py",
  "rs", "css", "scss", "html", "yml", "yaml", "toml", "sh", "sql", "svg",
  "png", "jpg", "jpeg", "pdf", "docx", "xlsx", "pptx", "xml", "env", "lock",
]);

/** 识别用户输入的本地开发服务地址或外部网址，并归一化为可访问 URL。 */
export function parseWorkbenchOmniboxUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/.*)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/.*)?$/i.test(trimmed)) {
    // 排除常见源码文件名后缀（如 App.tsx、README.md、package.json）。
    const withoutPath = trimmed.split("/")[0] ?? "";
    const tld = withoutPath.split(":").at(0)?.split(".").pop()?.toLowerCase() ?? "";
    if (!COMMON_SOURCE_FILE_EXTENSIONS.has(tld) && tld.length >= 2) {
      return `https://${trimmed}`;
    }
  }
  return null;
}
