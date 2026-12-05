/**
 * INPUT: 会话 Frame、Composer、待确认权限交互以及模式特定的 Feed / Activity / Goal 槽位。
 * OUTPUT: DM 与 Group 共用的对话面板结构（导航、滚动视口、Bottom Dock 与 Composer）。
 * POS: 对话主面板统一骨架；DM 与 Group 仅注入各自 Feed 与 Goal/Activity 槽位。
 */
"use client";

import type { ComponentProps, ReactNode } from "react";

import {
  ComposerInteractionSurface,
  type ComposerInteractionSurfaceProps,
} from "./composer/components/interaction/composer-interaction-surface";
import { ComposerPanel } from "./composer/composer-panel";
import {
  ConversationPanelBottomArea,
  ConversationPanelViewport,
  ConversationPanelViewportArea,
} from "./conversation-panel-layout";
import type { ConversationPanelFrameModel } from "./conversation-panel-model";
import { ConversationSessionNavigator } from "./session-navigator/conversation-session-navigator";

export interface ConversationChatPanelShellProps {
  activity?: ReactNode;
  composer: Omit<ComponentProps<typeof ComposerPanel>, "compact" | "goalModeExtra" | "interactionIdentity" | "interactionSurface">;
  composerInteraction: ComposerInteractionSurfaceProps;
  feed: ReactNode;
  floatingDockOccupied: boolean;
  frame: ConversationPanelFrameModel;
  goal?: ReactNode;
  goalModeExtra?: ReactNode;
  hideNavigator?: boolean;
  tourAnchor?: string;
}

export function ConversationChatPanelShell({
  activity,
  composer,
  composerInteraction,
  feed,
  floatingDockOccupied,
  frame,
  goal,
  goalModeExtra,
  hideNavigator = false,
  tourAnchor,
}: ConversationChatPanelShellProps) {
  const { isMobileLayout, viewport } = frame;
  const currentInteraction = composerInteraction.permissions[0] ?? null;
  const interactionSurface = currentInteraction
    ? <ComposerInteractionSurface {...composerInteraction} />
    : undefined;

  return (
    <>
      <ConversationPanelViewportArea
        navigator={!hideNavigator && !isMobileLayout && frame.sessionKey ? (
          <ConversationSessionNavigator
            {...frame.navigator}
            className="absolute inset-y-0 left-3 z-20"
          />
        ) : undefined}
      >
        <ConversationPanelViewport
          floatingDockOccupied={floatingDockOccupied}
          isMobileLayout={isMobileLayout}
          tourAnchor={tourAnchor}
          viewport={viewport}
        >
          {feed}
        </ConversationPanelViewport>
      </ConversationPanelViewportArea>
      <ConversationPanelBottomArea
        activity={activity}
        goal={goal}
        isMobileLayout={isMobileLayout}
        isReconciling={frame.isSessionLoading}
        onReconcile={frame.reconcileConversation}
        providerWarningVisible={frame.providerWarningVisible}
        reliability={frame.reliability}
        roundIndexResource={frame.roundIndexResource}
        scrollToLatest={frame.scrollToLatest}
      >
        <ComposerPanel
          {...composer}
          compact={isMobileLayout}
          goalModeExtra={goalModeExtra}
          interactionIdentity={currentInteraction?.request_id ?? null}
          interactionSurface={interactionSurface}
        />
      </ConversationPanelBottomArea>
    </>
  );
}
