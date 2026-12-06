/**
 * INPUT: 当前项目（ID 与工作目录状态）。
 * OUTPUT: 进入项目时浅层预载一次工作目录根（与主窗口预载 Agent workspace 根目录一致）；目录失效时不读。
 * POS: 项目详情的文件快照预载；对话里只写文件名的根目录文件据此认成可点的文件标签，深层目录仍按展开懒加载。
 */
import { useEffect } from "react";

import { toProjectWorkspaceScopeKey } from "@/hooks/agent/workspace-file-scope-model";
import { useWorkspaceFilesStore } from "@/store/workspace-files";
import type { Project } from "@/types/project/project";

export function useProjectWorkDirRootPreload(project: Pick<Project, "project_id" | "work_dir_state">) {
  const ensureRoot = useWorkspaceFilesStore((state) => state.ensure_root);
  const readable = project.work_dir_state !== "missing";
  useEffect(() => {
    if (!readable) return;
    void ensureRoot(toProjectWorkspaceScopeKey(project.project_id)).catch(() => undefined);
  }, [ensureRoot, project.project_id, readable]);
}
