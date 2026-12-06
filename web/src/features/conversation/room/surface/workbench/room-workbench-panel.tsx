// INPUT: 当前 Room 工作台状态、Agent/成员上下文、Execution/Subagent 资源与业务回调。
// OUTPUT: 多标签、收起保活的右侧工作台面板（含顶部标签栏、启动页与懒加载业务面；主窗口另有后台任务与产出标签）。
// POS: 桌面聊天右侧工作台总装配层；标签集合归 useWorkbenchStore，子业务面按首次挂载懒加载。

"use client";

import { lazy, Suspense, useCallback, type ReactNode } from "react";

import { buildExecutionAgentDirectory } from "@/features/conversation/shared/execution/execution-process-model";
import type { ExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import type { DeliverablesScope } from "@/features/conversation/room/deliverables/deliverables-resource";
import type { ScheduledTasksScope } from "@/features/conversation/room/scheduled/scheduled-tasks-panel";
import { isTerminalDesktopRuntime } from "@/config/desktop-runtime";
import { closeTerminalApi } from "@/lib/api/agent/terminal-api";
import { destroyDesktopBrowserPane, isDesktopBrowserPaneCreated } from "@/lib/desktop-bridge";
import { HOME_SIDE_PANEL_EXPANDED_WIDTH_PERCENT } from "@/shared/ui/layout/layout-constants";
import { SurfaceVisibilityProvider } from "@/shared/ui/layout/surface-visibility";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { WorkspaceLoadingState } from "@/shared/ui/workspace/frame/workspace-loading-state";
import type { RoomWorkbenchState, WorkbenchTab } from "@/store/workbench";
import type { Agent } from "@/types/agent/agent";
import type { SubagentTaskSource, ThreadScope } from "@/types/conversation/conversation";

import { RoomSidePanelContainer } from "../layout/room-side-panel-container";
import type { WorkbenchLaunchActionId } from "./workbench-launch-actions";
import { WorkbenchLauncher } from "./workbench-launcher";
import { WorkbenchTabBar } from "./workbench-tab-bar";

const ExecutionWorkGraphSurface = lazy(() => import(
  "@/features/conversation/shared/execution/execution-workgraph-surface"
).then((module) => ({ default: module.ExecutionWorkGraphSurface })));
const RoomWorkspaceView = lazy(() => import("../../workspace/room-workspace-view")
  .then((module) => ({ default: module.RoomWorkspaceView })));
const RoomSubagentTaskSurface = lazy(() => import("../room-subagent-task-surface")
  .then((module) => ({ default: module.RoomSubagentTaskSurface })));
const WorkbenchBrowserView = lazy(() => import(
  "@/features/conversation/shared/browser/workbench-browser-view"
).then((module) => ({ default: module.WorkbenchBrowserView })));
const ResidentThreadsPanel = lazy(() => import(
  "@/features/conversation/room/resident-threads/resident-threads-panel"
).then((module) => ({ default: module.ResidentThreadsPanel })));
const DeliverablesPanel = lazy(() => import(
  "@/features/conversation/room/deliverables/deliverables-panel"
).then((module) => ({ default: module.DeliverablesPanel })));
const ScheduledTasksPanel = lazy(() => import(
  "@/features/conversation/room/scheduled/scheduled-tasks-panel"
).then((module) => ({ default: module.ScheduledTasksPanel })));
const WorkbenchTerminalView = lazy(() => import(
  "@/features/conversation/shared/terminal/workbench-terminal-view"
).then((module) => ({ default: module.WorkbenchTerminalView })));

const MAIN_THREAD_SCOPE: ThreadScope = { kind: "main" };
const MAIN_DELIVERABLES_SCOPE: DeliverablesScope = { kind: "main" };
const MAIN_SCHEDULED_SCOPE: ScheduledTasksScope = { kind: "main" };

interface RoomWorkbenchPanelProps {
  activeWorkspacePath: string | null;
  composerDraftScopeKey: string | null;
  currentAgent: Agent;
  deliverablesScope?: DeliverablesScope;
  executionResource?: ExecutionResource;
  executionTaskRuns?: ConversationTaskRun[];
  filesUnavailableFallback?: ReactNode;
  hasScheduled?: boolean;
  hasSubagentTasks: boolean;
  /** 主窗口与项目工作台才有后台任务与产出标签。 */
  hasTasks: boolean;
  hasWorkGraph: boolean;
  isDm: boolean;
  narrow?: boolean;
  onClosePanel: () => void;
  onCloseTab: (tabId: string) => void;
  onOpenBrowser: (url?: string) => void;
  onOpenDeliverables: () => void;
  onOpenFiles: (path?: string | null) => void;
  onOpenScheduled?: () => void;
  onOpenSubagents: () => void;
  onOpenTasks: (threadId?: string | null) => void;
  onOpenTerminal: () => void;
  onOpenWorkGraph: () => void;
  onOpenWorkspaceFile: (path: string | null, workspaceAgentId?: string | null) => void;
  onSelectTab: (tabId: string) => void;
  onSidePanelResizingChange?: (resizing: boolean) => void;
  onSidePanelWidthChange: (percent: number) => void;
  onToggleExpand: () => void;
  onUpdateBrowserTab?: (tabId: string, patch: { title?: string; url?: string }) => void;
  onBindTerminalTab?: (tabId: string, binding: { agentId: string; terminalId: string | null }) => void;
  roomMembers: Agent[];
  scheduledScope?: ScheduledTasksScope;
  sidePanelWidthPercent: number;
  subagentRequest?: {
    hostAgentId: string | null;
    key: number;
    toolUseId: string | null;
  };
  subagentTaskSource: SubagentTaskSource | null;
  threadsScope?: ThreadScope;
  workbench: RoomWorkbenchState;
}

export function RoomWorkbenchPanel({
  activeWorkspacePath,
  composerDraftScopeKey,
  currentAgent,
  deliverablesScope = MAIN_DELIVERABLES_SCOPE,
  executionResource,
  executionTaskRuns = [],
  filesUnavailableFallback,
  hasScheduled = false,
  hasSubagentTasks,
  hasTasks,
  hasWorkGraph,
  isDm,
  narrow = false,
  onClosePanel,
  onCloseTab,
  onOpenBrowser,
  onOpenDeliverables,
  onOpenFiles,
  onOpenScheduled,
  onOpenSubagents,
  onOpenTasks,
  onOpenTerminal,
  onOpenWorkGraph,
  onOpenWorkspaceFile,
  onSelectTab,
  onSidePanelResizingChange,
  onSidePanelWidthChange,
  onToggleExpand,
  onUpdateBrowserTab,
  onBindTerminalTab,
  roomMembers,
  scheduledScope = MAIN_SCHEDULED_SCOPE,
  sidePanelWidthPercent,
  subagentRequest,
  subagentTaskSource,
  threadsScope = MAIN_THREAD_SCOPE,
  workbench,
}: RoomWorkbenchPanelProps) {
  const { t } = useI18n();
  const tabs = workbench.tabs;
  const currentAgentId = currentAgent.agent_id;

  // 终端绑定持久化在标签上：刷新、切换 Room 后按同一 terminalId 重新挂载，只有显式关闭标签才回收 PTY。
  const handleCloseTab = useCallback((tabId: string) => {
    const tab = tabs.find((item) => item.id === tabId);
    if (tab?.kind === "terminal" && tab.terminalId) {
      void closeTerminalApi(tab.agentId ?? currentAgentId, tab.terminalId).catch(() => undefined);
    }
    // Agent 浏览器窗格在视图卸载后保活，只有关闭标签才回收原生实例。
    if (tab?.kind === "browser" && tab.agentId && isDesktopBrowserPaneCreated(tab.id)) {
      void destroyDesktopBrowserPane(tab.id).catch(() => undefined);
    }
    onCloseTab(tabId);
  }, [currentAgentId, onCloseTab, tabs]);

  const handleLaunch = useCallback((action: WorkbenchLaunchActionId) => {
    switch (action) {
      case "tasks":
        onOpenTasks();
        return;
      case "deliverables":
        onOpenDeliverables();
        return;
      case "scheduled":
        onOpenScheduled?.();
        return;
      case "files":
        onOpenFiles(null);
        return;
      case "terminal":
        onOpenTerminal();
        return;
      case "browser":
        onOpenBrowser();
        return;
      case "workgraph":
        onOpenWorkGraph();
        return;
      case "subagents":
        onOpenSubagents();
        return;
    }
  }, [onOpenBrowser, onOpenDeliverables, onOpenFiles, onOpenScheduled, onOpenSubagents, onOpenTasks, onOpenTerminal, onOpenWorkGraph]);

  // 没有任何已打开标签且面板关闭时无需挂载容器；有存活标签时折叠仅隐藏以保活。
  if (!workbench.isOpen && workbench.tabs.length === 0) {
    return null;
  }

  const executionAgents = [
    ...roomMembers.filter((agent) => agent.agent_id !== currentAgent.agent_id),
    currentAgent,
  ];
  const executionDirectory = buildExecutionAgentDirectory(executionAgents);
  const activeTabId = workbench.activeTabId ?? workbench.tabs[0]?.id ?? null;

  const suspend = (content: ReactNode) => (
    <Suspense fallback={<WorkspaceLoadingState label={t("common.loading")} />}>
      {content}
    </Suspense>
  );

  const renderTabBody = (tab: WorkbenchTab, isActive: boolean): ReactNode => {
    switch (tab.kind) {
      case "launcher":
        return (
          <WorkbenchLauncher
            agentId={currentAgent.agent_id}
            hasScheduled={hasScheduled}
            hasSubagentTasks={hasSubagentTasks}
            hasTasks={hasTasks}
            hasWorkGraph={hasWorkGraph}
            onLaunch={handleLaunch}
            onOpenBrowser={onOpenBrowser}
            onOpenFiles={onOpenFiles}
          />
        );
      case "files":
        if (filesUnavailableFallback) {
          return filesUnavailableFallback;
        }
        return suspend(
          <RoomWorkspaceView
            activeWorkspacePath={tab.activePath ?? activeWorkspacePath}
            agentId={tab.agentId ?? currentAgent.agent_id}
            composerDraftScopeKey={composerDraftScopeKey}
            isDm={isDm}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            roomMembers={roomMembers}
          />,
        );
      case "workgraph":
        if (!executionResource) {
          return null;
        }
        return suspend(
          <ExecutionWorkGraphSurface
            agents={executionAgents}
            directory={executionDirectory}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            resource={executionResource}
            taskRuns={executionTaskRuns}
          />,
        );
      case "tasks":
        if (!hasTasks) {
          return null;
        }
        return suspend(
          <ResidentThreadsPanel
            onOpenThread={onOpenTasks}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            openThreadId={tab.threadId}
            scope={threadsScope}
            visible={workbench.isOpen && isActive}
          />,
        );
      case "deliverables":
        if (!hasTasks) {
          return null;
        }
        return suspend(
          <DeliverablesPanel
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            scope={deliverablesScope}
            visible={workbench.isOpen && isActive}
          />,
        );
      case "scheduled":
        if (!hasScheduled) {
          return null;
        }
        return suspend(
          <ScheduledTasksPanel
            scope={scheduledScope}
            visible={workbench.isOpen && isActive}
          />,
        );
      case "subagents":
        if (!isActive || !subagentTaskSource || !subagentRequest) {
          return null;
        }
        return suspend(
          <RoomSubagentTaskSurface
            currentAgentId={currentAgent.agent_id}
            layout="desktop"
            onClose={() => handleCloseTab(tab.id)}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            requestKey={subagentRequest.key}
            requestedHostAgentId={subagentRequest.hostAgentId}
            requestedTaskToolUseId={subagentRequest.toolUseId}
            roomMembers={roomMembers}
            source={subagentTaskSource}
          />,
        );
      case "terminal": {
        // Store 已拦住网页端创建与恢复；这里再兜底跨标签页 storage 同步或异常状态，网页端绝不挂载终端视图。
        if (!isTerminalDesktopRuntime()) {
          return null;
        }
        const targetAgentId = tab.agentId ?? currentAgent.agent_id;
        return suspend(
          <WorkbenchTerminalView
            agentId={targetAgentId}
            composerDraftScopeKey={composerDraftScopeKey}
            isVisible={workbench.isOpen && isActive}
            onBindTerminal={(terminalId) => onBindTerminalTab?.(tab.id, { agentId: targetAgentId, terminalId })}
            onOpenUrlInBrowser={onOpenBrowser}
            terminalId={tab.terminalId}
          />,
        );
      }
      case "browser":
        return suspend(
          <WorkbenchBrowserView
            initialUrl={tab.url}
            isVisible={workbench.isOpen && isActive}
            keepNativeAlive={Boolean(tab.agentId)}
            onTabMetaChange={(patch) => onUpdateBrowserTab?.(tab.id, patch)}
            paneId={tab.id}
          />,
        );
    }
  };

  const content = (
    <>
      <WorkbenchTabBar
        activeTabId={activeTabId}
        hasScheduled={hasScheduled}
        hasSubagentTasks={hasSubagentTasks}
        hasTasks={hasTasks}
        hasWorkGraph={hasWorkGraph}
        isExpanded={workbench.isExpanded}
        narrow={narrow}
        onClosePanel={onClosePanel}
        onCloseTab={handleCloseTab}
        onLaunch={handleLaunch}
        onSelectTab={onSelectTab}
        onToggleExpand={onToggleExpand}
        tabs={workbench.tabs}
        threadsScope={threadsScope}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {workbench.tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              aria-hidden={!isActive || undefined}
              className={cn(
                "flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
                !isActive && "hidden",
              )}
              hidden={!isActive}
              role="tabpanel"
            >
              <SurfaceVisibilityProvider visible={workbench.isOpen && isActive}>
                {renderTabBody(tab, isActive)}
              </SurfaceVisibilityProvider>
            </div>
          );
        })}
      </div>
    </>
  );

  if (narrow) {
    return (
      <section
        aria-hidden={!workbench.isOpen || undefined}
        aria-label={t("workbench.panel_label")}
        className={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden", !workbench.isOpen && "hidden")}
        hidden={!workbench.isOpen}
      >
        {content}
      </section>
    );
  }

  return (
    <RoomSidePanelContainer
      ariaLabel={t("workbench.panel_label")}
      hidden={!workbench.isOpen}
      kind={workbench.isExpanded ? "auxiliary-expanded" : "auxiliary"}
      onResizingChange={onSidePanelResizingChange}
      onSidePanelWidthChange={onSidePanelWidthChange}
      sidePanelWidthPercent={
        workbench.isExpanded
          ? HOME_SIDE_PANEL_EXPANDED_WIDTH_PERCENT
          : sidePanelWidthPercent
      }
    >
      {content}
    </RoomSidePanelContainer>
  );
}
