/**
 * INPUT: 路由 projectId 与导航。
 * OUTPUT: 项目详情页：左列与主窗口同一套布局——Header 居中项目图标（侧栏收起时左侧显示名称），右侧状态、设置齿轮与任务/工作台开关，
 *         下缘与对话顶部同样羽化；其下是目录失效 / 暂停 / 归档提示与协调者对话；
 * 右列直接复用主窗口同一套多标签工作台（RoomWorkbenchPanel：任务、产出、文件、终端、浏览器、定时）；以及设置（含附加上下文）与重新指定目录弹窗。
 * POS: 项目详情编排层；项目资源归 use-project-detail，右栏标签与宽度偏好统一归 useWorkbenchStore，不再另起一套侧栏或文件浏览器。
 */
import { CircleAlert, FolderSearch, PanelRight, RefreshCw, Settings } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { getDefaultAgentId } from "@/config/runtime-options";
import { ResidentThreadsEntry } from "@/features/conversation/room/resident-threads/resident-threads-entry";
import { RoomConversationHeaderEdge } from "@/features/conversation/room/surface/layout/room-surface-header";
import { RoomWorkbenchPanel } from "@/features/conversation/room/surface/workbench/room-workbench-panel";
import { useWorkbenchShortcuts } from "@/features/conversation/room/surface/workbench/use-workbench-shortcuts";
import { WorkspaceFileScopeProvider } from "@/hooks/agent/workspace-file-scope";
import { useI18n } from "@/shared/i18n/i18n-context";
import { useMediaQuery } from "@/shared/lib/react/dom-hooks";
import { AppRouteBuilders } from "@/shared/navigation/route-paths";
import { UiIconButton } from "@/shared/ui/button/button";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { APP_NARROW_VIEWPORT_MEDIA_QUERY } from "@/shared/ui/layout/layout-constants";
import { WorkspaceSurfaceHeader } from "@/shared/ui/workspace/surface/workspace-surface-header";
import { useAgentStore } from "@/store/agent";
import { useSidebarStore } from "@/store/sidebar";
import { EMPTY_ROOM_WORKBENCH_STATE, useWorkbenchStore } from "@/store/workbench";
import type { Project } from "@/types/project/project";

import { ProjectAvatar } from "../directory/project-avatar";
import { ProjectStateBadge } from "../directory/project-state-badge";
import { ProjectSettingsDialog, type ProjectSettingsSection } from "../settings/project-settings-dialog";
import { ProjectWorkDirRepickDialog } from "../work-dir/project-work-dir-repick-dialog";
import { ProjectCoordinatorPanel } from "./project-coordinator-panel";
import { useProjectDetail } from "./use-project-detail";

function normalizeProjectRelativePath(rawPath: string | null, workDir: string): string | null {
  if (rawPath === null) return null;
  const normalizedWorkDir = workDir.replace(/\\/g, "/").replace(/\/+$/, "");
  let nextPath = rawPath.trim().replace(/\\/g, "/");
  if (normalizedWorkDir && nextPath.startsWith(`${normalizedWorkDir}/`)) {
    nextPath = nextPath.slice(normalizedWorkDir.length + 1);
  } else if (nextPath.startsWith("/") || /^[A-Za-z]:\//.test(nextPath)) {
    // 工作目录之外的绝对路径（如 Agent workspace）不在项目文件面里，退回工作目录根，而不是拼成一个不存在的相对路径。
    return null;
  }
  nextPath = nextPath.replace(/^\/+/, "");
  return nextPath || null;
}

export function ProjectDetailView({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const detail = useProjectDetail(projectId);

  if (!detail.project) {
    return detail.errorKey ? (
      <UiResourceState
        className="min-h-0 flex-1"
        icon={<CircleAlert className="h-4 w-4 text-(--destructive)" />}
        impact={t(detail.errorKey)}
        primaryAction={detail.errorKey === "project.error_not_found" ? {
          label: t("project.back_to_list"),
          onClick: () => navigate(AppRouteBuilders.projects()),
        } : {
          icon: <RefreshCw className="h-3.5 w-3.5" />,
          label: t("state.retry"),
          onClick: () => void detail.reload(),
        }}
        state="error"
        title={t("project.detail_failed")}
      />
    ) : (
      <UiResourceState className="min-h-0 flex-1" state="loading" title={t("common.loading")} variant="plain" />
    );
  }
  return (
    <ProjectDetailLayout
      key={detail.project.project_id}
      onDeleted={() => navigate(AppRouteBuilders.projects(), { replace: true })}
      onUpdated={detail.replace}
      project={detail.project}
    />
  );
}

function ProjectDetailLayout({
  onDeleted,
  onUpdated,
  project,
}: {
  onDeleted: () => void;
  onUpdated: (project: Project) => void;
  project: Project;
}) {
  const { t } = useI18n();
  const narrow = useMediaQuery(APP_NARROW_VIEWPORT_MEDIA_QUERY);
  const widePanelCollapsed = useSidebarStore((state) => state.wide_panel_collapsed);
  const agentId = getDefaultAgentId();
  const mainAgent = useAgentStore((state) => state.agents.find((item) => item.agent_id === agentId));
  const loadAgents = useAgentStore((state) => state.load_agents_from_server);
  useEffect(() => {
    if (!mainAgent) void loadAgents();
  }, [loadAgents, mainAgent]);

  const roomKey = `project:${project.project_id}`;
  const storedWorkbench = useWorkbenchStore((state) => state.byRoom[roomKey]);
  const workbench = storedWorkbench ?? EMPTY_ROOM_WORKBENCH_STATE;
  const widthPercent = useWorkbenchStore((state) => state.widthPercent);
  const setWidthPercent = useWorkbenchStore((state) => state.setWidthPercent);
  const closePanel = useWorkbenchStore((state) => state.closePanel);
  const closeTab = useWorkbenchStore((state) => state.closeTab);
  const openBrowserTab = useWorkbenchStore((state) => state.openBrowserTab);
  const openFilesTab = useWorkbenchStore((state) => state.openFilesTab);
  const openSingletonTab = useWorkbenchStore((state) => state.openSingletonTab);
  const openTasksTab = useWorkbenchStore((state) => state.openTasksTab);
  const openTerminalTab = useWorkbenchStore((state) => state.openTerminalTab);
  const setActiveTab = useWorkbenchStore((state) => state.setActiveTab);
  const toggleExpand = useWorkbenchStore((state) => state.toggleExpand);
  const toggleOpen = useWorkbenchStore((state) => state.toggleOpen);
  const updateBrowserTab = useWorkbenchStore((state) => state.updateBrowserTab);
  const updateTerminalTab = useWorkbenchStore((state) => state.updateTerminalTab);

  // 宽屏首次进入项目时默认打开「任务」标签；之后记住用户的开关与标签组合。
  useEffect(() => {
    if (!narrow && !storedWorkbench) {
      openTasksTab(roomKey, null);
    }
  }, [narrow, openTasksTab, roomKey, storedWorkbench]);

  const [settingsSection, setSettingsSection] = useState<ProjectSettingsSection | null>(null);
  const [repicking, setRepicking] = useState(false);

  const fileScope = useMemo(
    () => ({
      kind: "project" as const,
      projectId: project.project_id,
      rootLabel: project.name,
      workDir: project.work_dir,
    }),
    [project.name, project.project_id, project.work_dir],
  );
  const threadsScope = useMemo(
    () => ({ kind: "project" as const, projectId: project.project_id }),
    [project.project_id],
  );
  const deliverablesScope = useMemo(
    () => ({ kind: "project" as const, projectId: project.project_id }),
    [project.project_id],
  );
  const scheduledScope = useMemo(
    () => ({ kind: "bound" as const, sessionKey: project.coordinator_session_key }),
    [project.coordinator_session_key],
  );
  const roomMembers = useMemo(
    () => (mainAgent ? [mainAgent] : []),
    [mainAgent],
  );

  const handleOpenFiles = useCallback((rawPath?: string | null) => {
    const normalized = rawPath === undefined ? undefined : normalizeProjectRelativePath(rawPath, project.work_dir);
    openFilesTab(roomKey, {
      agentId,
      path: normalized,
    });
  }, [agentId, openFilesTab, project.work_dir, roomKey]);

  const handleOpenWorkspaceFile = useCallback((rawPath: string | null) => {
    const normalized = normalizeProjectRelativePath(rawPath, project.work_dir);
    openFilesTab(roomKey, {
      agentId,
      path: normalized,
    });
  }, [agentId, openFilesTab, project.work_dir, roomKey]);

  const handleOpenTasks = useCallback((threadId?: string | null) => {
    openTasksTab(roomKey, threadId);
  }, [openTasksTab, roomKey]);

  const handleOpenDeliverables = useCallback(() => {
    openSingletonTab(roomKey, "deliverables");
  }, [openSingletonTab, roomKey]);

  const handleOpenScheduled = useCallback(() => {
    openSingletonTab(roomKey, "scheduled");
  }, [openSingletonTab, roomKey]);

  const handleOpenTerminal = useCallback(() => {
    openTerminalTab(roomKey, { agentId });
  }, [agentId, openTerminalTab, roomKey]);

  const handleOpenBrowser = useCallback((url?: string) => {
    openBrowserTab(roomKey, { url });
  }, [openBrowserTab, roomKey]);

  const handleToggleWorkbench = useCallback(() => {
    if (!workbench.isOpen && workbench.tabs.length === 0) {
      openTasksTab(roomKey, null);
      return;
    }
    toggleOpen(roomKey);
  }, [openTasksTab, roomKey, toggleOpen, workbench.isOpen, workbench.tabs.length]);

  const handleCloseWorkbench = useCallback(() => {
    closePanel(roomKey);
  }, [closePanel, roomKey]);

  const handleCloseTab = useCallback((tabId: string) => {
    closeTab(roomKey, tabId);
  }, [closeTab, roomKey]);

  const handleSelectTab = useCallback((tabId: string) => {
    setActiveTab(roomKey, tabId);
  }, [roomKey, setActiveTab]);

  const handleToggleExpand = useCallback(() => {
    toggleExpand(roomKey);
  }, [roomKey, toggleExpand]);

  const handleUpdateBrowserTab = useCallback((tabId: string, patch: { title?: string; url?: string }) => {
    updateBrowserTab(roomKey, tabId, patch);
  }, [roomKey, updateBrowserTab]);

  const handleBindTerminalTab = useCallback((
    tabId: string,
    binding: { agentId: string; terminalId: string | null },
  ) => {
    updateTerminalTab(roomKey, tabId, binding);
  }, [roomKey, updateTerminalTab]);

  useWorkbenchShortcuts({
    enabled: true,
    onOpenBrowser: () => handleOpenBrowser(),
    onOpenFiles: () => handleOpenFiles(undefined),
    onOpenTerminal: handleOpenTerminal,
    onToggleWorkbench: handleToggleWorkbench,
  });

  const workDirMissing = project.work_dir_state === "missing";
  const notice = workDirMissing
    ? { message: t("project.work_dir_missing_impact"), title: t("project.state_work_dir_missing"), tone: "danger" as const }
    : project.status === "paused"
      ? { message: t("project.paused_notice"), title: t("team.agent_paused"), tone: "warning" as const }
      : project.status === "archived"
        ? { message: t("project.archived_notice"), title: t("project.state_archived"), tone: "neutral" as const }
        : null;
  const filesUnavailableFallback = workDirMissing ? (
    <div className="flex min-h-0 flex-1 items-center justify-center p-4">
      <UiResourceState
        impact={t("project.work_dir_missing_impact")}
        primaryAction={{
          icon: <FolderSearch className="h-3.5 w-3.5" />,
          label: t("project.work_dir_repick"),
          onClick: () => setRepicking(true),
        }}
        size="sm"
        state="error"
        title={t("project.state_work_dir_missing")}
        tone="warning"
      />
    </div>
  ) : undefined;
  const noop = useCallback(() => undefined, []);

  return (
    <WorkspaceFileScopeProvider scope={fileScope}>
      <div className="flex min-h-0 min-w-0 flex-1 bg-(--surface-canvas-background)">
        {narrow && workbench.isOpen ? null : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <RoomConversationHeaderEdge>
              <WorkspaceSurfaceHeader
                // 与主窗口一致：身份居中（项目图标），侧栏展开时左侧不再重复名称，收起后才显示。
                center={(
                  <span aria-label={project.name} className="inline-flex" role="img">
                    <ProjectAvatar name={project.name} size="md" />
                  </span>
                )}
                // 空占位撑开导航区，让右侧动作固定在最右（与主窗口单会话 Header 相同）。
                tabsLeading={<span aria-hidden="true" />}
                title={widePanelCollapsed ? project.name : undefined}
                trailing={(
                  <>
                    <ProjectStateBadge project={project} />
                    <UiIconButton
                      aria-label={t("project.settings_title")}
                      onClick={() => setSettingsSection("general")}
                      size="sm"
                      tooltip={t("project.settings_title")}
                      variant="ghost"
                    >
                      <Settings aria-hidden className="h-4 w-4" />
                    </UiIconButton>
                    {/* 工作台打开后任务入口与收起开关由工作台顶栏接管，与主窗口一致。 */}
                    {workbench.isOpen ? null : (
                      <>
                        <ResidentThreadsEntry onOpen={() => handleOpenTasks(null)} scope={threadsScope} />
                        <UiIconButton
                          aria-label={t("workbench.toggle_open")}
                          onClick={handleToggleWorkbench}
                          size="sm"
                          tooltip={t("workbench.toggle_open")}
                          variant="ghost"
                        >
                          <PanelRight aria-hidden className="h-4 w-4" />
                        </UiIconButton>
                      </>
                    )}
                  </>
                )}
              />
            </RoomConversationHeaderEdge>
            {notice ? (
              <div className="shrink-0 px-[var(--workspace-content-gutter)] pb-2">
                <UiInlineNotice
                  action={workDirMissing ? {
                    icon: <FolderSearch className="h-3.5 w-3.5" />,
                    label: t("project.work_dir_repick"),
                    onClick: () => setRepicking(true),
                  } : undefined}
                  message={notice.message}
                  title={notice.title}
                  tone={notice.tone}
                />
              </div>
            ) : null}
            <section
              aria-label={t("project.coordinator_title")}
              className="nexus-room-conversation-reading-edge flex min-h-0 min-w-0 flex-1 flex-col"
              data-room-conversation-reading-edge="true"
            >
              <ProjectCoordinatorPanel
                onOpenThread={handleOpenTasks}
                onOpenWorkspaceFile={handleOpenWorkspaceFile}
                project={project}
              />
            </section>
          </div>
        )}
        {mainAgent ? (
          <RoomWorkbenchPanel
            activeWorkspacePath={null}
            composerDraftScopeKey={project.coordinator_session_key || null}
            currentAgent={mainAgent}
            deliverablesScope={deliverablesScope}
            filesUnavailableFallback={filesUnavailableFallback}
            hasScheduled
            hasSubagentTasks={false}
            hasTasks
            hasWorkGraph={false}
            isDm
            narrow={narrow}
            onBindTerminalTab={handleBindTerminalTab}
            onClosePanel={handleCloseWorkbench}
            onCloseTab={handleCloseTab}
            onOpenBrowser={handleOpenBrowser}
            onOpenDeliverables={handleOpenDeliverables}
            onOpenFiles={handleOpenFiles}
            onOpenScheduled={handleOpenScheduled}
            onOpenSubagents={noop}
            onOpenTasks={handleOpenTasks}
            onOpenTerminal={handleOpenTerminal}
            onOpenWorkGraph={noop}
            onOpenWorkspaceFile={handleOpenWorkspaceFile}
            onSelectTab={handleSelectTab}
            onSidePanelWidthChange={setWidthPercent}
            onToggleExpand={handleToggleExpand}
            onUpdateBrowserTab={handleUpdateBrowserTab}
            roomMembers={roomMembers}
            scheduledScope={scheduledScope}
            sidePanelWidthPercent={widthPercent}
            subagentTaskSource={null}
            threadsScope={threadsScope}
            workbench={workbench}
          />
        ) : null}
        <ProjectSettingsDialog
          initialSection={settingsSection ?? undefined}
          onClose={() => setSettingsSection(null)}
          onDeleted={onDeleted}
          onRepickWorkDir={() => {
            setSettingsSection(null);
            setRepicking(true);
          }}
          onUpdated={onUpdated}
          open={settingsSection !== null}
          project={project}
        />
        <ProjectWorkDirRepickDialog
          onClose={() => setRepicking(false)}
          onUpdated={onUpdated}
          project={repicking ? project : null}
        />
      </div>
    </WorkspaceFileScopeProvider>
  );
}
