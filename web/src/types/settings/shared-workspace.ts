export type SharedWorkspaceAccess = "read" | "write" | "none";

export interface SharedWorkspace {
  shared_workspace_id: string;
  group_name: string;
  gid: number;
  root: string;
  members: Record<string, Exclude<SharedWorkspaceAccess, "none">>;
  generation: number;
}

export interface SharedWorkspaceGrantResult {
  changed: boolean;
}
