/**
 * INPUT: Agent ID 或项目文件作用域（projectId、根标题、工作目录绝对路径）。
 * OUTPUT: 不与 agentId 冲突的目录/正文缓存作用域键编码与解析工具。
 * POS: Agent/Project 文件作用域的纯数据模型，供 Store、控制器与文件传输边界共用。
 */

export const PROJECT_WORKSPACE_SCOPE_PREFIX = "project:";

export interface ProjectWorkspaceFileScope {
  kind: "project";
  projectId: string;
  rootLabel?: string;
  workDir?: string;
}

/** 将 projectId 编码为与 agentId 不冲突的 workspace 缓存作用域键。 */
export function toProjectWorkspaceScopeKey(projectId: string): string {
  return `${PROJECT_WORKSPACE_SCOPE_PREFIX}${projectId.trim()}`;
}

/** 若作用域键属于项目工作目录，返回其 projectId；否则返回 null（表示普通 Agent workspace）。 */
export function parseProjectIdFromScopeKey(scopeKey: string | null | undefined): string | null {
  const trimmed = scopeKey?.trim() ?? "";
  if (!trimmed.startsWith(PROJECT_WORKSPACE_SCOPE_PREFIX)) {
    return null;
  }
  const projectId = trimmed.slice(PROJECT_WORKSPACE_SCOPE_PREFIX.length).trim();
  return projectId || null;
}

/** 根据当前文件作用域返回用于目录与正文缓存的唯一作用域键。 */
export function resolveWorkspaceFileScopeKey(
  agentId: string,
  scope: ProjectWorkspaceFileScope | null,
): string {
  const projectId = scope?.kind === "project" ? scope.projectId.trim() : "";
  return projectId ? toProjectWorkspaceScopeKey(projectId) : agentId;
}
