/**
 * INPUT: projectId 与 tab 是否可见。
 * OUTPUT: 项目概览的「任务」tab：复用共享任务面板，打开哪条任务只在本 tab 内记住。
 * POS: 项目概览的任务面；任务由 Nexus（协调者）经工具开出，这里只看、对话与收尾。
 */
import { useMemo, useState } from "react";

import { ResidentThreadsPanel } from "@/features/conversation/room/resident-threads/resident-threads-panel";
import type { ThreadScope } from "@/types/conversation/conversation";

export function ProjectThreadsTab({
  onOpenWorkspaceFile,
  projectId,
  visible,
}: {
  onOpenWorkspaceFile?: (path: string, workspaceAgentId?: string | null) => void;
  projectId: string;
  visible: boolean;
}) {
  const scope = useMemo<ThreadScope>(() => ({ kind: "project", projectId }), [projectId]);
  const [openThreadId, setOpenThreadId] = useState<string | null>(null);
  return (
    <ResidentThreadsPanel
      onOpenThread={setOpenThreadId}
      onOpenWorkspaceFile={onOpenWorkspaceFile}
      openThreadId={openThreadId}
      scope={scope}
      visible={visible}
    />
  );
}
