// INPUT: Room 辅助页栏目键值、当前 Agent/成员、执行资源与文件命令。
// OUTPUT: 统一装配工作图、子智能体与工作区三类 Room 辅助面板。
// POS: 在线 Room 与移动端弹层共用的辅助面板内容层；按首次打开懒加载，不进入聊天首屏分块。

import { lazy, Suspense, type ReactNode } from "react";

import { buildExecutionAgentDirectory } from "@/features/conversation/shared/execution/execution-process-model";
import type { ExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { SurfaceVisibilityProvider } from "@/shared/ui/layout/surface-visibility";
import { WorkspaceLoadingState } from "@/shared/ui/workspace/frame/workspace-loading-state";
import type { Agent } from "@/types/agent/agent";
import type { SubagentTaskSource } from "@/types/conversation/subagent-task";

import type { RoomSurfaceTabKey } from "./header/room-header-tabs";

const ExecutionWorkGraphSurface = lazy(() => import(
  "@/features/conversation/shared/execution/execution-workgraph-surface"
).then((module) => ({ default: module.ExecutionWorkGraphSurface })));
const RoomWorkspaceView = lazy(() => import("../workspace/room-workspace-view")
  .then((module) => ({ default: module.RoomWorkspaceView })));
const RoomSubagentTaskSurface = lazy(() => import("./room-subagent-task-surface")
  .then((module) => ({ default: module.RoomSubagentTaskSurface })));

interface RoomAuxiliaryTabContentProps {
  activeTab: RoomSurfaceTabKey;
  activeWorkspacePath: string | null;
  compact?: boolean;
  composerDraftScopeKey: string | null;
  currentAgent: Agent;
  executionResource: ExecutionResource;
  executionTaskRuns: ConversationTaskRun[];
  isDm?: boolean;
  onClose: () => void;
  onOpenWorkspaceFile: (
    path: string | null,
    workspaceAgentId?: string | null,
  ) => void;
  roomMembers: Agent[];
  subagentRequest?: {
    hostAgentId: string | null;
    key: number;
    toolUseId: string | null;
  };
  subagentTaskSource?: SubagentTaskSource | null;
  visitedTabs?: RoomSurfaceTabKey[];
}

export function RoomAuxiliaryTabContent({
  activeTab,
  activeWorkspacePath,
  compact = false,
  composerDraftScopeKey,
  currentAgent,
  executionResource,
  executionTaskRuns,
  isDm = false,
  onClose,
  onOpenWorkspaceFile,
  roomMembers,
  subagentRequest,
  subagentTaskSource = null,
  visitedTabs,
}: RoomAuxiliaryTabContentProps) {
  const { t } = useI18n();
  const executionAgents = [
    ...roomMembers.filter((agent) => agent.agent_id !== currentAgent.agent_id),
    currentAgent,
  ];
  const executionDirectory = buildExecutionAgentDirectory(executionAgents);
  const persistentPanels: Array<{
    content: ReactNode;
    key: "workgraph" | "workspace";
  }> = [
    {
      key: "workgraph",
      content: (
        <ExecutionWorkGraphSurface
          agents={executionAgents}
          directory={executionDirectory}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
          resource={executionResource}
          taskRuns={executionTaskRuns}
        />
      ),
    },
    {
      key: "workspace",
      content: (
        <RoomWorkspaceView
          activeWorkspacePath={activeWorkspacePath}
          agentId={currentAgent.agent_id}
          compact={compact}
          composerDraftScopeKey={composerDraftScopeKey}
          isDm={isDm}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
          roomMembers={roomMembers}
        />
      ),
    },
  ];

  const subagentContent = activeTab === "subagents" && subagentTaskSource ? (
    <RoomSubagentTaskSurface
      currentAgentId={currentAgent.agent_id}
      layout={compact ? "mobile" : "desktop"}
      onClose={onClose}
      onOpenWorkspaceFile={onOpenWorkspaceFile}
      requestKey={subagentRequest?.key}
      requestedHostAgentId={subagentRequest?.hostAgentId}
      requestedTaskToolUseId={subagentRequest?.toolUseId}
      roomMembers={roomMembers}
      source={subagentTaskSource}
    />
  ) : null;

  // 每个面板独立挂起，首次打开某一面板不让已加载的其他常驻面板回退到占位。
  const suspend = (content: ReactNode) => (
    <Suspense fallback={<WorkspaceLoadingState label={t("common.loading")} />}>
      {content}
    </Suspense>
  );

  if (!visitedTabs) {
    if (activeTab === "subagents") {
      return subagentContent ? suspend(subagentContent) : null;
    }
    const content = persistentPanels.find((panel) => panel.key === activeTab)?.content;
    return content ? suspend(content) : null;
  }

  return (
    <>
      {persistentPanels
        .filter((panel) => visitedTabs.includes(panel.key))
        .map((panel) => (
          <div
            key={panel.key}
            className={cn(
              "flex h-full min-h-0 min-w-0 flex-1 flex-col",
              activeTab !== panel.key && "hidden",
            )}
          >
            <SurfaceVisibilityProvider visible={activeTab === panel.key}>
              {suspend(panel.content)}
            </SurfaceVisibilityProvider>
          </div>
        ))}

      {subagentContent ? (
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
          {suspend(subagentContent)}
        </div>
      ) : null}
    </>
  );
}
