/**
 * INPUT: DM 会话 Frame、Feed、嵌入编辑器接待话术、Goal、Task 与 Composer 视图模型。
 * OUTPUT: 共享 viewport、仅 UI 接待说明及从 Composer 向上堆叠的对话布局；任务展开态沿精确会话隔离。
 * POS: DM 面板的纯视图层。
 */

import type { ComponentProps } from "react";

import {
  ComposerInteractionSurface,
  type ComposerInteractionSurfaceProps,
} from "@/features/conversation/shared/composer/components/interaction/composer-interaction-surface";
import { ComposerPanel } from "@/features/conversation/shared/composer/composer-panel";
import {
  ConversationPanelBottomArea,
  ConversationPanelLayout,
  ConversationPanelViewport,
  ConversationPanelViewportArea,
} from "@/features/conversation/shared/conversation-panel-layout";
import type { ConversationPanelFrameModel } from "@/features/conversation/shared/conversation-panel-model";
import { ConversationEmptyIntroduction } from "@/features/conversation/shared/conversation-empty-introduction";
import { ConversationHistoryLoadingState } from "@/features/conversation/shared/conversation-history-loading-state";
import { ConversationFeed } from "@/features/conversation/shared/feed/conversation-feed";
import { ExecutionProcessPanel } from "@/features/conversation/shared/execution/execution-process-panel";
import { GoalPanel } from "@/features/conversation/shared/goal/goal-panel";
import { ConversationSessionNavigator } from "@/features/conversation/shared/session-navigator/conversation-session-navigator";
import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";
import { isMainAgent } from "@/config/runtime-options";
import { UiAgentAvatar } from "@/shared/ui/display/avatar";
import {
  WorkspaceTaskPanel,
  type WorkspaceTaskSource,
} from "@/shared/ui/workspace/surface/workspace-task-strip";
import type { TodoItem } from "@/types/conversation/todo";

import type { DmEmbeddedEditorIntroduction } from "../dm-chat-panel-types";

export type DmChatComposerModel = Omit<
  ComponentProps<typeof ComposerPanel>,
  "compact"
>;
type FeedModel = ComponentProps<typeof ConversationFeed>;
type GoalPanelModel = Omit<ComponentProps<typeof GoalPanel>, "compact">;

export interface DmChatPanelViewModel extends ConversationPanelFrameModel {
  /** 空态中央头像与顶栏头像交接的 exact 会话身份。 */
  conversationId: string | null;
  embedded: boolean;
  embeddedIntroduction: (DmEmbeddedEditorIntroduction & {
    agentAvatar: string | null;
    agentName: string;
  }) | null;
  composer: DmChatComposerModel;
  composerInteraction: ComposerInteractionSurfaceProps;
  feed: FeedModel;
  goalPanel: GoalPanelModel;
  executionPanel: ComponentProps<typeof ExecutionProcessPanel> | null;
  taskSource?: WorkspaceTaskSource;
  todos: TodoItem[];
}

export function DmChatPanelView({
  model,
}: {
  model: DmChatPanelViewModel;
}) {
  const { isMobileLayout, viewport } = model;
  const currentInteraction = model.composerInteraction.permissions[0] ?? null;
  const interactionSurface = currentInteraction ? (
    <ComposerInteractionSurface {...model.composerInteraction} />
  ) : undefined;
  const timelineEmpty = model.feed.source.roundIds.length === 0
    && model.feed.source.liveRoundIds.length === 0;
  const leadingState = !model.embedded
    && model.sessionKey
    && model.isSessionLoading
    && timelineEmpty
    ? <ConversationHistoryLoadingState />
    : !model.embedded
    && model.sessionKey
    && !model.isSessionLoading
    && !model.viewport.isHistoryLoading
    && !model.composer.isLoading
    && model.composer.inputQueueItems.length === 0
    && timelineEmpty
    ? (
        <ConversationEmptyIntroduction
          agentAvatar={model.feed.renderer.currentAgentAvatar}
          agentName={model.feed.renderer.currentAgentName}
          conversationId={model.conversationId}
          isMain={isMainAgent(model.feed.renderer.workspaceAgentId)}
          kind="dm"
          onSelect={(prompt) => {
            return model.composer.onSendMessage(
              prompt,
              model.composer.defaultDeliveryPolicy,
            );
          }}
        />
      )
    : undefined;
  return (
    <ConversationPanelLayout>
      <ConversationPanelViewportArea
        navigator={!model.embedded && !isMobileLayout && model.sessionKey ? (
          <ConversationSessionNavigator
            {...model.navigator}
            className="absolute inset-y-0 left-3 z-20"
          />
        ) : undefined}
      >
        <ConversationPanelViewport
          floatingDockOccupied={!model.embedded && (
            model.executionPanel !== null || model.todos.length > 0
          )}
          isMobileLayout={isMobileLayout}
          tourAnchor={CONVERSATION_TOUR_ANCHORS.feed}
          viewport={viewport}
        >
          <ConversationFeed
            {...model.feed}
            leadingContent={model.embeddedIntroduction
              ? <EmbeddedEditorIntroduction {...model.embeddedIntroduction} />
              : leadingState}
          />
        </ConversationPanelViewport>
      </ConversationPanelViewportArea>
      <ConversationPanelBottomArea
        activity={!model.embedded ? (
          model.executionPanel
            ? <ExecutionProcessPanel {...model.executionPanel} />
            : model.todos.length > 0
            ? (
                <WorkspaceTaskPanel
                  scopeKey={model.sessionKey ?? undefined}
                  source={model.taskSource}
                  todos={model.todos}
                />
              )
            : undefined
        ) : undefined}
        goal={!model.embedded ? <GoalPanel {...model.goalPanel} compact={isMobileLayout} /> : undefined}
        isMobileLayout={isMobileLayout}
        isReconciling={model.isSessionLoading}
        onReconcile={model.reconcileConversation}
        providerWarningVisible={model.providerWarningVisible}
        reliability={model.reliability}
        roundIndexResource={model.roundIndexResource}
        scrollToLatest={model.scrollToLatest}
      >
        <ComposerPanel
          {...model.composer}
          compact={isMobileLayout}
          interactionIdentity={currentInteraction?.request_id ?? null}
          interactionSurface={interactionSurface}
        />
      </ConversationPanelBottomArea>
    </ConversationPanelLayout>
  );
}

function EmbeddedEditorIntroduction({
  agentAvatar,
  agentName,
  description,
  examples,
  examplesLabel,
  footer,
  title,
}: NonNullable<DmChatPanelViewModel["embeddedIntroduction"]>) {
  return (
    <section
      aria-label={title}
      className="pb-2 pt-1"
      data-embedded-editor-introduction
    >
      <div className="flex min-w-0 items-center gap-2">
        <UiAgentAvatar avatar={agentAvatar} name={agentName} size="sm" />
        <span className="truncate text-sm font-medium text-(--text-strong)">
          {agentName}
        </span>
      </div>
      <div className="ml-9 mt-2.5 min-w-0 text-sm leading-5.5 text-(--text-muted)">
        <p className="font-medium text-(--text-strong)">{title}</p>
        <p className="mt-1">{description}</p>
        {examples.length ? (
          <>
            {examplesLabel ? <p className="mt-4 text-xs font-medium text-(--text-soft)">{examplesLabel}</p> : null}
            <ul className="mt-2.5 space-y-2">
              {examples.map((example) => (
                <li
                  className="border-l-2 border-[color:color-mix(in_srgb,var(--primary)_44%,var(--divider-subtle-color))] pl-3 text-(--text-strong)"
                  key={example}
                >
                  “{example}”
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {footer ? <p className="mt-4 text-xs text-(--text-soft)">{footer}</p> : null}
      </div>
    </section>
  );
}
