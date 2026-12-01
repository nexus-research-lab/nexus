/**
 * INPUT: Agent ID、workspace 相对路径与带 revision 的文本正文。
 * OUTPUT: 受文件数与字节上限约束的 owner-scoped LRU 缓存（20 文件 / 8 MiB）及失效接口。
 * POS: 编辑器切换文件时的热读取缓存，减少重复 HTTP 往返；不持久化到磁盘，owner 切换时清空。
 */

import type { WorkspaceFileContent } from "@/types/agent/agent";

const MAX_CACHED_FILES = 20;
const MAX_CACHED_BYTES = 8 * 1024 * 1024;
const MAX_SINGLE_ENTRY_BYTES = 2 * 1024 * 1024;

interface CachedFileEntry {
  bytes: number;
  content: string;
  path: string;
  revision: string;
}

const cache = new Map<string, CachedFileEntry>();
let totalCachedBytes = 0;

function cacheKey(agentId: string, path: string): string {
  return `${agentId}\u0000${path}`;
}

function estimateStringBytes(value: string): number {
  return value.length * 2;
}

function deleteKey(key: string): void {
  const existing = cache.get(key);
  if (!existing) {
    return;
  }
  totalCachedBytes -= existing.bytes;
  cache.delete(key);
}

function evictToBudget(): void {
  while (cache.size > MAX_CACHED_FILES || totalCachedBytes > MAX_CACHED_BYTES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    deleteKey(oldestKey);
  }
}

/** 读取缓存命中并刷新其 LRU 顺序。 */
export function getCachedWorkspaceFileContent(
  agentId: string,
  path: string,
): WorkspaceFileContent | null {
  const key = cacheKey(agentId, path);
  const entry = cache.get(key);
  if (!entry) {
    return null;
  }
  cache.delete(key);
  cache.set(key, entry);
  return {
    path: entry.path,
    content: entry.content,
    revision: entry.revision,
  };
}

/** 写入单文件正文缓存；超出单文件上限的大文本不进入内存缓存。 */
export function setCachedWorkspaceFileContent(
  agentId: string,
  file: WorkspaceFileContent,
): void {
  const key = cacheKey(agentId, file.path);
  deleteKey(key);
  const bytes = estimateStringBytes(file.content);
  if (bytes > MAX_SINGLE_ENTRY_BYTES) {
    return;
  }
  cache.set(key, {
    bytes,
    content: file.content,
    path: file.path,
    revision: file.revision,
  });
  totalCachedBytes += bytes;
  evictToBudget();
}

/** 使单个文件缓存失效（用于删除、重命名或外部实时写入）。 */
export function invalidateCachedWorkspaceFileContent(
  agentId: string,
  path: string,
): void {
  deleteKey(cacheKey(agentId, path));
}

/** 清空指定 Agent 的全部正文缓存。 */
export function clearAgentWorkspaceFileContentCache(agentId: string): void {
  const prefix = `${agentId}\u0000`;
  for (const key of Array.from(cache.keys())) {
    if (key.startsWith(prefix)) {
      deleteKey(key);
    }
  }
}

/** Auth owner 切换或登出时清空全部正文缓存。 */
export function resetWorkspaceFileContentCacheOwnerScope(): void {
  cache.clear();
  totalCachedBytes = 0;
}
