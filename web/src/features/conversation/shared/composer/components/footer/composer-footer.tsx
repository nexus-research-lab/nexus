/**
 * INPUT: Composer 动作、运行态、输入元数据与提交投影。
 * OUTPUT: 普通模式左右两栏、Goal 模式控制/提交分栏及下一行状态；个人助理呈现（主窗口与项目对话）收起上下文占用环，保留权限模式与模型选择。
 * POS: Composer 壳内唯一的底部动作与状态布局。
 */

import { useConversationPresentation } from "@/features/conversation/shared/conversation-presentation";

import { COMPOSER_FOOTER_CLASS_NAME } from "../../composer-styles";
import { ComposerSubmitButton } from "../composer-submit-button";
import { ComposerFooterActions } from "./composer-footer-actions";
import { ComposerContextUsage } from "./composer-context-usage";
import { ComposerFooterMetadata } from "./composer-footer-metadata";
import type { ComposerFooterProps } from "./composer-footer-model";
import {
  ComposerSessionControls,
} from "./composer-session-controls";
import {
  ComposerFooterStatus,
  ComposerModeIndicator,
} from "./composer-footer-status";

export function ComposerFooter(props: ComposerFooterProps) {
  // 个人助理呈现（主窗口与项目对话）不放上下文占用环；权限模式与模型选择照常保留。
  const { personal } = useConversationPresentation();
  return (
    <div
      className={COMPOSER_FOOTER_CLASS_NAME}
      data-goal-mode={props.isGoalMode ? "true" : "false"}
      data-mode-active={props.isGoalMode || props.isPlanMode ? "true" : "false"}
    >
      <div className="nexus-chat-composer-footer-leading flex min-w-0 items-center gap-2">
        {props.showActionMenu ? (
          <ComposerFooterActions
            actionButtonRef={props.actionButtonRef}
            canCreateGoal={props.canCreateGoal}
            canUseWorkGraphDistillations={props.canUseWorkGraphDistillations}
            isActionMenuOpen={props.isActionMenuOpen}
            isGoalCreating={props.isGoalCreating}
            isGoalMode={props.isGoalMode}
            isPreparingAttachments={props.isPreparingAttachments}
            localDirectoriesController={props.localDirectoriesController}
            onActionMenuClose={props.onActionMenuClose}
            onActionMenuToggle={props.onActionMenuToggle}
            onAttachmentSelect={props.onAttachmentSelect}
            onGoalToggle={props.onGoalToggle}
            canUsePlan={props.canUsePlan}
            isPlanMode={props.isPlanMode}
            onPlanToggle={props.onPlanToggle}
            onWorkGraphDistillationsSelect={props.onWorkGraphDistillationsSelect}
            onLocalDirectorySelect={props.onLocalDirectorySelect}
            sessionSettingsController={props.sessionSettingsController}
            toolSurfaceLocked={props.toolSurfaceLocked}
          />
        ) : null}
        <ComposerSessionControls
          controller={props.sessionSettingsController}
          slot="leading"
        />
        <ComposerModeIndicator mode="plan" visible={props.isPlanMode} onCancel={props.onPlanToggle} extra={null} isCreating={false} scopeLabel="" />
        <ComposerModeIndicator
          mode="goal"
          extra={props.goalModeExtra}
          isCreating={props.isGoalCreating}
          onCancel={props.onCancelGoal}
          scopeLabel={props.goalScopeLabel}
          visible={props.isGoalMode}
        />
        <ComposerFooterStatus
          activeError={props.activeError}
          isGoalConfirming={props.isGoalConfirming}
          isGoalCreating={props.isGoalCreating}
          isPreparingAttachments={props.isPreparingAttachments}
          runtimeActivity={props.runtimeActivity}
        />
      </div>
      <div className="nexus-chat-composer-footer-trailing flex min-w-0 items-center justify-self-end gap-2 overflow-hidden">
        {personal ? null : (
          <ComposerContextUsage
            items={props.contextUsageItems}
            usage={props.contextUsage}
          />
        )}
        <ComposerSessionControls
          controller={props.sessionSettingsController}
          reserveSlot={personal}
          slot="trailing"
        />
        <ComposerFooterMetadata
          charCount={props.charCount}
          historyIndex={props.historyIndex}
          inputHistoryLength={props.inputHistoryLength}
          isNearLimit={props.isNearLimit}
          isOverLimit={props.isOverLimit}
          maxLength={props.maxLength}
        />
        <ComposerSubmitButton {...props.submit} />
      </div>
    </div>
  );
}
