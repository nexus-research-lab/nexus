// INPUT: 多文件读写、LRU 上限淘汰、单文件失效与 owner 切换重置。
// OUTPUT: 验证 workspace-file-content-cache 的 20 文件容量限制、LRU 顺序刷新与隔离清空。
// POS: 文件内容 LRU 缓存单元测试。

import { afterEach, expect, it } from "vitest";

import {
  clearAgentWorkspaceFileContentCache,
  getCachedWorkspaceFileContent,
  invalidateCachedWorkspaceFileContent,
  resetWorkspaceFileContentCacheOwnerScope,
  setCachedWorkspaceFileContent,
} from "./workspace-file-content-cache";

afterEach(() => {
  resetWorkspaceFileContentCacheOwnerScope();
});

it("evicts least recently used entries beyond 20 files and respects invalidation and owner reset", () => {
  for (let i = 0; i < 20; i += 1) {
    setCachedWorkspaceFileContent("agent-1", {
      path: `file-${i}.ts`,
      content: `export const n = ${i};`,
      revision: `rev-${i}`,
    });
  }

  // 访问 file-0 刷新其最近使用顺序，再写入第 21 个文件应淘汰 file-1 而保留 file-0。
  expect(getCachedWorkspaceFileContent("agent-1", "file-0.ts")?.revision).toBe("rev-0");
  setCachedWorkspaceFileContent("agent-1", {
    path: "file-20.ts",
    content: "export const n = 20;",
    revision: "rev-20",
  });
  expect(getCachedWorkspaceFileContent("agent-1", "file-0.ts")?.revision).toBe("rev-0");
  expect(getCachedWorkspaceFileContent("agent-1", "file-1.ts")).toBeNull();

  invalidateCachedWorkspaceFileContent("agent-1", "file-0.ts");
  expect(getCachedWorkspaceFileContent("agent-1", "file-0.ts")).toBeNull();

  setCachedWorkspaceFileContent("agent-2", {
    path: "other.ts",
    content: "ok",
    revision: "rev-other",
  });
  clearAgentWorkspaceFileContentCache("agent-1");
  expect(getCachedWorkspaceFileContent("agent-1", "file-20.ts")).toBeNull();
  expect(getCachedWorkspaceFileContent("agent-2", "other.ts")?.revision).toBe("rev-other");

  resetWorkspaceFileContentCacheOwnerScope();
  expect(getCachedWorkspaceFileContent("agent-2", "other.ts")).toBeNull();
});
