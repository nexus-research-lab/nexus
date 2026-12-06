/**
 * INPUT: Agent 领域参数、workspace 路径/正文与可选读取 revision。
 * OUTPUT: Agent HTTP 资源、owner-scoped 创建回执、可条件提交正文、有界 Range 文件片段与文件开头文本（缩略图摘要）。
 * POS: Agent/workspace HTTP 边界；大文件不组装为 JSON/Blob，创建对账不复用 HTTP 诊断 ID。
 */

import {
  Agent,
  AgentCreationRequestResult,
  AgentContact,
  AgentProfileTemplateResponse,
  ApiAgent,
  ApiAgentCreationRequestResult,
  CreateAgentParams,
  UpdateAgentParams,
  WorkspaceDirectoryListing,
  WorkspaceFileContent,
  WorkspaceFileEntry,
  WorkspaceFileTextChunk,
  WorkspaceEntryMutationResponse,
  WorkspaceEntryRenameResponse,
  WorkspaceSearchResult,
  WorkspaceStatEntry,
} from "@/types/agent/agent";
import { isDesktopRuntime } from "@/config/desktop-runtime";
import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import { transformApiAgent } from "@/lib/api/agent/agent-transform";
import { requestApi } from "@/lib/api/core/http";
import {
  fetchWorkspaceFileHeadTextByUrl,
  fetchWorkspaceFileTextChunkByUrl,
  loadWorkspaceFileByUrl,
  normalizeDownloadFileName,
  WorkspaceFileSizeLimitError,
} from "@/lib/api/core/workspace-file-transfer";
import { triggerBrowserDownload } from "@/shared/lib/browser/dom-helpers";

const AGENT_API_BASE_URL = getAgentApiBaseUrl();

export { WorkspaceFileSizeLimitError };

// ==================== Agent API ====================

/** 获取所有 Agent 列表 */
export const getAgents = async (): Promise<Agent[]> => {
  const result = await requestApi<ApiAgent[]>(`${AGENT_API_BASE_URL}/agents`, {
    method: "GET",
  });
  return result.map(transformApiAgent);
};

/** 创建 Agent */
export const createAgentApi = async (
  params: CreateAgentParams,
): Promise<Agent> => {
  const result = await requestApi<ApiAgent>(`${AGENT_API_BASE_URL}/agents`, {
    method: "POST",
    body: JSON.stringify({
      name: params.name,
      options: params.options || null,
      avatar: params.avatar ?? null,
      description: params.description ?? null,
      profile_template: params.profile_template ?? null,
      business_tags: params.business_tags ?? [],
      vibe_tags: params.vibe_tags ?? [],
      creation_request_id: params.creation_request_id ?? null,
    }),
  });
  return transformApiAgent(result);
};

/** 按当前 owner 与 exact 领域请求 ID 对账，不会触发创建。 */
export const getAgentCreationRequestApi = async (
  creationRequestId: string,
): Promise<AgentCreationRequestResult> => {
  const result = await requestApi<ApiAgentCreationRequestResult>(
    `${AGENT_API_BASE_URL}/agents/create-requests/${encodeURIComponent(creationRequestId)}`,
    { method: "GET" },
  );
  return {
    agent: result.agent ? transformApiAgent(result.agent) : null,
    creationRequestId: result.creation_request_id,
    status: result.status,
  };
};

/** 获取创建 Agent 时的默认行为模板。 */
export const getAgentProfileTemplateApi =
  async (): Promise<AgentProfileTemplateResponse> => {
    return requestApi<AgentProfileTemplateResponse>(
      `${AGENT_API_BASE_URL}/agents/profile-template`,
      { method: "GET" },
    );
  };

/** 更新 Agent */
export const updateAgentApi = async (
  agentId: string,
  params: UpdateAgentParams,
): Promise<Agent> => {
  const result = await requestApi<ApiAgent>(
    `${AGENT_API_BASE_URL}/agents/${agentId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        name: params.name,
        options: params.options || null,
        avatar: params.avatar ?? null,
        description: params.description ?? null,
        business_tags: params.business_tags,
        vibe_tags: params.vibe_tags ?? [],
      }),
    },
  );
  return transformApiAgent(result);
};

/** 删除 Agent */
export const deleteAgentApi = async (
  agentId: string,
): Promise<{ success: boolean }> => {
  return requestApi<{ success: boolean }>(
    `${AGENT_API_BASE_URL}/agents/${agentId}`,
    {
      method: "DELETE",
    },
  );
};

/** 获取指定普通 Agent 的好友通讯录。 */
export const listAgentContactsApi = async (
  agentId: string,
): Promise<AgentContact[]> => {
  return requestApi<AgentContact[]>(
    `${AGENT_API_BASE_URL}/agents/${encodeURIComponent(agentId)}/contacts`,
    { method: "GET" },
  );
};

/** 创建双向好友关系，或更新当前 Agent 为好友设置的别名。 */
export const upsertAgentContactApi = async (
  agentId: string,
  contactAgentId: string,
  alias: string,
): Promise<AgentContact> => {
  return requestApi<AgentContact>(
    `${AGENT_API_BASE_URL}/agents/${encodeURIComponent(agentId)}/contacts`,
    {
      method: "POST",
      body: JSON.stringify({
        contact_agent_id: contactAgentId,
        alias: alias.trim(),
      }),
    },
  );
};

/** 删除双方的好友关系，保留已有消息历史。 */
export const deleteAgentContactApi = async (
  agentId: string,
  contactAgentId: string,
): Promise<{ success: boolean }> => {
  return requestApi<{ success: boolean }>(
    `${AGENT_API_BASE_URL}/agents/${encodeURIComponent(agentId)}/contacts/${encodeURIComponent(contactAgentId)}`,
    { method: "DELETE" },
  );
};

export const getWorkspaceFilesApi = async (
  agentId: string,
): Promise<WorkspaceFileEntry[]> => {
  return requestApi<WorkspaceFileEntry[]>(
    `${AGENT_API_BASE_URL}/agents/${agentId}/workspace/files`,
    {
      method: "GET",
    },
  );
};

/** 按单个目录浅层读取工作区直接子项，避免大型仓库全量递归。 */
export const getWorkspaceTreeApi = async (
  agentId: string,
  dir = "",
): Promise<WorkspaceDirectoryListing> => {
  const query = new URLSearchParams();
  if (dir) {
    query.set("dir", dir);
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestApi<WorkspaceDirectoryListing>(
    `${AGENT_API_BASE_URL}/agents/${encodeURIComponent(agentId)}/workspace/tree${suffix}`,
    {
      method: "GET",
    },
  );
};

/** 对工作区执行服务端剪枝有界搜索，供 Omnibox 与目录筛选使用。 */
export const searchWorkspaceFilesApi = async (
  agentId: string,
  query: string,
  limit = 50,
  signal?: AbortSignal,
): Promise<WorkspaceSearchResult> => {
  const params = new URLSearchParams({
    q: query,
    limit: String(limit),
  });
  return requestApi<WorkspaceSearchResult>(
    `${AGENT_API_BASE_URL}/agents/${encodeURIComponent(agentId)}/workspace/search?${params.toString()}`,
    {
      method: "GET",
      signal,
    },
  );
};

/** 批量检查一组相对路径的存在性与元数据。 */
export const statWorkspacePathsApi = async (
  agentId: string,
  paths: string[],
): Promise<WorkspaceStatEntry[]> => {
  return requestApi<WorkspaceStatEntry[]>(
    `${AGENT_API_BASE_URL}/agents/${encodeURIComponent(agentId)}/workspace/stat`,
    {
      method: "POST",
      body: JSON.stringify({ paths }),
    },
  );
};

export const getWorkspaceFileContentApi = async (
  agentId: string,
  path: string,
): Promise<WorkspaceFileContent> => {
  const query = new URLSearchParams({ path });
  return requestApi<WorkspaceFileContent>(
    `${AGENT_API_BASE_URL}/agents/${agentId}/workspace/file?${query.toString()}`,
    {
      method: "GET",
    },
  );
};

/** 大型文本只读取一个固定字节片段，避免整个文件进入 WebView 内存。 */
export async function getWorkspaceFileTextChunkApi(
  agentId: string,
  path: string,
  offset: number,
  signal: AbortSignal,
): Promise<WorkspaceFileTextChunk> {
  return fetchWorkspaceFileTextChunkByUrl(
    getWorkspaceFileDownloadUrl(agentId, path),
    offset,
    signal,
  );
}

export const updateWorkspaceFileContentApi = async (
  agentId: string,
  path: string,
  content: string,
  expectedRevision?: string,
): Promise<WorkspaceFileContent> => {
  return requestApi<WorkspaceFileContent>(
    `${AGENT_API_BASE_URL}/agents/${agentId}/workspace/file`,
    {
      method: "PUT",
      body: JSON.stringify({
        path,
        content,
        ...(expectedRevision ? { expected_revision: expectedRevision } : {}),
      }),
    },
  );
};

export const createWorkspaceEntryApi = async (
  agentId: string,
  path: string,
  entryType: "file" | "directory",
  content: string = "",
): Promise<WorkspaceEntryMutationResponse> => {
  return requestApi<WorkspaceEntryMutationResponse>(
    `${AGENT_API_BASE_URL}/agents/${agentId}/workspace/entry`,
    {
      method: "POST",
      body: JSON.stringify({ path, entry_type: entryType, content }),
    },
  );
};

export const renameWorkspaceEntryApi = async (
  agentId: string,
  path: string,
  newPath: string,
): Promise<WorkspaceEntryRenameResponse> => {
  return requestApi<WorkspaceEntryRenameResponse>(
    `${AGENT_API_BASE_URL}/agents/${agentId}/workspace/entry`,
    {
      method: "PATCH",
      body: JSON.stringify({ path, new_path: newPath }),
    },
  );
};

export const deleteWorkspaceEntryApi = async (
  agentId: string,
  path: string,
): Promise<WorkspaceEntryMutationResponse> => {
  const query = new URLSearchParams({ path });
  return requestApi<WorkspaceEntryMutationResponse>(
    `${AGENT_API_BASE_URL}/agents/${agentId}/workspace/entry?${query.toString()}`,
    {
      method: "DELETE",
    },
  );
};

/** 上传文件到 workspace */
export const uploadWorkspaceFileApi = async (
  agentId: string,
  file: File,
  path?: string,
): Promise<{ path: string; name: string; size: number }> => {
  const formData = new FormData();
  formData.append("file", file);
  if (path) {
    formData.append("path", path);
  }

  const result = await requestApi<{
    path: string;
    name: string;
    size: number;
  }>(`${AGENT_API_BASE_URL}/agents/${agentId}/workspace/upload`, {
    method: "POST",
    body: formData,
  });
  return result;
};

/** 获取 workspace 文件下载 URL */
function buildWorkspaceFileTransferUrl(
  agentId: string,
  path: string,
  disposition: "attachment" | "inline",
): string {
  const params = new URLSearchParams({ path, disposition });
  return `${AGENT_API_BASE_URL}/agents/${agentId}/workspace/download?${params.toString()}`;
}

/** 获取 workspace 文件下载 URL */
const getWorkspaceFileDownloadUrl = (
  agentId: string,
  path: string,
): string => {
  return buildWorkspaceFileTransferUrl(agentId, path, "attachment");
};

/** 读取文件开头至多 maxBytes 字节作为文本（缩略图摘要用）；超出部分不下载，末尾截断的字符以替换符解码。 */
export async function getWorkspaceFileHeadTextApi(
  agentId: string,
  path: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<string> {
  return fetchWorkspaceFileHeadTextByUrl(
    getWorkspaceFileDownloadUrl(agentId, path),
    maxBytes,
    signal,
  );
}

export const getWorkspaceFilePreviewUrl = (
  agentId: string,
  path: string,
): string => {
  return buildWorkspaceFileTransferUrl(agentId, path, "inline");
};

const revealWorkspaceFileInFolderApi = async (
  agentId: string,
  path: string,
): Promise<{ path: string }> => {
  return requestApi<{ path: string }>(
    `${AGENT_API_BASE_URL}/agents/${agentId}/workspace/reveal`,
    {
      method: "POST",
      body: { path },
    },
  );
};

/** 将已有 workspace 文件读取为 Composer 可直接复用的浏览器 File。 */
export async function loadWorkspaceFileApi(
  agentId: string,
  path: string,
  fileName: string | undefined,
  maxBytes: number,
): Promise<File> {
  return loadWorkspaceFileByUrl(
    getWorkspaceFileDownloadUrl(agentId, path),
    path,
    fileName,
    maxBytes,
  );
}

/** 桌面端在文件夹中定位，浏览器端下载文件，避免 HTML 触发桌面壳顶层导航。 */
export async function downloadWorkspaceFileApi(
  agentId: string,
  path: string,
  fileName?: string,
): Promise<void> {
  if (isDesktopRuntime()) {
    await revealWorkspaceFileInFolderApi(agentId, path);
    return;
  }

  triggerBrowserDownload(getWorkspaceFileDownloadUrl(agentId, path), normalizeDownloadFileName(path, fileName));
}
