/**
 * INPUT: owner 作用域的项目 ID、创建 / 修改载荷、附加文件与工作目录 / 记忆的相对路径。
 * OUTPUT: `/projects` 系列接口的类型化客户端：项目增删改查、附加文件、候选工作目录、工作目录浏览与项目记忆读写；项目线程在 `lib/api/conversation/thread-api.ts`。
 * POS: Project HTTP 传输边界；不读取 Store，不解释状态或错误文案。
 */
import { isDesktopRuntime } from "@/config/desktop-runtime";
import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import { requestApi } from "@/lib/api/core/http";
import { triggerBrowserDownload } from "@/shared/lib/browser/dom-helpers";
import type {
  WorkspaceDirectoryListing,
  WorkspaceFileContent,
} from "@/types/agent/agent";
import type { MemorySnapshot } from "@/types/memory/memory";
import type {
  Project,
  ProjectContextItem,
  ProjectCreateInput,
  ProjectUpdateInput,
  ProjectWorkDirCandidate,
} from "@/types/project/project";

const PROJECTS_BASE_URL = `${getAgentApiBaseUrl()}/projects`;

function projectUrl(projectId: string, suffix = ""): string {
  return `${PROJECTS_BASE_URL}/${encodeURIComponent(projectId)}${suffix}`;
}

function withQuery(url: string, params: Record<string, string>): string {
  return `${url}?${new URLSearchParams(params).toString()}`;
}

export async function listProjectsApi(includeArchived: boolean): Promise<Project[]> {
  return requestApi<Project[]>(
    includeArchived ? withQuery(PROJECTS_BASE_URL, { include_archived: "true" }) : PROJECTS_BASE_URL,
    { method: "GET" },
  );
}

export async function getProjectApi(projectId: string): Promise<Project> {
  return requestApi<Project>(projectUrl(projectId), { method: "GET" });
}

export async function createProjectApi(input: ProjectCreateInput): Promise<Project> {
  return requestApi<Project>(PROJECTS_BASE_URL, {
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
  return requestApi<ProjectWorkDirCandidate[]>(`${PROJECTS_BASE_URL}/work-dir-candidates`, { method: "GET" });
}

export async function createProjectWorkDirCandidateApi(name: string): Promise<ProjectWorkDirCandidate> {
  return requestApi<ProjectWorkDirCandidate>(`${PROJECTS_BASE_URL}/work-dir-candidates`, {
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

export async function getProjectWorkDirFileApi(projectId: string, path: string): Promise<WorkspaceFileContent> {
  return requestApi<WorkspaceFileContent>(
    withQuery(projectUrl(projectId, "/files/file"), { path }),
    { method: "GET" },
  );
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
  const normalizedName = fileName?.trim()
    || path.trim().replace(/\\/g, "/").split("/").filter(Boolean).at(-1)
    || "download";
  triggerBrowserDownload(getProjectWorkDirFileDownloadUrl(projectId, path), normalizedName);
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
