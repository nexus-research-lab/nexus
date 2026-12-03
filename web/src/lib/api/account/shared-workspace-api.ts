import { getAgentApiBaseUrl } from "@/config/runtime-endpoints";
import { requestApi } from "@/lib/api/core/http";
import type {
  SharedWorkspaceAccess,
  SharedWorkspaceGrantResult,
  SharedWorkspace,
} from "@/types/settings/shared-workspace";

const SHARED_WORKSPACES_BASE_URL = `${getAgentApiBaseUrl()}/workspaces`;

export async function getSharedWorkspacesApi(): Promise<SharedWorkspace[]> {
  return requestApi<SharedWorkspace[]>(SHARED_WORKSPACES_BASE_URL, {
    method: "GET",
  });
}

export async function createSharedWorkspaceApi(
  workspaceId: string,
): Promise<SharedWorkspace> {
  return requestApi<SharedWorkspace>(SHARED_WORKSPACES_BASE_URL, {
    method: "POST",
    body: JSON.stringify({ shared_workspace_id: workspaceId }),
  });
}

export async function updateSharedWorkspaceMemberApi(
  workspaceId: string,
  ownerUserId: string,
  access: SharedWorkspaceAccess,
): Promise<SharedWorkspaceGrantResult> {
  return requestApi<SharedWorkspaceGrantResult>(
    `${SHARED_WORKSPACES_BASE_URL}/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(ownerUserId)}`,
    {
      method: "PUT",
      body: JSON.stringify({ access }),
    },
  );
}
