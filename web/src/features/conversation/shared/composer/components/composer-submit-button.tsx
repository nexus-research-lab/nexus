// INPUT: Composer 发送、继续、Goal 创建、附件准备和停止执行状态。
// OUTPUT: 无底色的单一语义动作图标按钮及当前可访问名称和视觉状态。
// POS: Composer 提交动作投影；共享 UiButton 拥有基础 DOM 与视觉合同。

import type { ReactNode } from "react";
import { CornerDownLeft, Play, Target } from "lucide-react";

import { UiIconButton } from "@/shared/ui/button/button";
import { LoadingOrb } from "@/shared/ui/feedback/loading-orb";

export interface ComposerSubmitButtonProps {
  isDisabled: boolean;
  isGoalCreating: boolean;
  isGoalMode: boolean;
  isPreparingAttachments: boolean;
  onSend: () => void | Promise<void>;
  onStop?: () => void;
  sendLabel: string;
  shouldStop: boolean;
  shouldContinue?: boolean;
  stopLabel: string;
}

type ComposerSubmitVisual = "goal" | "loading" | "send" | "stop" | "continue";

interface ComposerSubmitProjection {
  action: "send" | "stop";
  ariaLabel: string;
  className: string;
  disabled: boolean;
  tone: "default";
  variant: "ghost";
  visual: ComposerSubmitVisual;
}

const SUBMIT_ACTION_BY_VISUAL: Record<
  ComposerSubmitVisual,
  ComposerSubmitProjection["action"]
> = {
  continue: "send",
  goal: "send",
  loading: "send",
  send: "send",
  stop: "stop",
};

/** 提交动作只用图标表达：回车箭头发送、实心方块停止，均为正文黑色且不画方形底；悬停只减淡，空输入时图标转为弱灰。 */
const SUBMIT_CLASS_NAME =
  "nexus-chat-composer-submit shrink-0 text-(--text-strong) [&:not(:disabled):hover]:bg-transparent [&:not(:disabled):hover]:text-(--text-strong) [&:not(:disabled):hover]:opacity-75 disabled:text-(--text-soft) disabled:opacity-100";

export function ComposerSubmitButton(props: ComposerSubmitButtonProps) {
  const projection = projectComposerSubmitButton({
    ...props,
    shouldStop: props.shouldStop && Boolean(props.onStop),
  });
  const content: Record<ComposerSubmitVisual, ReactNode> = {
    continue: <Play size={16} />,
    goal: <Target size={16} />,
    loading: <LoadingOrb variant="preparing" />,
    send: <CornerDownLeft size={18} />,
    stop: <span aria-hidden="true" className="h-3.5 w-3.5 rounded-[3px] bg-current" />,
  };
  return (
    <UiIconButton
      aria-label={projection.ariaLabel}
      tooltip={props.shouldContinue ? projection.ariaLabel : undefined}
      className={projection.className}
      disabled={projection.disabled}
      onClick={
        projection.action === "stop"
          ? () => props.onStop?.()
          : () => void props.onSend()
      }
      size="md"
      tone={projection.tone}
      variant={projection.variant}
    >
      {content[projection.visual]}
    </UiIconButton>
  );
}

function projectComposerSubmitButton(
  props: ComposerSubmitButtonProps,
): ComposerSubmitProjection {
  const visualCandidates: Array<{
    active: boolean;
    visual: ComposerSubmitVisual;
  }> = [
    { active: props.shouldStop, visual: "stop" },
    {
      active: [
        props.isPreparingAttachments,
        props.isGoalMode && props.isGoalCreating,
      ].some(Boolean),
      visual: "loading",
    },
    { active: props.isGoalMode, visual: "goal" },
    { active: Boolean(props.shouldContinue), visual: "continue" },
  ];
  const visual = visualCandidates.find((candidate) => candidate.active)?.visual
    ?? "send";
  const action = SUBMIT_ACTION_BY_VISUAL[visual];
  const behavior: Record<
    ComposerSubmitProjection["action"],
    Omit<ComposerSubmitProjection, "action" | "visual">
  > = {
    send: {
      ariaLabel: props.sendLabel,
      className: SUBMIT_CLASS_NAME,
      disabled: props.isDisabled,
      tone: "default",
      variant: "ghost",
    },
    stop: {
      ariaLabel: props.stopLabel,
      className: `${SUBMIT_CLASS_NAME} nexus-chat-composer-submit-stop`,
      disabled: false,
      tone: "default",
      variant: "ghost",
    },
  };
  return { action, ...behavior[action], visual };
}
