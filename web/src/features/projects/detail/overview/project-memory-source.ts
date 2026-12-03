/**
 * INPUT: projectId 与项目记忆接口。
 * OUTPUT: 供 `features/memory` 复用的项目 MemorySource（key `project:<id>`，无实时通道）。
 * POS: 项目记忆与通用记忆组件之间的唯一适配层。
 */
import type { MemorySource } from "@/features/memory/memory-source";
import {
  deleteProjectMemoryDocumentApi,
  getProjectMemoryFileApi,
  getProjectMemorySnapshotApi,
  updateProjectMemoryFileApi,
} from "@/lib/api/project/project-api";

export function createProjectMemorySource(projectId: string): MemorySource {
  return {
    deleteDocument: (path) => deleteProjectMemoryDocumentApi(projectId, path),
    key: `project:${projectId}`,
    liveAgentId: null,
    loadSnapshot: () => getProjectMemorySnapshotApi(projectId),
    readDocument: (path) => getProjectMemoryFileApi(projectId, path),
    writeDocument: (path, content, expectedRevision) => (
      updateProjectMemoryFileApi(projectId, path, content, expectedRevision)
    ),
  };
}
