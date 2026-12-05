/**
 * INPUT: DM 会话 Frame、Feed、嵌入编辑器接待话术、Goal 与 Composer 视图模型；计划清单在 Feed 里原位显示。
 * OUTPUT: 复用 ConversationChatPanelShell 的 DM 对话布局。
 * POS: DM 面板的纯视图层。
 */

import { isMainAgent } from "@/config/runtime-options";
import { ConversationChatPanelShell } from "@/features/conversation/shared/conversation-chat-panel-shell";
import { ConversationEmptyIntroduction } from "@/features/conversation/shared/conversation-empty-introduction";
import { ConversationHistoryLoadingState } from "@/features/conversation/shared/conversation-history-loading-state";
import { ConversationPanelLayout } from "@/features/conversation/shared/conversation-panel-layout";
import { ExecutionProcessPanel } from "@/features/conversation/shared/execution/execution-process-panel";
import { ConversationFeed } from "@/features/conversation/shared/feed/conversation-feed";
import { GoalPanel } from "@/features/conversation/shared/goal/goal-panel";
import { CONVERSATION_TOUR_ANCHORS } from "@/features/onboarding/tours/conversation-tour";
import { UiAgentAvatar } from "@/shared/ui/display/avatar";

import { projectDmConversationContent, type DmChatPanelViewModel } from "./dm-chat-panel-view-model";

export function DmChatPanelView({ model }: { model: DmChatPanelViewModel }) {
  const { showIntroduction, timelineEmpty } = projectDmConversationContent(model);
  const leadingState = !model.embedded && model.sessionKey && model.isSessionLoading && timelineEmpty
    ? <ConversationHistoryLoadingState />
    : showIntroduction
      ? (
        <ConversationEmptyIntroduction
          agentAvatar={model.feed.renderer.currentAgentAvatar}
          agentName={model.feed.renderer.currentAgentName}
          content={model.introduction}
          conversationId={model.conversationId}
          isMain={isMainAgent(model.feed.renderer.workspaceAgentId)}
          kind="dm"
          onSelect={(prompt) => model.composer.onSendMessage(prompt, model.composer.defaultDeliveryPolicy)}
        />
      )
      : undefined;

  return (
    <ConversationPanelLayout>
      <ConversationChatPanelShell
        activity={!model.embedded && model.executionPanel ? <ExecutionProcessPanel {...model.executionPanel} /> : undefined}
        composer={model.composer}
        composerInteraction={model.composerInteraction}
        feed={(
          <ConversationFeed
            {...model.feed}
            leadingContent={model.embeddedIntroduction
              ? <EmbeddedEditorIntroduction {...model.embeddedIntroduction} />
              : leadingState}
          />
        )}
        floatingDockOccupied={!model.embedded && model.executionPanel !== null}
        frame={model}
        goal={!model.embedded ? <GoalPanel {...model.goalPanel} compact={model.isMobileLayout} /> : undefined}
        hideNavigator={model.embedded}
        tourAnchor={CONVERSATION_TOUR_ANCHORS.feed}
      />
    </ConversationPanelLayout>
  );
}

function EmbeddedEditorIntroduction({
  agentAvatar, agentName, description, examples, examplesLabel, footer, title,
}: NonNullable<DmChatPanelViewModel["embeddedIntroduction"]>) {
  return (
    <section aria-label={title} className="pb-2 pt-1" data-embedded-editor-introduction>
      <div className="flex min-w-0 items-center gap-2">
        <UiAgentAvatar avatar={agentAvatar} name={agentName} size="sm" />
        <span className="truncate text-sm font-medium text-(--text-strong)">{agentName}</span>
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
