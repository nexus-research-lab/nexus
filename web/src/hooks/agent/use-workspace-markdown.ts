/**
 * INPUT: 消费侧的 exact Agent/显式空 scope、未提供 scope 时的当前 Agent、项目文件作用域与 owner-scoped 文件快照。
 * OUTPUT: 同一 Agent 绑定的 Markdown 文件解析器和归属身份；项目作用域下解析项目工作目录（快照、工作目录内绝对路径与带目录的相对产物路径）。
 * POS: Agent 工作区业务资源适配；共享 Markdown 只接收结果，不订阅 Store。
 */
"use client";

import { useMemo } from "react";

import { getWorkspaceFilePreviewUrl } from "@/lib/api/agent/agent-api";
import { getProjectWorkDirFilePreviewUrl } from "@/lib/api/project/project-api";
import {
  createProjectWorkDirFileResolver,
  createWorkspaceFileResolver,
} from "@/shared/ui/markdown/workspace/markdown-workspace-artifact-model";
import { useAgentStore } from "@/store/agent";
import { useWorkspaceFilesStore } from "@/store/workspace-files";
import { useWorkspaceFileScope } from "./workspace-file-scope";
import { toProjectWorkspaceScopeKey } from "./workspace-file-scope-model";

export function useWorkspaceMarkdown(
  workspaceAgentId?: string | null,
  onOpenWorkspaceFile?: (path: string, workspaceAgentId?: string | null) => void,
) {
  const currentAgentId = useAgentStore((state) => (
    workspaceAgentId === undefined ? state.current_agent_id : null
  ));
  const resolvedAgentId = workspaceAgentId === undefined
    ? currentAgentId
    : workspaceAgentId?.trim() || null;
  const fileScope = useWorkspaceFileScope();
  const projectId = fileScope?.kind === "project" ? fileScope.projectId.trim() : "";
  const projectWorkDir = fileScope?.kind === "project" ? fileScope.workDir ?? null : null;
  // 项目页里文件都在项目工作目录：读项目作用域的目录快照，而不是主智能体 workspace。
  const filesScopeKey = projectId ? toProjectWorkspaceScopeKey(projectId) : resolvedAgentId;
  const files = useWorkspaceFilesStore((state) => (
    filesScopeKey ? state.files_by_agent[filesScopeKey] : undefined
  ));
  const resolveFilePath = useMemo(
    () => projectId
      ? createProjectWorkDirFileResolver(files ?? [], projectWorkDir)
      : createWorkspaceFileResolver(files ?? []),
    [files, projectId, projectWorkDir],
  );

  const getFilePreviewUrl = useMemo(
    () => projectId
      ? (path: string) => getProjectWorkDirFilePreviewUrl(projectId, path)
      : resolvedAgentId
        ? (path: string) => getWorkspaceFilePreviewUrl(resolvedAgentId, path)
        : undefined,
    [projectId, resolvedAgentId],
  );
  const openFile = useMemo(
    () => onOpenWorkspaceFile && resolvedAgentId
      ? (path: string) => onOpenWorkspaceFile(path, resolvedAgentId)
      : undefined,
    [onOpenWorkspaceFile, resolvedAgentId],
  );

  return {
    currentAgentId: resolvedAgentId,
    getFilePreviewUrl,
    onOpenWorkspaceFile: openFile,
    resolveFilePath,
  };
}
