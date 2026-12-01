// INPUT: 源码语言标识符（如 typescript / go / python / json）。
// OUTPUT: 按需动态加载的 CodeMirror 6 语言扩展，避免将所有语法包打入主分块。
// POS: CodeMirror 6 语言包懒加载路由；未知语言返回 null 降级为无高亮源码视图。

import type { Extension } from "@codemirror/state";

/** 按语言标识异步加载对应 CodeMirror 语言扩展，单个文件只下载命中语言包。 */
export async function loadCodeMirrorLanguageExtension(
  language: string | null | undefined,
): Promise<Extension | null> {
  const normalized = language?.trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  switch (normalized) {
    case "javascript":
    case "js":
    case "mjs":
    case "cjs": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript();
    }
    case "jsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ jsx: true });
    }
    case "typescript":
    case "ts": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ typescript: true });
    }
    case "tsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ jsx: true, typescript: true });
    }
    case "json":
    case "jsonl": {
      const { json } = await import("@codemirror/lang-json");
      return json();
    }
    case "css":
    case "scss":
    case "less": {
      const { css } = await import("@codemirror/lang-css");
      return css();
    }
    case "html":
    case "htm": {
      const { html } = await import("@codemirror/lang-html");
      return html();
    }
    case "markdown":
    case "md": {
      const { markdown } = await import("@codemirror/lang-markdown");
      return markdown();
    }
    case "python":
    case "py": {
      const { python } = await import("@codemirror/lang-python");
      return python();
    }
    case "go": {
      const { go } = await import("@codemirror/lang-go");
      return go();
    }
    case "rust":
    case "rs": {
      const { rust } = await import("@codemirror/lang-rust");
      return rust();
    }
    case "sql": {
      const { sql } = await import("@codemirror/lang-sql");
      return sql();
    }
    case "yaml":
    case "yml": {
      const { yaml } = await import("@codemirror/lang-yaml");
      return yaml();
    }
    case "xml":
    case "svg": {
      const { xml } = await import("@codemirror/lang-xml");
      return xml();
    }
    default:
      return null;
  }
}
