export interface MarkdownFenceMarker {
  language: string;
  length: number;
  marker: "`" | "~";
}

export function readMarkdownFenceMarker(line: string): MarkdownFenceMarker | null {
  const match = /^ {0,3}(`{3,}|~{3,})(?<info>[^\r\n]*)$/.exec(line.trimEnd());
  if (!match) {
    return null;
  }

  const markerText = match[1];
  return {
    language: match.groups?.info.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? "",
    length: markerText.length,
    marker: markerText[0] as "`" | "~",
  };
}
