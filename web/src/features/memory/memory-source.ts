/**
 * INPUT: 记忆所在的作用域（Agent workspace 或 Project 记忆目录）及其读写接口。
 * OUTPUT: MemorySource——目录快照、文档读取 / 条件写入 / 删除的统一入口，以及 Agent 来源工厂。
 * POS: Memory 与具体存储的分界；目录与文档控制器只按 `source.key` 隔离异步结果，不再直接调用 Agent 接口。
 */
import { getWorkspaceFileContentApi, updateWorkspaceFileContentApi } from "@/lib/api/agent/agent-api";
import { deleteAgentMemoryDocumentApi, getAgentMemorySnapshotApi } from "@/lib/api/agent/memory-api";
import type { WorkspaceFileContent } from "@/types/agent/agent";
import type { MemorySnapshot } from "@/types/memory/memory";

export interface MemorySource {
  /** 作用域身份：同一来源 key 稳定，换 Agent 或项目即换 key。 */
  key: string;
  /** Agent workspace 的实时文件通道与 Markdown 文件解析；项目记忆没有，为 null。 */
  liveAgentId: string | null;
  loadSnapshot: () => Promise<MemorySnapshot>;
  readDocument: (path: string) => Promise<WorkspaceFileContent>;
  writeDocument: (path: string, content: string, expectedRevision: string) => Promise<WorkspaceFileContent>;
  deleteDocument: (path: string) => Promise<void>;
}

export function createAgentMemorySource(agentId: string): MemorySource {
  return {
    key: `agent:${agentId}`,
    liveAgentId: agentId,
    loadSnapshot: () => getAgentMemorySnapshotApi(agentId),
    readDocument: (path) => getWorkspaceFileContentApi(agentId, path),
    writeDocument: (path, content, expectedRevision) =>
      updateWorkspaceFileContentApi(agentId, path, content, expectedRevision),
    deleteDocument: async (path) => {
      await deleteAgentMemoryDocumentApi(agentId, path);
    },
  };
}
