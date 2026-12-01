// INPUT: Composer 各子视图需要共享的局部几何与表面名称。
// OUTPUT: 只描述 Conversation Composer 领域结构的稳定 class 和测量常量。
// POS: Composer 视觉 pattern；按钮 DOM 与状态样式由 shared UiButton 原语负责。

export const COMPOSER_ATTACHMENT_ROW_CLASS_NAME =
  "flex flex-wrap gap-2 border-b border-(--divider-subtle-color) px-2.5 py-2";

export const COMPOSER_IMAGE_ATTACHMENT_CLASS_NAME =
  "group relative flex h-12 w-12 shrink-0 items-center justify-center radius-control-md border border-(--divider-subtle-color) bg-(--surface-panel-subtle-background) p-0.5 shadow-(--surface-control-field-shadow)";

export const COMPOSER_IMAGE_ATTACHMENT_PREVIEW_CLASS_NAME =
  "group/preview relative h-full min-h-0 w-full cursor-zoom-in overflow-hidden p-0";

export const COMPOSER_IMAGE_ATTACHMENT_REMOVE_CLASS_NAME =
  "absolute -right-1.5 -top-1.5";

export const COMPOSER_SHELL_CLASS_NAME =
  "input-shell nexus-chat-composer-shell overflow-hidden";

/** 权限/问答确认卡与输入壳同材质，叠在输入壳上方；不继承输入壳的 hover/focus 反馈。 */
export const COMPOSER_INTERACTION_CARD_CLASS_NAME =
  "nexus-chat-composer-interaction-card mb-2 overflow-hidden";

export const COMPOSER_TEXTAREA_CLASS_NAME =
  "multiline-cursor soft-scrollbar relative z-10 block min-h-8 w-full min-w-0 resize-none overflow-y-auto overscroll-contain bg-transparent px-1.5 py-1 text-base leading-6 text-(--text-strong) outline-none shadow-none ring-0 placeholder:text-(--text-soft) disabled:cursor-not-allowed disabled:opacity-(--disabled-opacity) focus:border-0 focus:bg-transparent focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 focus-visible:shadow-none";

export const COMPOSER_TEXTAREA_MIN_HEIGHT_PX = 24;
export const COMPOSER_TEXTAREA_MAX_HEIGHT_PX = 120;

export const COMPOSER_COMPACT_LANE_CLASS_NAME =
  "mx-auto w-full max-w-[720px]";

export const COMPOSER_FOOTER_CLASS_NAME =
  "nexus-chat-composer-footer text-(--text-soft)";

const INPUT_ROW_PADDING: Record<
  "compact" | "regular",
  Record<"default" | "goal" | "queue", string>
> = {
  compact: {
    default: "px-3.5 pb-0.5 pt-1",
    goal: "px-3.5 pb-0.5 pt-1",
    queue: "px-3.5 pb-0.5 pt-0",
  },
  regular: {
    default: "px-3.5 pb-0.5 pt-1.5",
    goal: "px-3.5 pb-0.5 pt-1.5",
    queue: "px-3.5 pb-0.5 pt-0.5",
  },
};

export function getComposerInputRowPaddingClass(
  compact: boolean,
  hasPendingQueue: boolean,
  isGoalMode: boolean,
): string {
  const density = compact ? "compact" : "regular";
  const candidates = [
    { active: isGoalMode, state: "goal" },
    { active: hasPendingQueue, state: "queue" },
  ] as const;
  const state = candidates.find((candidate) => candidate.active)?.state
    ?? "default";
  return INPUT_ROW_PADDING[density][state];
}

const QUEUE_PADDING_CLASS_NAME = {
  compact: "px-2 pb-0.5 pt-1",
  regular: "px-3 pb-1 pt-1",
} as const;

export function getPendingQueuePaddingClassName(compact: boolean): string {
  return QUEUE_PADDING_CLASS_NAME[compact ? "compact" : "regular"];
}
