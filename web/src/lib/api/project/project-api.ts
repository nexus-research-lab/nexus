/**
 * INPUT: owner 作用域的项目 ID、创建 / 修改载荷、附加文件与工作目录 / 记忆的相对路径。
 * OUTPUT: `/projects` 系列接口的类型化客户端：项目增删改查、附加文件、候选工作目录、工作目录浏览与项目记忆读写；项目线程在 `lib/api/conversation/thread-api.ts`。
 * POS: Project HTTP 传输边界；不读取 Store，不解释状态或错误文案。
 */
import { isDesktopRuntime } from "@/config/desktop-runtime";
import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import { requestApi } from "@/lib/api/core/http";
import {
  fetchWorkspaceFileHeadTextByUrl,
  fetchWorkspaceFileTextChunkByUrl,
  loadWorkspaceFileByUrl,
  normalizeDownloadFileName,
} from "@/lib/api/core/workspace-file-transfer";
import { triggerBrowserDownload } from "@/shared/lib/browser/dom-helpers";
import type {
  WorkspaceDirectoryListing,
  WorkspaceEntryMutationResponse,
  WorkspaceEntryRenameResponse,
  WorkspaceFileContent,
  WorkspaceFileTextChunk,
  WorkspaceSearchResult,
} from "@/types/agent/agent";
import type { DeliveryView } from "@/types/conversation/conversation";
import type { MemorySnapshot } from "@/types/memory/memory";
import type {
  Project,
  ProjectContextItem,
  ProjectCreateInput,
  ProjectUpdateInput,
  ProjectWorkDirCandidate,
} from "@/types/project/project";

function projectsBaseUrl(): string {
  return `${getAgentApiBaseUrl()}/projects`;
}

function projectUrl(projectId: string, suffix = ""): string {
  return `${projectsBaseUrl()}/${encodeURIComponent(projectId)}${suffix}`;
}

function withQuery(url: string, params: Record<string, string>): string {
  return `${url}?${new URLSearchParams(params).toString()}`;
}

export async function listProjectsApi(includeArchived: boolean): Promise<Project[]> {
  const baseUrl = projectsBaseUrl();
  return requestApi<Project[]>(
    includeArchived ? withQuery(baseUrl, { include_archived: "true" }) : baseUrl,
    { method: "GET" },
  );
}

export async function getProjectApi(projectId: string): Promise<Project> {
  return requestApi<Project>(projectUrl(projectId), { method: "GET" });
}

export async function createProjectApi(input: ProjectCreateInput): Promise<Project> {
  return requestApi<Project>(projectsBaseUrl(), {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateProjectApi(projectId: string, input: ProjectUpdateInput): Promise<Project> {
  return requestApi<Project>(projectUrl(projectId), {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function deleteProjectApi(projectId: string): Promise<void> {
  await requestApi<{ deleted: boolean }>(projectUrl(projectId), { method: "DELETE" });
}

export async function listProjectContextItemsApi(projectId: string): Promise<ProjectContextItem[]> {
  return requestApi<ProjectContextItem[]>(projectUrl(projectId, "/context-items"), { method: "GET" });
}

export async function uploadProjectContextItemApi(projectId: string, file: File): Promise<ProjectContextItem> {
  const formData = new FormData();
  formData.append("file", file);
  return requestApi<ProjectContextItem>(projectUrl(projectId, "/context-items"), {
    method: "POST",
    body: formData,
  });
}

export async function deleteProjectContextItemApi(projectId: string, itemId: string): Promise<void> {
  await requestApi<unknown>(
    projectUrl(projectId, `/context-items/${encodeURIComponent(itemId)}`),
    { method: "DELETE" },
  );
}

export async function listProjectWorkDirCandidatesApi(): Promise<ProjectWorkDirCandidate[]> {
  return requestApi<ProjectWorkDirCandidate[]>(`${projectsBaseUrl()}/work-dir-candidates`, { method: "GET" });
}

export async function createProjectWorkDirCandidateApi(name: string): Promise<ProjectWorkDirCandidate> {
  return requestApi<ProjectWorkDirCandidate>(`${projectsBaseUrl()}/work-dir-candidates`, {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function listProjectWorkDirApi(projectId: string, dir: string): Promise<WorkspaceDirectoryListing> {
  return requestApi<WorkspaceDirectoryListing>(
    withQuery(projectUrl(projectId, "/files/tree"), { dir }),
    { method: "GET" },
  );
}

export async function searchProjectWorkDirApi(
  projectId: string,
  query: string,
  limit = 50,
  signal?: AbortSignal,
): Promise<WorkspaceSearchResult> {
  return requestApi<WorkspaceSearchResult>(
    withQuery(projectUrl(projectId, "/files/search"), { q: query, limit: String(limit) }),
    { method: "GET", signal },
  );
}

export async function getProjectWorkDirFileApi(projectId: string, path: string): Promise<WorkspaceFileContent> {
  return requestApi<WorkspaceFileContent>(
    withQuery(projectUrl(projectId, "/files/file"), { path }),
    { method: "GET" },
  );
}

export async function updateProjectWorkDirFileApi(
  projectId: string,
  path: string,
  content: string,
  expectedRevision?: string,
): Promise<WorkspaceFileContent> {
  return requestApi<WorkspaceFileContent>(projectUrl(projectId, "/files/file"), {
    method: "PUT",
    body: JSON.stringify({
      path,
      content,
      ...(expectedRevision ? { expected_revision: expectedRevision } : {}),
    }),
  });
}

export async function createProjectWorkDirEntryApi(
  projectId: string,
  path: string,
  entryType: "file" | "directory",
  content = "",
): Promise<WorkspaceEntryMutationResponse> {
  return requestApi<WorkspaceEntryMutationResponse>(projectUrl(projectId, "/files/entry"), {
    method: "POST",
    body: JSON.stringify({ path, entry_type: entryType, content }),
  });
}

export async function renameProjectWorkDirEntryApi(
  projectId: string,
  path: string,
  newPath: string,
): Promise<WorkspaceEntryRenameResponse> {
  return requestApi<WorkspaceEntryRenameResponse>(projectUrl(projectId, "/files/entry"), {
    method: "PATCH",
    body: JSON.stringify({ path, new_path: newPath }),
  });
}

export async function deleteProjectWorkDirEntryApi(
  projectId: string,
  path: string,
): Promise<WorkspaceEntryMutationResponse> {
  return requestApi<WorkspaceEntryMutationResponse>(
    withQuery(projectUrl(projectId, "/files/entry"), { path }),
    { method: "DELETE" },
  );
}

export async function uploadProjectWorkDirFileApi(
  projectId: string,
  file: File,
  path?: string,
): Promise<{ path: string; name: string; size: number }> {
  const formData = new FormData();
  formData.append("file", file);
  if (path) {
    formData.append("path", path);
  }
  return requestApi<{ path: string; name: string; size: number }>(
    projectUrl(projectId, "/files/upload"),
    { method: "POST", body: formData },
  );
}

export async function getProjectWorkDirFileTextChunkApi(
  projectId: string,
  path: string,
  offset: number,
  signal: AbortSignal,
): Promise<WorkspaceFileTextChunk> {
  return fetchWorkspaceFileTextChunkByUrl(
    getProjectWorkDirFileDownloadUrl(projectId, path),
    offset,
    signal,
  );
}

export async function getProjectWorkDirFileHeadTextApi(
  projectId: string,
  path: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<string> {
  return fetchWorkspaceFileHeadTextByUrl(
    getProjectWorkDirFileDownloadUrl(projectId, path),
    maxBytes,
    signal,
  );
}

export async function loadProjectWorkDirFileApi(
  projectId: string,
  path: string,
  fileName: string | undefined,
  maxBytes: number,
): Promise<File> {
  return loadWorkspaceFileByUrl(
    getProjectWorkDirFileDownloadUrl(projectId, path),
    path,
    fileName,
    maxBytes,
  );
}

export async function listProjectDeliverablesApi(projectId: string): Promise<DeliveryView[]> {
  return requestApi<DeliveryView[]>(projectUrl(projectId, "/deliverables"), { method: "GET" });
}

function buildProjectWorkDirFileTransferUrl(
  projectId: string,
  path: string,
  disposition: "attachment" | "inline",
): string {
  return withQuery(projectUrl(projectId, "/files/download"), { path, disposition });
}

export function getProjectWorkDirFileDownloadUrl(projectId: string, path: string): string {
  return buildProjectWorkDirFileTransferUrl(projectId, path, "attachment");
}

export function getProjectWorkDirFilePreviewUrl(projectId: string, path: string): string {
  return buildProjectWorkDirFileTransferUrl(projectId, path, "inline");
}

async function revealProjectWorkDirFileInFolderApi(
  projectId: string,
  path: string,
): Promise<{ path: string }> {
  return requestApi<{ path: string }>(
    projectUrl(projectId, "/files/reveal"),
    {
      method: "POST",
      body: { path },
    },
  );
}

/** 桌面端在文件夹中定位项目文件，浏览器端下载文件，避免 HTML 触发桌面壳顶层导航。 */
export async function downloadProjectWorkDirFileApi(
  projectId: string,
  path: string,
  fileName?: string,
): Promise<void> {
  if (isDesktopRuntime()) {
    await revealProjectWorkDirFileInFolderApi(projectId, path);
    return;
  }
  triggerBrowserDownload(getProjectWorkDirFileDownloadUrl(projectId, path), normalizeDownloadFileName(path, fileName));
}

export async function getProjectMemorySnapshotApi(projectId: string): Promise<MemorySnapshot> {
  return requestApi<MemorySnapshot>(projectUrl(projectId, "/memory"), { method: "GET" });
}

export async function getProjectMemoryFileApi(projectId: string, path: string): Promise<WorkspaceFileContent> {
  return requestApi<WorkspaceFileContent>(
    withQuery(projectUrl(projectId, "/memory/file"), { path }),
    { method: "GET" },
  );
}

export async function updateProjectMemoryFileApi(
  projectId: string,
  path: string,
  content: string,
  expectedRevision?: string,
): Promise<WorkspaceFileContent> {
  return requestApi<WorkspaceFileContent>(projectUrl(projectId, "/memory/file"), {
    method: "PUT",
    body: JSON.stringify({
      path,
      content,
      ...(expectedRevision ? { expected_revision: expectedRevision } : {}),
    }),
  });
}

export async function deleteProjectMemoryDocumentApi(projectId: string, path: string): Promise<void> {
  await requestApi<unknown>(withQuery(projectUrl(projectId, "/memory"), { path }), { method: "DELETE" });
}
