// INPUT: Room/DM 的 Workspace 选择、当前相对路径、成员身份与面板布局状态。
// OUTPUT: 响应式 Workspace 工作面；专注时保留同 Agent 目录状态，堆叠/专注时停用横向调整。
// POS: Conversation Workspace 组合层；不拥有文件事务或公共 Breadcrumb 视觉。
"use client";

import { useRef, useState } from "react";

import { WorkspaceFilePreviewPanel } from "@/features/conversation/shared/editor/workspace-file-preview-panel";
import { useWorkspaceFileScope } from "@/hooks/agent/workspace-file-scope";
import { useMediaQuery } from "@/shared/lib/react/dom-hooks";
import { useResettableState } from "@/shared/lib/react/state-hooks";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { useI18n } from "@/shared/i18n/i18n-context";
import { FeedbackBannerViewport } from "@/shared/ui/feedback/feedback-banner-viewport";
import {
  WORKSPACE_PANEL_HEADER_HEIGHT_CLASS,
  WORKSPACE_PANEL_HEADER_PADDING_CLASS,
} from "@/shared/ui/workspace/surface/workspace-header-layout";
import { WorkspaceSurfaceView } from "@/shared/ui/workspace/surface/workspace-surface-view";
import type { Agent } from "@/types/agent/agent";

import { RoomAgentSwitcher } from "../surface/room-agent-switcher";
import { useRoomWorkspaceController } from "./controller/use-room-workspace-controller";
import {
  getWorkspaceFileLocationSegments,
  getWorkspaceRootLabel,
} from "./controller/workspace-path-model";
import { useWorkspaceFileListLayout } from "./view/use-workspace-file-list-layout";
import { WorkspaceDialogs } from "./view/workspace-dialogs";
import {
  WorkspaceDirectoryToolbar,
  WorkspaceFileBrowser,
} from "./view/workspace-file-browser";

interface RoomWorkspaceViewProps {
  activeWorkspacePath: string | null;
  agentId: string;
  composerDraftScopeKey: string | null;
  compact?: boolean;
  isDm: boolean;
  roomMembers: Agent[];
  onOpenWorkspaceFile: (path: string | null) => void;
}

export function RoomWorkspaceView({
  activeWorkspacePath,
  agentId,
  composerDraftScopeKey,
  compact = false,
  isDm,
  roomMembers,
  onOpenWorkspaceFile,
}: RoomWorkspaceViewProps) {
  const {t} = useI18n();
  const fileScope = useWorkspaceFileScope();
  const isStacked = useMediaQuery("(max-width: 639px)") && compact;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [previewHeaderTarget, setPreviewHeaderTarget] =
    useState<HTMLDivElement | null>(null);
  const [isPreviewFocused, setIsPreviewFocused] = useResettableState(
    false,
    activeWorkspacePath ? "has-path" : "no-path",
  );
  const fileListLayout = useWorkspaceFileListLayout(!isStacked && !isPreviewFocused);
  const controller = useRoomWorkspaceController({
    activeWorkspacePath,
    agentId,
    composerDraftScopeKey,
    isDm,
    onOpenWorkspaceFile,
    fileInputRef,
    roomMembers,
  });

  const togglePreviewFocus = () => {
    setIsPreviewFocused((current) => !current);
    fileListLayout.stopResizing();
  };
  const agentSwitcher = !isDm && roomMembers.length > 1 ? (
    <RoomAgentSwitcher
      members={roomMembers}
      onSelect={controller.agent.onSelect}
      selectedId={controller.agent.selectedId}
      variant="panel"
    />
  ) : null;
  const viewAgent = roomMembers.find(
    (member) => member.agent_id === controller.agent.viewAgentId,
  );
  const workspaceRootLabel = fileScope?.kind === "project" && fileScope.rootLabel?.trim()
    ? fileScope.rootLabel.trim()
    : getWorkspaceRootLabel(
      viewAgent?.display_name,
      viewAgent?.name,
      t("room.workspace_title"),
    );
  const headerLocationSegments = activeWorkspacePath
    ? getWorkspaceFileLocationSegments(activeWorkspacePath, workspaceRootLabel)
    : [workspaceRootLabel];

  return (
    <>
      <input
        ref={fileInputRef}
        aria-label={t("room.workspace_action_upload")}
        className="hidden"
        multiple
        onChange={controller.fileInput.onChange}
        type="file"
      />

      <WorkspaceSurfaceView
        bodyClassName="px-0 py-0"
        bodyScrollable={false}
        contentClassName="flex h-full min-h-0 min-w-0"
        maxWidthClassName="max-w-none"
        title={t("room.workspace_title")}
      >
        <div
          ref={fileListLayout.panelRef}
          className={cn(
            "flex h-full min-h-0 min-w-0 flex-1 flex-col",
            fileListLayout.isResizing && "cursor-col-resize select-none",
          )}
        >
          <div className={cn(
            "flex min-w-0 shrink-0 items-center border-b divider-subtle",
            WORKSPACE_PANEL_HEADER_HEIGHT_CLASS,
            WORKSPACE_PANEL_HEADER_PADDING_CLASS,
          )}>
            <div ref={setPreviewHeaderTarget} className="h-full min-w-0 flex-1">
              {!activeWorkspacePath ? (
                <div className="flex h-full min-w-0 items-center">
                  {agentSwitcher ?? (
                    <span className={cn("truncate", getUiTypographyClassName({ role: "metadata", tone: "muted" }))}>
                      {workspaceRootLabel}
                    </span>
                  )}
                </div>
              ) : null}
            </div>
            {!isPreviewFocused ? (
              <WorkspaceDirectoryToolbar controller={controller.browser} />
            ) : null}
          </div>

          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-1 px-2 xl:px-4",
              isStacked && "flex-col-reverse gap-3",
            )}
          >
            <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
              <WorkspaceFilePreviewPanel
                agentId={controller.agent.viewAgentId}
                className="h-full w-full"
                headerLeading={agentSwitcher}
                headerLocationSegments={headerLocationSegments}
                headerPortalTarget={previewHeaderTarget}
                isPreviewFocused={isPreviewFocused}
                onTogglePreviewFocus={togglePreviewFocus}
                path={activeWorkspacePath}
              />
            </div>

            <WorkspaceFileBrowser
              activePath={activeWorkspacePath}
              controller={controller.browser}
              hidden={isPreviewFocused}
              key={controller.browser.agentId}
              onResizeStart={fileListLayout.startResizing}
              resizeControl={fileListLayout.resizeControl}
              stacked={isStacked}
              width={fileListLayout.width}
            />
          </div>
        </div>
      </WorkspaceSurfaceView>

      <WorkspaceDialogs controller={controller.dialogs} />
      <FeedbackBannerViewport item={controller.feedback} />
    </>
  );
}
