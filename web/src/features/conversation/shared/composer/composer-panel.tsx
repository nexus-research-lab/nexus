"use client";

/**
 * INPUT: 当前会话草稿、投递能力、Goal/附件动作、人工介入与 runtime 状态。
 * OUTPUT: 稳定 Composer 壳与互斥输入/人工确认；队列及工作图选择器临时交互按完整 Session 草稿作用域隔离。
 * POS: DM 与 Room 共用 Composer 的纯视图装配入口。
 */

import { memo } from "react";

import { useResettableState } from "@/shared/lib/react/use-resettable-state";
import { cn } from "@/shared/ui/class-name";
import { useI18n } from "@/shared/i18n/i18n-context";

import { CONVERSATION_COMPOSER_LANE_CLASS_NAME } from "../conversation-panel-styles";
import { COMPOSER_ATTACHMENT_ACCEPT } from "./attachments/composer-attachments";
import { ComposerAttachmentList } from "./attachments/composer-local-attachments";
import { ComposerFooter } from "./components/footer/composer-footer";
import { ComposerSessionSettingsReliability } from "./components/footer/composer-session-settings-reliability";
import { ComposerInputRow } from "./components/composer-input-row";
import { ComposerLocalDirectories } from "./components/composer-local-directories";
import { ComposerPendingQueue } from "./components/pending-queue/composer-pending-queue";
import { WorkGraphDistillationPickerDialog } from "./components/workgraph-distillation-picker/workgraph-distillation-picker-dialog";
import {
  MAX_COMPOSER_INPUT_LENGTH,
  type ComposerPanelProps,
} from "./composer-model";
import {
  COMPOSER_COMPACT_LANE_CLASS_NAME,
  COMPOSER_SHELL_CLASS_NAME,
  getComposerInputRowPaddingClass,
} from "./composer-styles";
import { useComposerController } from "./controller/use-composer-controller";
import { useComposerInteractionHeightGuard } from "./use-composer-interaction-height-guard";

const ComposerPanelView = memo((props: ComposerPanelProps) => {
  const { t } = useI18n();
  const [isWorkGraphPickerOpen, setWorkGraphPickerOpen] = useResettableState(false,
    JSON.stringify([props.draftScopeKey, props.workGraphSessionKey, Boolean(props.interactionSurface)]));
  const {
    actions,
    attachments,
    localDirectories,
    mention,
    refs,
    sessionSettings,
    slashCommand,
    state,
  } = useComposerController(props);
  useComposerInteractionHeightGuard({
    active: Boolean(props.interactionSurface),
    elementRef: refs.composerShellRef,
    scopeKey: props.draftScopeKey,
  });

  return (
    <section
      data-tour-anchor={props.tourAnchor}
      className={cn(
        "bg-transparent",
        props.compact
          ? `${COMPOSER_COMPACT_LANE_CLASS_NAME} px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2`
          : `${CONVERSATION_COMPOSER_LANE_CLASS_NAME} px-3 pb-2 pt-2 sm:px-5 xl:px-6`,
      )}
    >
      {props.showActionMenu !== false ? (
        <input
          ref={refs.fileInputRef}
          accept={COMPOSER_ATTACHMENT_ACCEPT}
          aria-label={t("composer.choose_attachment_file")}
          className="hidden"
          multiple
          onChange={attachments.handleFileSelect}
          type="file"
        />
      ) : null}
      {props.workGraphSessionKey && !props.interactionSurface ? (
        <WorkGraphDistillationPickerDialog
          isOpen={isWorkGraphPickerOpen}
          onClose={() => setWorkGraphPickerOpen(false)}
          onUseCommand={(command) => actions.handleInputChange(command)}
        />
      ) : null}

      <div
        className="nexus-chat-composer-edge relative isolate"
        data-composer-edge="true"
      >
        <ComposerLocalDirectories
          controller={localDirectories}
          disabled={props.isLoading || state.runtimeActivity !== null}
        />
        {!props.interactionSurface ? (
          <ComposerSessionSettingsReliability controller={sessionSettings} />
        ) : null}
        <div
          ref={refs.composerShellRef}
          className={COMPOSER_SHELL_CLASS_NAME}
          data-composer-surface={
            props.interactionSurface ? "interaction" : "input"
          }
        >
          {props.interactionSurface ?? (
            <>
              <ComposerPendingQueue
                key={props.draftScopeKey}
                compact={props.compact}
                inputQueueItems={props.inputQueueItems}
                mode={props.queueMode ?? "queue"}
                onDeleteQueuedMessage={props.onDeleteQueuedMessage}
                onGuideQueuedMessage={props.onGuideQueuedMessage}
                onReorderQueueMessages={props.onReorderQueueMessages}
              />

              {props.showActionMenu !== false ? (
                <ComposerAttachmentList
                  attachments={attachments.attachments}
                  onRemove={attachments.removeAttachment}
                  previewResetKey={props.draftScopeKey}
                  removeLabel={t("composer.remove_attachment")}
                />
              ) : null}

              <ComposerInputRow
                input={{
                  disabled: state.isTextareaLocked,
                  onChange: actions.handleInputChange,
                  onCompositionEnd: actions.handleCompositionEnd,
                  onCompositionStart: actions.handleCompositionStart,
                  onKeyDown: actions.handleKeyDown,
                  onPaste: props.showActionMenu === false && !props.attachmentsDisabledReason
                    ? ignoreComposerPaste
                    : attachments.handlePaste,
                  placeholder: state.resolvedPlaceholder,
                  value: state.input,
                }}
                layout={{
                  paddingClassName: getComposerInputRowPaddingClass(
                    props.compact,
                    props.inputQueueItems.length > 0,
                    state.isGoalMode,
                  ),
                }}
                composerShellRef={refs.composerShellRef}
                mention={{
                  active: mention.mentionActive,
                  filter: mention.mentionFilter,
                  items: mention.mentionTargetItems,
                  segments: mention.mentionSegments,
                  onClose: mention.closeMention,
                  onSelect: mention.selectMentionItem,
                }}
                slashCommand={{
                  active: slashCommand.isOpen,
                  activeIndex: slashCommand.activeIndex,
                  commands: slashCommand.commands,
                  mode: slashCommand.mode,
                  modelError: slashCommand.modelError,
                  modelItems: slashCommand.modelItems,
                  modelLoading: slashCommand.modelLoading,
                  modelQuery: slashCommand.modelQuery,
                  modelSearchRef: slashCommand.modelSearchRef,
                  onModelQueryChange: slashCommand.onModelQueryChange,
                  onModelQueryKeyDown: slashCommand.onModelQueryKeyDown,
                  onModelRetry: slashCommand.onModelRetry,
                  onClose: slashCommand.onClose,
                  onSelectModel: slashCommand.onSelectModel,
                  onSelectCommand: slashCommand.onSelectCommand,
                  onSelectSkill: slashCommand.onSelectSkill,
                  onSkillQueryChange: slashCommand.onSkillQueryChange,
                  onSkillQueryKeyDown: slashCommand.onSkillQueryKeyDown,
                  onSkillRetry: slashCommand.onSkillRetry,
                  skillError: slashCommand.skillError,
                  skillItems: slashCommand.skillItems,
                  skillLoading: slashCommand.skillLoading,
                  skillQuery: slashCommand.skillQuery,
                  skillSearchRef: slashCommand.skillSearchRef,
                  status: slashCommand.status,
                }}
                textareaRef={refs.textareaRef}
              />

              <ComposerFooter
                actionButtonRef={refs.actionButtonRef}
                activeError={state.activeError}
                canCreateGoal={state.canCreateGoal}
                canUseWorkGraphDistillations={Boolean(props.workGraphSessionKey)}
                charCount={state.charCount}
                contextUsage={props.contextUsage}
                contextUsageItems={props.contextUsageItems}
                goalModeExtra={props.goalModeExtra ?? null}
                goalScopeLabel={props.goalScopeLabel}
                historyIndex={state.historyIndex}
                inputHistoryLength={state.inputHistoryLength}
                isActionMenuOpen={state.isActionMenuOpen}
                isGoalConfirming={state.isGoalConfirming}
                isGoalCreating={state.isGoalCreating}
                isGoalMode={state.isGoalMode}
                isNearLimit={state.isNearLimit}
                isOverLimit={state.isOverLimit}
                isPreparingAttachments={state.isPreparingAttachments}
                maxLength={MAX_COMPOSER_INPUT_LENGTH}
                localDirectoriesController={localDirectories}
                onActionMenuClose={() => actions.setIsActionMenuOpen(false)}
                onActionMenuToggle={() => {
                  actions.setIsActionMenuOpen((current) => !current);
                }}
                onAttachmentSelect={actions.openAttachmentPicker}
                onCancelGoal={actions.cancelGoalInput}
                onGoalToggle={actions.toggleGoalInput}
                canUsePlan={slashCommand.canUsePlan}
                isPlanMode={slashCommand.isPlanMode}
                onPlanToggle={actions.togglePlanInput}
                onWorkGraphDistillationsSelect={() => {
                  actions.setIsActionMenuOpen(false);
                  setWorkGraphPickerOpen(true);
                }}
                onLocalDirectorySelect={actions.openLocalDirectoryPicker}
                runtimeActivity={state.runtimeActivity}
                sessionSettingsController={sessionSettings}
                // 运行中只锁会换代工具面的 Connector/本机目录；模型、强度与权限照常可改，下一轮启动时由 runtime Reconfigure 生效。
                toolSurfaceLocked={
                  props.isLoading || state.runtimeActivity !== null
                }
                showActionMenu={props.showActionMenu !== false}
                submit={{
                  isDisabled: state.isSendDisabled,
                  shouldContinue: state.shouldContinue,
                  isGoalCreating: state.isGoalCreating,
                  isGoalMode: state.isGoalMode,
                  isPreparingAttachments: state.isPreparingAttachments,
                  onSend: actions.handleSend,
                  onStop: props.onStop,
                  sendLabel: state.sendButtonLabel,
                  shouldStop: state.shouldShowStopButton,
                  stopLabel: props.stopLabel ?? t("composer.stop_generation"),
                }}
              />
            </>
          )}
        </div>
      </div>
    </section>
  );
});

ComposerPanelView.displayName = "ComposerPanelView";

export function ComposerPanel(props: ComposerPanelProps) {
  return <ComposerPanelView {...props} />;
}

function ignoreComposerPaste(): void {}
