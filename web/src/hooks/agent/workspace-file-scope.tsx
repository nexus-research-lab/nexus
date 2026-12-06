/**
 * INPUT: 当前视图的文件作用域覆盖（例如项目详情页提供 projectId、显示名与工作目录根）。
 * OUTPUT: 供文件浏览器、预览/编辑器、产出面板与外部动作共用的文件作用域上下文 Provider 与 Hook。
 * POS: Agent/Project 文件域的唯一上下文桥；项目页注入一次，子视图无需层层透传 projectId。
 */
"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { ProjectWorkspaceFileScope } from "./workspace-file-scope-model";

const WorkspaceFileScopeContext = createContext<ProjectWorkspaceFileScope | null>(null);

export function WorkspaceFileScopeProvider({
  children,
  scope,
}: {
  children: ReactNode;
  scope: ProjectWorkspaceFileScope | null;
}) {
  return (
    <WorkspaceFileScopeContext.Provider value={scope}>
      {children}
    </WorkspaceFileScopeContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- Context hook colocated with provider
export function useWorkspaceFileScope(): ProjectWorkspaceFileScope | null {
  return useContext(WorkspaceFileScopeContext);
}
