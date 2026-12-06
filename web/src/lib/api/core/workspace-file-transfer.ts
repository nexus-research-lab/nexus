/**
 * INPUT: 已解析的文件下载 URL、路径、偏移与字节上限。
 * OUTPUT: Agent workspace 与项目工作目录共用的有界 Range 文本片段读取、文件开头摘要读取与 File 加载；共享 WorkspaceFileSizeLimitError。
 * POS: 文件传输底层的纯 HTTP 原语；不关心资源属于 Agent 还是 Project，由调用方提供 URL。
 */
import { applyDesktopRequestHeaders } from "@/config/desktop-runtime";
import type { WorkspaceFileTextChunk } from "@/types/agent/agent";

const WORKSPACE_TEXT_CHUNK_BYTES = 512 * 1024;
const WORKSPACE_TEXT_CHUNK_LOOKAHEAD_BYTES = 3;

export class WorkspaceFileSizeLimitError extends Error {
  constructor() {
    super("workspace file exceeds the requested size limit");
    this.name = "WorkspaceFileSizeLimitError";
  }
}

export function normalizeDownloadFileName(path: string, fileName?: string): string {
  const normalizedName = fileName?.trim();
  if (normalizedName) {
    return normalizedName;
  }
  const normalizedPath = path.trim().replace(/\\/g, "/");
  return normalizedPath.split("/").filter(Boolean).at(-1) || "download";
}

/** 大型文本只读取一个固定字节片段，避免整个文件进入 WebView 内存。 */
export async function fetchWorkspaceFileTextChunkByUrl(
  url: string,
  offset: number,
  signal: AbortSignal,
): Promise<WorkspaceFileTextChunk> {
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error("invalid workspace file chunk offset");
  }
  const headers = new Headers({
    Range: `bytes=${offset}-${offset + WORKSPACE_TEXT_CHUNK_BYTES + WORKSPACE_TEXT_CHUNK_LOOKAHEAD_BYTES - 1}`,
  });
  applyDesktopRequestHeaders(url, headers);
  const response = await fetch(url, {
    credentials: "include",
    headers,
    method: "GET",
    signal,
  });
  const contentRange = parseWorkspaceContentRange(response.headers.get("content-range"));
  const contentLength = finiteHeaderNumber(response.headers.get("content-length"));
  if (
    response.status !== 206
    || !contentRange
    || contentRange.start !== offset
    || contentLength === null
    || contentLength < 0
    || contentLength > WORKSPACE_TEXT_CHUNK_BYTES + WORKSPACE_TEXT_CHUNK_LOOKAHEAD_BYTES
    || contentRange.end - contentRange.start + 1 !== contentLength
  ) {
    await response.body?.cancel();
    throw new Error(`读取文件片段失败: HTTP ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== contentLength) {
    throw new Error("文件片段响应不完整");
  }
  const visibleLength = utf8ChunkPrefixLength(bytes);
  if (visibleLength === 0 && contentRange.size > offset) {
    throw new Error("文件不是有效的 UTF-8 文本");
  }
  const content = new TextDecoder("utf-8", { fatal: true }).decode(
    bytes.subarray(0, visibleLength),
  );
  const nextOffset = offset + visibleLength;
  return {
    content,
    nextOffset: nextOffset < contentRange.size ? nextOffset : null,
    offset,
    size: contentRange.size,
  };
}

/** 读取文件开头至多 maxBytes 字节作为文本（缩略图摘要用）；超出部分不下载，末尾截断的字符以替换符解码。 */
export async function fetchWorkspaceFileHeadTextByUrl(
  url: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<string> {
  const headers = new Headers({ Range: `bytes=0-${maxBytes - 1}` });
  applyDesktopRequestHeaders(url, headers);
  const response = await fetch(url, { credentials: "include", headers, method: "GET", signal });
  if ((response.status !== 200 && response.status !== 206) || !response.body) {
    await response.body?.cancel();
    throw new Error(`读取文件开头失败: HTTP ${response.status}`);
  }
  // 服务端忽略 Range 时只读够 maxBytes 就停，不下载整份文件。
  const reader = response.body.getReader();
  const head = new Uint8Array(maxBytes);
  let length = 0;
  while (length < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = Math.min(value.length, maxBytes - length);
    head.set(value.subarray(0, take), length);
    length += take;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder("utf-8").decode(head.subarray(0, length));
}

/** 将已有文件读取为 Composer 可直接复用的浏览器 File。 */
export async function loadWorkspaceFileByUrl(
  url: string,
  path: string,
  fileName: string | undefined,
  maxBytes: number,
): Promise<File> {
  const headers = new Headers();
  applyDesktopRequestHeaders(url, headers);
  const response = await fetch(url, {
    credentials: "include",
    headers,
    method: "GET",
  });
  if (!response.ok) {
    throw new Error(`读取文件失败: ${response.status} ${response.statusText}`);
  }
  const responseSize = workspaceTransferSize(response.headers);
  if (responseSize === null || responseSize > maxBytes) {
    await response.body?.cancel();
    throw new WorkspaceFileSizeLimitError();
  }
  const blob = await response.blob();
  if (blob.size > maxBytes) {
    throw new WorkspaceFileSizeLimitError();
  }
  return new File([blob], normalizeDownloadFileName(path, fileName), {
    lastModified: Date.now(),
    type: blob.type,
  });
}

function workspaceTransferSize(headers: Headers): number | null {
  const contentRange = parseWorkspaceContentRange(headers.get("content-range"));
  if (contentRange) {
    return contentRange.size;
  }
  return finiteHeaderNumber(headers.get("content-length"));
}

function finiteHeaderNumber(value: string | null): number | null {
  if (value === null || value.trim() === "") {
    return null;
  }
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function parseWorkspaceContentRange(value: string | null): {
  end: number;
  size: number;
  start: number;
} | null {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(value?.trim() ?? "");
  if (!match) {
    return null;
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  const size = Number(match[3]);
  return Number.isSafeInteger(start)
    && Number.isSafeInteger(end)
    && Number.isSafeInteger(size)
    && start >= 0
    && end >= start
    && size > end
    ? { end, size, start }
    : null;
}

function utf8ChunkPrefixLength(bytes: Uint8Array): number {
  const preferredLength = Math.min(bytes.length, WORKSPACE_TEXT_CHUNK_BYTES);
  const minimumLength = Math.max(0, preferredLength - WORKSPACE_TEXT_CHUNK_LOOKAHEAD_BYTES);
  for (let length = preferredLength; length >= minimumLength; length -= 1) {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
      return length;
    } catch {
      // UTF-8 字符最多四字节，只需回退片段末尾的三个字节。
    }
  }
  return 0;
}
