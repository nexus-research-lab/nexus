/**
 * INPUT: Room 会话 Frame、Feed、Goal、Task 与 Composer 视图模型。
 * OUTPUT: 复用 ConversationChatPanelShell 的 Room 群聊面板视图。
 * POS: Group Chat 面板的纯视图层。
 */

import type { ComponentProps } from "react";
import { LoaderCircle, LockKeyhole } from "lucide-react";

import type { ComposerInteractionSurfaceProps } from "@/features/conversation/shared/composer/components/interaction/composer-interaction-surface";
import type { ComposerPanel } from "@/features/conversation/shared/composer/composer-panel";
import { ConversationChatPanelShell } from "@/features/conversation/shared/conversation-chat-panel-shell";
import { ConversationEmptyIntroduction } from "@/features/conversation/shared/conversation-empty-introduction";
import { ConversationHistoryLoadingState } from "@/features/conversation/shared/conversation-history-loading-state";
import { ConversationPanelLayout } from "@/features/conversation/shared/conversation-panel-layout";
import type { ConversationPanelFrameModel } from "@/features/conversation/shared/conversation-panel-model";
import { ExecutionProcessPanel } from "@/features/conversation/shared/execution/execution-process-panel";
import {
  AgentHandoffStatusProvider,
  type AgentHandoffStatusMap,
} from "@/features/conversation/shared/message/agent-handoff-status-context";
import { useI18n } from "@/shared/i18n/i18n-context";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { getConversationActivityChipClassName } from "@/shared/ui/workspace/surface/conversation-activity-chip-styles";

import { GroupConversationFeed } from "../../feed/group-conversation-feed";
import type { GroupConversationFeedProps } from "../../feed/group-conversation-feed-model";
import { GroupConversationEmptyState } from "../../group-conversation-empty-state";
import { RoomGoalPanel } from "../../room-goal-panel";
import { RoomGoalLeadControl, type RoomGoalLeadControlProps } from "./room-goal-lead-control";

export type GroupChatComposerModel = Omit<ComponentProps<typeof ComposerPanel>, "compact" | "goalModeExtra">;
type GoalPanelModel = Omit<ComponentProps<typeof RoomGoalPanel>, "isMobileLayout">;

export interface GroupChatPanelViewModel extends ConversationPanelFrameModel {
  collaborationActivity: "active" | "queued" | null;
  composer: GroupChatComposerModel;
  composerInteraction: ComposerInteractionSurfaceProps;
  executionPanel: ComponentProps<typeof ExecutionProcessPanel> | null;
  feed: GroupConversationFeedProps;
  goalLead: RoomGoalLeadControlProps;
  goalPanel: GoalPanelModel;
  handoffStatuses: AgentHandoffStatusMap;
  onCreateConversation: (title?: string) => void | Promise<string | null>;
}

export function GroupChatPanelView({ model }: { model: GroupChatPanelViewModel }) {
  if (!model.sessionKey) {
    return (
      <ConversationPanelLayout>
        <GroupConversationEmptyState onCreateConversation={model.onCreateConversation} />
      </ConversationPanelLayout>
    );
  }
  const timelineEmpty = model.feed.source.roundIds.length === 0 && model.feed.source.liveRoundIds.length === 0;
  const leadingState = model.isSessionLoading && timelineEmpty
    ? <ConversationHistoryLoadingState />
    : !model.isSessionLoading
      && !model.viewport.isHistoryLoading
      && !model.composer.isLoading
      && model.composer.inputQueueItems.length === 0
      && timelineEmpty
      ? (
        <ConversationEmptyIntroduction
          kind="room"
          onSelect={(prompt) => model.composer.onSendMessage(prompt, model.composer.defaultDeliveryPolicy)}
        />
      )
      : undefined;

  return (
    <ConversationPanelLayout>
      <ConversationChatPanelShell
        activity={model.executionPanel
          ? <ExecutionProcessPanel {...model.executionPanel} />
          : model.collaborationActivity
            ? <RoomCollaborationActivity state={model.collaborationActivity} />
            : undefined}
        composer={model.composer}
        composerInteraction={model.composerInteraction}
        feed={(
          <AgentHandoffStatusProvider statuses={model.handoffStatuses}>
            <GroupConversationFeed {...model.feed} leadingContent={leadingState} />
          </AgentHandoffStatusProvider>
        )}
        floatingDockOccupied={model.executionPanel !== null || model.collaborationActivity !== null}
        frame={model}
        goal={<RoomGoalPanel {...model.goalPanel} isMobileLayout={model.isMobileLayout} />}
        goalModeExtra={<RoomGoalLeadControl {...model.goalLead} />}
      />
    </ConversationPanelLayout>
  );
}

function RoomCollaborationActivity({ state }: { state: "active" | "queued" }) {
  const { t } = useI18n();
  return (
    <aside
      aria-label={t("room.collaboration_activity_label")}
      aria-live="polite"
      className={getConversationActivityChipClassName("flex min-w-0 max-w-[460px] items-center gap-1.5 px-2 text-(--text-muted)")}
      data-room-collaboration-activity={state}
    >
      <LockKeyhole aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">
        {t(state === "active" ? "room.collaboration_activity_active" : "room.collaboration_activity_queued")}
      </span>
      <LoaderCircle aria-hidden="true" className={getUiSpinnerClassName({ size: "xs", tone: "muted" })} />
    </aside>
  );
}
