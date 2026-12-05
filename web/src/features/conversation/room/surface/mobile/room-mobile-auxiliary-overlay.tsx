// INPUT: Room 当前辅助页、会话/Agent 数据、工作区路径与业务命令。
// OUTPUT: 共用窄窗模态外壳与平台页头的工作图或工作区表面。
// POS: Room 窄窗辅助页装配；不拥有各子页面的数据和事务真相。

import { ArrowLeft } from "lucide-react";

import type { ExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import {
  MOBILE_SHELL_HEADER_GUTTER_CLASS_NAME,
  MOBILE_SHELL_HEADER_HEIGHT_CLASS_NAME,
} from "@/shared/ui/layout/layout-constants";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { Agent } from "@/types/agent/agent";

import { RoomAuxiliaryTabContent } from "../room-auxiliary-tab-content";
import { RoomMobileOverlayFrame } from "./room-mobile-overlay-frame";

export type RoomMobileAuxiliaryTab = "workgraph" | "workspace";

interface RoomMobileAuxiliaryOverlayProps {
  activeTab: RoomMobileAuxiliaryTab | null;
  activeWorkspacePath: string | null;
  composerDraftScopeKey: string | null;
  currentAgent: Agent;
  executionResource: ExecutionResource;
  executionTaskRuns: ConversationTaskRun[];
  isDm: boolean;
  onClose: () => void;
  onOpenWorkspaceFile: (
    path: string | null,
    workspaceAgentId?: string | null,
  ) => void;
  roomMembers: Agent[];
}

export function RoomMobileAuxiliaryOverlay({
  activeTab,
  activeWorkspacePath,
  composerDraftScopeKey,
  currentAgent,
  executionResource,
  executionTaskRuns,
  isDm,
  onClose,
  onOpenWorkspaceFile,
  roomMembers,
}: RoomMobileAuxiliaryOverlayProps) {
  const { t } = useI18n();
  if (!activeTab) {
    return null;
  }

  const title = activeTab === "workspace"
    ? t("login.intro_workspace_title")
    : t("room.workgraph");

  return (
    <RoomMobileOverlayFrame key={activeTab} label={title} onClose={onClose}>
      <header
        className={cn(
          "flex shrink-0 items-center gap-2 border-b divider-subtle",
          MOBILE_SHELL_HEADER_HEIGHT_CLASS_NAME,
          MOBILE_SHELL_HEADER_GUTTER_CLASS_NAME,
        )}
        data-desktop-window-controls-leading
        data-desktop-window-drag-region
      >
        <UiIconButton
          aria-label={t("common.back")}
          className="shrink-0"
          onClick={onClose}
          shape="round"
          size="lg"
          variant="ghost"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        </UiIconButton>
        <h2 className={cn(
          "truncate",
          getUiTypographyClassName({ role: "sectionTitle", tone: "strong" }),
        )}>
          {title}
        </h2>
      </header>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <RoomAuxiliaryTabContent
          activeTab={activeTab}
          activeWorkspacePath={activeWorkspacePath}
          compact
          composerDraftScopeKey={composerDraftScopeKey}
          currentAgent={currentAgent}
          executionResource={executionResource}
          executionTaskRuns={executionTaskRuns}
          isDm={isDm}
          onClose={onClose}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
          roomMembers={roomMembers}
        />
      </div>
    </RoomMobileOverlayFrame>
  );
}
