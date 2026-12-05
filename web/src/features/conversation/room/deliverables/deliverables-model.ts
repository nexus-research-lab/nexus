/**
 * INPUT: 交付文件的 workspace 相对路径与文件开头的文本。
 * OUTPUT: 行标题（去掉扩展名的文件名）、类型文案键、缩略图形态与文档摘要（标题与开头几行）。
 * POS: 「产出」面板的唯一展示派生层；类型判定复用工作区预览的扩展名表，不另维护一份。
 */
import { getWorkspaceFilePreviewKind, type WorkspaceFilePreviewKind } from "@/features/conversation/shared/editor/workspace-file-preview-kind";
import type { TranslationKey } from "@/shared/i18n/messages";

export type DeliverableThumbnailKind = "image" | "snippet" | "icon";

const TYPE_LABELS: Record<Exclude<WorkspaceFilePreviewKind, "binary">, TranslationKey> = {
  document: "deliverables.type_document",
  html: "deliverables.type_web_page",
  image: "deliverables.type_image",
  markdown: "deliverables.type_document",
  mermaid: "deliverables.type_diagram",
  pdf: "deliverables.type_pdf",
  presentation: "deliverables.type_presentation",
  spreadsheet: "deliverables.type_spreadsheet",
  text: "capability.parameter_string",
};

export function deliverableFileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** 标题去掉扩展名（类型已在第二行），点文件（如 `.env`）保留原名。 */
export function deliverableTitle(path: string): string {
  const name = deliverableFileName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/** 类型文案：已知预览类型给文案键，其余用大写扩展名（如 MP4），没有扩展名时给通用「文件」。 */
export function deliverableTypeLabel(path: string): { key: TranslationKey } | { text: string } {
  const kind = getWorkspaceFilePreviewKind(path);
  if (kind !== "binary") return { key: TYPE_LABELS[kind] };
  const name = deliverableFileName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? { text: name.slice(dot + 1).toUpperCase() } : { key: "deliverables.type_file" };
}

/** 需要读文件开头的类型：文档与文本取摘要，网页只取 `<title>` 作行标题。 */
export function deliverableReadsHead(path: string): boolean {
  const kind = getWorkspaceFilePreviewKind(path);
  return kind === "markdown" || kind === "text" || kind === "html";
}

export function deliverableThumbnailKind(path: string): DeliverableThumbnailKind {
  const kind = getWorkspaceFilePreviewKind(path);
  if (kind === "image") return "image";
  if (kind === "markdown" || kind === "text") return "snippet";
  return "icon";
}

export interface DeliverableSnippet {
  /** 文档以 Markdown 标题开头时的标题，行标题优先用它。 */
  heading: string | null;
  lines: string[];
}

/** 缩略图摘要：取开头的非空行，去掉 Markdown 标题、引用、列表、表格分隔与强调记号；网页只取 `<title>`。 */
export function deliverableSnippet(path: string, text: string, limit = 8): DeliverableSnippet {
  if (getWorkspaceFilePreviewKind(path) === "html") {
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1]?.replace(/\s+/g, " ").trim();
    return { heading: title || null, lines: [] };
  }
  let heading: string | null = null;
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, "")
      .replace(/[*_`]{1,3}/g, "")
      .trim();
    if (!line || /^[-=|:\s]+$/.test(line)) continue;
    if (heading === null && lines.length === 0 && /^\s{0,3}#{1,6}\s/.test(raw)) {
      heading = line;
      continue;
    }
    lines.push(line);
    if (lines.length === limit) break;
  }
  return { heading, lines };
}
