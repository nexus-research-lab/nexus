/**
 * INPUT: Composer 视图能力、Session 草稿作用域、聊天历史作用域及投递动作。
 * OUTPUT: 草稿、附件、键盘、发送/继续与 textarea 焦点的统一视图模型；Plan 仅在发送边界编码为 /plan。
 * POS: Shared Composer 的顶层交互编排入口。
 */
import { useCallback, useLayoutEffect, useRef } from "react";

import { supportsNativeFieldSizing, useTextareaHeight } from "@/shared/lib/react/use-textarea-height";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { Agent } from "@/types/agent/agent";
import type { CommandCatalogData } from "@/types/generated/protocol";

import { useComposerAttachments } from "../attachments/use-composer-attachments";
import type { ComposerPanelProps } from "../composer-model";
import { focusComposerInputAtEnd } from "./composer-textarea";
import { COMPOSER_TEXTAREA_MAX_HEIGHT_PX, COMPOSER_TEXTAREA_MIN_HEIGHT_PX } from "../composer-styles";
import { useComposerHistory } from "../use-composer-history";
import { useComposerMention } from "../use-composer-mention";
import { useComposerSlashCommand } from "../use-composer-slash-command";
import { buildComposerViewState } from "./composer-controller-model";
import { useComposerContinuation } from "./use-composer-continuation";
import { useComposerDraft } from "./use-composer-draft";
import { useComposerGoalActions } from "./use-composer-goal-actions";
import { useComposerKeyboard } from "./use-composer-keyboard";
import { useComposerLocalDirectories } from "./use-composer-local-directories";
import { useComposerMessageSubmit } from "./use-composer-message-submit";
import { useComposerSessionSettings } from "./use-composer-session-settings";

const EMPTY_ROOM_MEMBERS: Agent[] = [];
const EMPTY_COMMAND_CATALOG: CommandCatalogData = {
  commands: [],
  status: "unavailable",
};

export function useComposerController({
  commandCatalog = EMPTY_COMMAND_CATALOG,
  continuationMessages = [],
  continuationReady = false,
  workGraphSessionKey,
  onGuideQueuedMessage,
  attachmentsDisabledReason,
  defaultPlaceholder,
  defaultDeliveryPolicy,
  draftScopeKey,
  goalCreateDisabledReason = null,
  historyScopeKey,
  inputMinHeight = COMPOSER_TEXTAREA_MIN_HEIGHT_PX,
  inputQueueItems,
  interactionIdentity = null,
  isLoading,
  localDirectorySessionKey,
  onCreateGoal,
  onEnqueueMessage,
  onPrepareAttachments,
  onSendMessage,
  onStop,
  queueWhenSessionBusy = true,
  roomMembers = EMPTY_ROOM_MEMBERS,
  runtimeKind,
  runtimePhase,
  sessionSettings,
}: ComposerPanelProps) {
  const { t } = useI18n();
  const sessionSettingsController = useComposerSessionSettings(
    sessionSettings,
  );
  const localDirectories = useComposerLocalDirectories(
    localDirectorySessionKey,
  );
  const draft = useComposerDraft(draftScopeKey);
  const {
    setAttachments,
    setActionMenuOpen,
    setGoalError,
    setInput,
    setSelectedTargetIDs,
    state: draftState,
  } = draft;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const actionButtonRef = useRef<HTMLButtonElement>(null);
  const composerShellRef = useRef<HTMLDivElement>(null);
  const focusTextareaAtEnd = useCallback(() => {
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (textarea) {
        focusComposerInputAtEnd(textarea);
      }
    });
  }, []);
  const isGoalMode = draftState.inputMode === "goal";
  const attachments = useComposerAttachments({
    disabledReason: attachmentsDisabledReason,
    attachments: draftState.attachments,
    isGoalMode,
    onGoalAttachmentRejected: setGoalError,
    onPrepareAttachments,
    setAttachments,
  });
  const {
    attachmentError,
    clearAttachmentError,
  } = attachments;
  const mention = useComposerMention({
    draftScopeKey,
    input: draftState.input,
    isGoalMode,
    roomMembers,
    selectedTargetIDs: draftState.selectedTargetIDs,
    setInput,
    setSelectedTargetIDs,
    textareaRef,
  });
  const slashCommand = useComposerSlashCommand({
    catalog: commandCatalog,
    isPlanMode: draftState.inputMode === "plan",
    onPlanToggle: draft.togglePlan,
    input: draftState.input,
    isGoalMode,
    runtimeKind,
    setInput,
    textareaRef,
  });
  const { updateMentionForInput } = mention;
  const { updateForInput: updateSlashCommandForInput } = slashCommand;
  const history = useComposerHistory({
    clearError: clearAttachmentError,
    input: draftState.input,
    onRecall: focusTextareaAtEnd,
    scopeKey: historyScopeKey,
    setInput,
  });

  useTextareaHeight(textareaRef, draftState.input, {
    minHeight: inputMinHeight,
    maxHeight: Math.max(inputMinHeight, COMPOSER_TEXTAREA_MAX_HEIGHT_PX),
  });

  const focusTextarea = useCallback(() => {
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, []);
  // 输入框在人工确认期间常驻：确认卡出现时不抢走用户正在输入或卡内控件的焦点，
  // 只在切换 Session 或最后一个确认完成后把焦点交还正文末尾。
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (textarea && !interactionIdentity) {
      focusComposerInputAtEnd(textarea);
    }
  }, [draftScopeKey, interactionIdentity]);

  const resetTextareaHeight = useCallback(() => {
    // 原生按内容定高时清空正文即回缩，写入 0px 反而会把输入框压扁。
    if (textareaRef.current && !supportsNativeFieldSizing()) {
      textareaRef.current.style.height = "0px";
    }
  }, []);
  const submitMessage = useComposerMessageSubmit({
    attachmentCount: attachments.attachments.length,
    claimDraftSubmission: draft.claimMessageSubmission,
    clearAttachmentError,
    defaultDeliveryPolicy,
    input: draftState.inputMode === "plan" ? `/plan ${draftState.input}` : draftState.input,
    isLoading,
    isPreparingAttachments: attachments.isPreparingAttachments,
    onEnqueueMessage,
    onSendMessage,
    prepareAttachments: attachments.prepareAttachments,
    queueItemCount: inputQueueItems.length,
    queueWhenSessionBusy,
    quote: draftState.quote ?? null,
    recordHistory: history.record,
    resetTextareaHeight,
    restoreFailedDraftSubmission: draft.restoreFailedMessageSubmission,
    runtimePhase,
    targetAgentIDs: mention.selectedTargetIDs,
  });
  const goal = useComposerGoalActions({
    closeMention: mention.closeMention,
    draft,
    fallbackErrorMessage: t("composer.goal_create_failed"),
    failureImpact: t("composer.goal_not_applied_impact"),
    failureNextStep: t("composer.goal_not_applied_next_step"),
    focusTextarea,
    goalCreateDisabledReason,
    onCreateGoal,
  });
  const { submitGoal } = goal;
  const continuation = useComposerContinuation({
    scope: draftScopeKey,
    sessionKey: workGraphSessionKey,
    messages: continuationMessages,
    memberIds: workGraphSessionKey?.startsWith("room:") || roomMembers.length ? roomMembers.map((member) => member.agent_id) : undefined,
    ready: continuationReady && !isLoading && (!runtimePhase || runtimePhase === "idle")
      && !interactionIdentity && !attachments.isPreparingAttachments
      && !sessionSettingsController.saving && !localDirectories.saving,
    inputQueueItems, onSendMessage, onGuideQueuedMessage,
  });
  const shouldContinue = continuation.available && draftState.inputMode === "message"
    && !draftState.input.trim() && attachments.attachments.length === 0 && !draftState.quote
    && !isLoading && (!runtimePhase || runtimePhase === "idle");
  const handleSend = useCallback(async () => {
    if (sessionSettingsController.saving || localDirectories.saving) {
      return;
    }
    if (shouldContinue) {
      await continuation.run();
    } else if (isGoalMode) {
      await submitGoal();
    } else {
      await submitMessage();
    }
  }, [
    shouldContinue,
    continuation,
    isGoalMode,
    localDirectories.saving,
    sessionSettingsController.saving,
    submitGoal,
    submitMessage,
  ]);
  const keyboard = useComposerKeyboard({
    historyIndex: history.index,
    historyItemCount: history.itemCount,
    isLoading,
    mentionActive: mention.mentionActive,
    onSlashCommandKeyDown: slashCommand.handleCommandKeyDown,
    onSend: handleSend,
    onStop,
    recallNext: history.recallNext,
    recallPrevious: history.recallPrevious,
    slashCommandActive: slashCommand.isOpen,
  });

  const handleInputChange = useCallback((value: string) => {
    setInput(value);
    if (attachmentError) {
      clearAttachmentError();
    }
    if (draftState.goalError) {
      setGoalError(null);
    }
    updateMentionForInput(value);
    updateSlashCommandForInput(value);
  }, [
    attachmentError,
    clearAttachmentError,
    draftState.goalError,
    setGoalError,
    setInput,
    updateSlashCommandForInput,
    updateMentionForInput,
  ]);
  const openAttachmentPicker = useCallback(() => {
    setActionMenuOpen(false);
    fileInputRef.current?.click();
  }, [setActionMenuOpen]);
  const openLocalDirectoryPicker = useCallback(() => {
    setActionMenuOpen(false);
    void localDirectories.chooseDirectory();
  }, [localDirectories, setActionMenuOpen]);

  const state = buildComposerViewState({
    // 引用片段与附件一样可单独发送。
    attachmentCount: attachments.attachments.length + (draftState.quote ? 1 : 0),
    attachmentError,
    canCreateGoal: goal.canCreateGoal,
    copy: {
      defaultPlaceholder: defaultPlaceholder ?? t("composer.default_placeholder"),
      goalConfirm: t("composer.goal_confirm"),
      goalPlaceholder: t("composer.goal_placeholder"),
      sendMessage: t("composer.send_message"),
    },
    goalCreateBlockedReason: goal.blockedReason,
    goalError: draftState.goalError,
    historyIndex: history.index,
    historyItemCount: history.itemCount,
    input: draftState.input,
    inputMode: draftState.inputMode,
    isActionMenuOpen: draftState.isActionMenuOpen,
    isGoalConfirming: draftState.isGoalConfirming,
    isGoalCreating: draftState.isGoalCreating,
    isLoading,
    isPreparingAttachments: attachments.isPreparingAttachments,
    isSessionSettingsSaving:
      sessionSettingsController.saving || localDirectories.saving,
    hasStopAction: Boolean(onStop),
    queueItemCount: inputQueueItems.length,
    runtimePhase,
  });

  return {
    refs: {
      actionButtonRef,
      composerShellRef,
      fileInputRef,
      textareaRef,
    },
    sessionSettings: sessionSettingsController,
    localDirectories,
    quote: {
      clear: () => draft.setQuote(null),
      text: draftState.quote ?? null,
    },
    state: {
      ...state,
      shouldContinue,
      isSendDisabled: shouldContinue ? continuation.disabled : state.isSendDisabled,
      sendButtonLabel: shouldContinue ? continuation.label : state.sendButtonLabel,
      activeError: state.activeError ?? (shouldContinue ? continuation.error : null),
    },
    attachments: {
      attachments: attachments.attachments,
      handleFileSelect: attachments.handleFileSelect,
      handlePaste: attachments.handlePaste,
      removeAttachment: attachments.removeAttachment,
    },
    mention: {
      closeMention: mention.closeMention,
      mentionActive: mention.mentionActive,
      mentionFilter: mention.mentionFilter,
      mentionTargetItems: mention.mentionTargetItems,
      mentionSegments: mention.mentionSegments,
      selectMentionItem: mention.selectMentionItem,
    },
    slashCommand: {
      canUsePlan: slashCommand.canUsePlan,
      isPlanMode: slashCommand.isPlanMode,
      active: slashCommand.isOpen,
      activeIndex: slashCommand.activeIndex,
      commands: slashCommand.commands,
      mode: slashCommand.mode,
      isOpen: slashCommand.isOpen,
      modelError: slashCommand.modelError,
      modelItems: slashCommand.modelItems,
      modelLoading: slashCommand.modelLoading,
      modelQuery: slashCommand.modelQuery,
      modelSearchRef: slashCommand.modelSearchRef,
      onModelQueryChange: slashCommand.setModelQuery,
      onModelQueryKeyDown: slashCommand.handleModelSearchKeyDown,
      onModelRetry: slashCommand.retryModels,
      onClose: slashCommand.close,
      onSelectModel: slashCommand.selectModel,
      onSelectCommand: slashCommand.selectCommand,
      onSelectSkill: slashCommand.selectSkill,
      onSkillQueryChange: slashCommand.setSkillQuery,
      onSkillQueryKeyDown: slashCommand.handleSkillSearchKeyDown,
      onSkillRetry: slashCommand.retrySkills,
      skillError: slashCommand.skillError,
      skillItems: slashCommand.skillItems,
      skillLoading: slashCommand.skillLoading,
      skillQuery: slashCommand.skillQuery,
      skillSearchRef: slashCommand.skillSearchRef,
      status: slashCommand.status,
    },
    actions: {
      cancelGoalInput: goal.cancelGoalInput,
      handleCompositionEnd: keyboard.handleCompositionEnd,
      handleCompositionStart: keyboard.handleCompositionStart,
      handleInputChange,
      handleKeyDown: keyboard.handleKeyDown,
      handleSend,
      openAttachmentPicker,
      openLocalDirectoryPicker,
      setIsActionMenuOpen: setActionMenuOpen,
      toggleGoalInput: goal.toggleGoalInput,
      togglePlanInput: slashCommand.togglePlanInput,
    },
  };
}
