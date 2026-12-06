/**
 * INPUT: 当前视图的文件作用域覆盖（例如项目详情页提供 projectId）。
 * OUTPUT: 供文件外部动作与 Markdown/图片预览消费的只读作用域上下文；未提供时回退到 Agent workspace。
 * POS: Agent/Project 文件域的窄上下文桥；项目页注入一次，交付卡片与 Markdown 链接无需层层透传 projectId。
 */
"use client";

import { createContext, useContext, type ReactNode } from "react";

export interface ProjectWorkspaceFileScope {
  kind: "project";
  projectId: string;
}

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

// eslint-disable-next-line react-refresh/only-export-components -- Companion hook for WorkspaceFileScopeProvider.
export function useWorkspaceFileScope(): ProjectWorkspaceFileScope | null {
  return useContext(WorkspaceFileScopeContext);
}
