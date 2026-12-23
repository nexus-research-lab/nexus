import { useCallback, useEffect, useState } from "react";

import { useComposerGoalSubmissionReconciliation } from "@/features/conversation/shared/composer/composer-goal-submission-reconciliation";
import { useReportConversationContent } from "@/features/conversation/shared/identity-avatar-handoff";
import { useConversationPanelEnvironment } from "@/features/conversation/shared/use-conversation-panel-environment";
import {
  buildConversationActivityPatch,
  type ConversationSnapshotBuildInput,
} from "@/features/conversation/shared/use-conversation-snapshot-reporter";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { SessionSnapshotPayload } from "@/types/conversation/conversation";

import { useRoomChatSession } from "../../../shared/room-chat-panel-core";
import {
  projectDmConversationContent,
  type DmChatPanelProps,
  type DmChatPanelViewModel,
} from "../view/dm-chat-panel-view-model";
import { buildDmChatPanelViewModel } from "./dm-chat-panel-projection";
import { useDesktopAssist } from "./use-desktop-assist";
import { useDmChatComposerModel } from "./use-dm-chat-composer-model";

export function useDmChatPanelModel({
  currentAgent, desktopAssist, embeddedEditor, executionResource, initialDraft, introduction,
  layout, onBusyChange, onConversationSnapshotChange, onExecutionTaskRunsChange,
  onInitialDraftConsumed, onOpenAgentContact, onOpenSubagentTask, onOpenWorkGraph,
  onOpenWorkspaceFile, onRoomEvent, runtimeKind, sessionIdentity,
}: DmChatPanelProps): DmChatPanelViewModel {
  const { t } = useI18n();
  const environment = useConversationPanelEnvironment(layout);
  const sessionKey = sessionIdentity?.session_key ?? null;
  const [goalRefreshSequence, setGoalRefreshSequence] = useState(0);
  const refreshGoal = useCallback(() => setGoalRefreshSequence((n) => n + 1), []);

  const buildSnapshot = useCallback(
    (input: ConversationSnapshotBuildInput): SessionSnapshotPayload => ({
      agent_id: sessionIdentity?.agent_id ?? null,
      conversation_id: sessionIdentity?.conversation_id ?? null,
      room_id: sessionIdentity?.room_id ?? null,
      room_session_id: sessionIdentity?.room_session_id ?? null,
      ...buildConversationActivityPatch(input),
      has_user_input: input.has_user_input,
      message_count: input.message_count,
      session_id: input.last_message.session_id ?? null,
      session_key: input.scope_key,
    }),
    [sessionIdentity],
  );

  const session = useRoomChatSession({
    buildSnapshot,
    chatType: "dm",
    debugName: "DmChatPanel",
    identity: sessionIdentity,
    initialScrollAnchor: embeddedEditor ? "top" : "bottom",
    onConversationSnapshotChange,
    onGoalEvent: refreshGoal,
    onRoomEvent,
    visibleAfterUnixMilli: embeddedEditor?.visibleAfterUnixMilli,
  });

  // Project coordinators, resident threads, external sessions and embedded editors
  // may share this component but cannot receive a sidebar delegation.
  const eligible = desktopAssist || (!embeddedEditor && sessionIdentity?.room_id &&
    sessionIdentity.room_session_id && sessionIdentity.chat_type === "dm" &&
    sessionIdentity.agent_id === currentAgent.agent_id);
  useDesktopAssist(eligible ? sessionKey : null, currentAgent, session.conversation, desktopAssist,
    environment.providerWarningVisible && !currentAgent.options?.model);

  useEffect(() => { onBusyChange?.(session.conversation.is_loading); }, [onBusyChange, session.conversation.is_loading]);
  useEffect(() => { onExecutionTaskRunsChange?.(session.taskRuns); }, [onExecutionTaskRunsChange, session.taskRuns]);

  const goalScopeLabel = t("dm.goal_scope");
  const composer = useDmChatComposerModel({
    agent: currentAgent,
    conversation: session.conversation,
    embeddedPlaceholder: embeddedEditor?.placeholder,
    goalScopeLabel,
    initialDraft: initialDraft ?? null,
    onInitialDraftConsumed,
    runtimeKind,
    scrollToBottom: session.scroll.scrollToBottom,
    sessionKey,
  });
  const reconcileGoalSubmission = useComposerGoalSubmissionReconciliation(
    composer.draftScopeKey,
    session.conversation.messages,
  );
  const rewriteLastUserMessage = session.conversation.rewrite_last_user_message;
  const handleEditLastUserMessage = useCallback(
    (messageId: string, content: string): void => { void rewriteLastUserMessage(messageId, content); },
    [rewriteLastUserMessage],
  );

  const model = buildDmChatPanelViewModel({
    composer,
    conversationId: sessionIdentity?.conversation_id ?? null,
    currentAgentAvatar: currentAgent.avatar ?? null,
    currentAgentName: currentAgent.name,
    embeddedIntroduction: embeddedEditor
      ? { ...embeddedEditor.introduction, agentAvatar: currentAgent.avatar ?? null, agentName: currentAgent.name }
      : null,
    environment,
    execution: executionResource,
    goal: { refreshSequence: goalRefreshSequence },
    goalScopeLabel,
    historyDividerLabel: t("message.history_above"),
    introduction: introduction ?? null,
    onEditLastUserMessage: handleEditLastUserMessage,
    onGoalChange: reconcileGoalSubmission,
    onOpenAgentContact,
    onOpenSubagentTask,
    onOpenWorkGraph,
    onOpenWorkspaceFile,
    session,
    workspaceAgentId: sessionIdentity?.agent_id ?? null,
  });
  useReportConversationContent(
    embeddedEditor ? null : model.conversationId,
    projectDmConversationContent(model).hasContent,
  );
  return model;
}
