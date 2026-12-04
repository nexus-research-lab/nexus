/**
 * INPUT: 面板状态、内容节点、滚动 refs、会话导航、Goal、可靠性快照、底部活动入口与统一输入事件。
 * OUTPUT: 可聚焦的主对话滚动布局、只约束在 viewport 内的导航，以及承载可靠性状态和活动组件的 Composer 底部工作栈；Goal 复用现有节点锚在 Composer 上缘，正文只按 Goal 与活动层的真实高度增加滚动尾部避让，回到底部控件悬浮不占位。
 * POS: DM 与 Room 主对话面板的共享纯视图骨架。
 */
import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";

import type { SessionRoundIndexResource } from "@/hooks/conversation/use-session-round-index";
import { hasConversationReliabilityNotice } from "@/hooks/agent/reliability/conversation-reliability-model";
import { UiBadge } from "@/shared/ui/display/badge";
import { useI18n } from "@/shared/i18n/i18n-context";
import {
  CONVERSATION_ACTIVITY_STACK_CLEARANCE_CLASS_NAME,
  CONVERSATION_ACTIVITY_STACK_GAP_CLASS_NAME,
  CONVERSATION_ACTIVITY_STACK_GAP_PX,
  CONVERSATION_ACTIVITY_STACK_MIN_CLEARANCE_PX,
  CONVERSATION_ACTIVITY_STACK_OFFSET_CLASS_NAME,
} from "@/shared/ui/workspace/surface/conversation-activity-chip-styles";

import { ConversationReliabilityNotice } from "./conversation-reliability-notice";
import {
  CONVERSATION_COMPOSER_LANE_CLASS_NAME,
  CONVERSATION_CONTENT_LANE_CLASS_NAME,
} from "./conversation-panel-styles";
import { ProviderUnavailableBanner } from "./provider-unavailable-banner";
import { ReadResourceReliabilityNotice } from "./read-resource-reliability-notice";
import { ScrollToLatestButton } from "./scroll-to-latest-button";

type ScrollViewportEvents = Pick<
  ComponentProps<"div">,
  | "onPointerDown"
  | "onScroll"
  | "onTouchEnd"
  | "onTouchMove"
  | "onTouchStart"
  | "onWheel"
>;

export type ConversationViewportModel = ScrollViewportEvents & {
  ariaLabel?: string;
  isHistoryLoading: boolean;
  /** FOLLOW 的唯一状态所有者；浮层占位变化需要在绘制前重新贴底。 */
  isFollowingLatest?: () => boolean;
  reconcileFollowLatest?: () => void;
  scrollRef: RefObject<HTMLDivElement | null>;
};

export interface ConversationScrollToLatestModel {
  isGenerating: boolean;
  onClick: () => void;
  visible: boolean;
}

export function ConversationPanelLayout({ children }: { children: ReactNode }) {
  return (
    <div
      className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-transparent"
      data-conversation-panel-layout
    >
      {children}
    </div>
  );
}

export function ConversationPanelViewportArea({
  children,
  navigator,
}: {
  children: ReactNode;
  navigator?: ReactNode;
}) {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      {children}
      {navigator}
    </div>
  );
}

export function ConversationPanelViewport({
  children,
  floatingDockOccupied = false,
  isMobileLayout,
  tourAnchor,
  viewport,
}: {
  children: ReactNode;
  /** 活动层（Task、WorkGraph、Room 协作）是否占用正文尾部；回到底部控件不计入。 */
  floatingDockOccupied?: boolean;
  isMobileLayout: boolean;
  tourAnchor?: string;
  viewport: ConversationViewportModel;
}) {
  const { t } = useI18n();
  const { isFollowingLatest, reconcileFollowLatest, scrollRef } = viewport;
  const [floatingDockClearance, setFloatingDockClearance] = useState(0);
  const previousDockClearanceRef = useRef(floatingDockClearance);

  useLayoutEffect(() => {
    const container = scrollRef.current;
    const layout = container?.closest<HTMLElement>("[data-conversation-panel-layout]");
    if (!layout) {
      setFloatingDockClearance(
        floatingDockOccupied ? CONVERSATION_ACTIVITY_STACK_MIN_CLEARANCE_PX : 0,
      );
      return;
    }
    const bottomArea = layout.querySelector<HTMLElement>("[data-conversation-bottom-area]");

    let observedGoal: HTMLElement | null = null;
    let observedStatus: HTMLElement | null = null;
    let observedDock: HTMLElement | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const updateObservedElements = () => {
      const goal = layout.querySelector<HTMLElement>("[data-conversation-goal-float]");
      const status = layout.querySelector<HTMLElement>("[data-conversation-status-stack]");
      const dock = layout.querySelector<HTMLElement>("[data-conversation-activity-dock]");
      if (goal === observedGoal && status === observedStatus && dock === observedDock) {
        return { goal, status, dock };
      }
      observedGoal = goal;
      observedStatus = status;
      observedDock = dock;
      resizeObserver?.disconnect();
      if (goal) {
        resizeObserver?.observe(goal);
      }
      if (status) {
        resizeObserver?.observe(status);
      }
      if (dock) {
        resizeObserver?.observe(dock);
      }
      return { goal, status, dock };
    };

    const updateClearance = () => {
      const { goal, status, dock } = updateObservedElements();
      const goalHeight = goal
        ? Math.ceil(goal.getBoundingClientRect().height)
        : 0;
      const statusHeight = status
        ? Math.ceil(status.getBoundingClientRect().height)
        : 0;
      const overlayHeight = Math.max(goalHeight, statusHeight);
      const dockHeight = dock
        ? Math.ceil(dock.getBoundingClientRect().height)
        : 0;
      const overlayClearance = overlayHeight > 0
        ? overlayHeight + (dockHeight > 0 ? dockHeight + CONVERSATION_ACTIVITY_STACK_GAP_PX : 0)
        : 0;
      const nextClearance = overlayClearance > 0
        ? overlayClearance
        : floatingDockOccupied || dockHeight > 0
          ? Math.max(
              CONVERSATION_ACTIVITY_STACK_MIN_CLEARANCE_PX,
              dockHeight + CONVERSATION_ACTIVITY_STACK_GAP_PX,
            )
          : 0;
      setFloatingDockClearance((current) => current === nextClearance ? current : nextClearance);
    };

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateClearance);
    }
    updateClearance();

    const mutationObserver = bottomArea && typeof MutationObserver !== "undefined"
      ? new MutationObserver(updateClearance)
      : null;
    if (mutationObserver && bottomArea) {
      mutationObserver.observe(bottomArea, { childList: true, subtree: true });
    }

    if (!resizeObserver && !mutationObserver) {
      return;
    }

    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [floatingDockOccupied, scrollRef]);

  useLayoutEffect(() => {
    const previousDockClearance = previousDockClearanceRef.current;
    previousDockClearanceRef.current = floatingDockClearance;
    if (previousDockClearance === floatingDockClearance) {
      return;
    }
    if (!isFollowingLatest?.()) {
      return;
    }
    // Floating clearance is a sibling of the Feed, so the Feed ResizeObserver
    // cannot see this change. Keep FOLLOW at the new real bottom before paint;
    // READING is intentionally left untouched.
    reconcileFollowLatest?.();
  }, [floatingDockClearance, isFollowingLatest, reconcileFollowLatest]);

  return (
    <div
      data-tour-anchor={tourAnchor}
      ref={viewport.scrollRef}
      className={
        isMobileLayout
          ? "soft-scrollbar relative z-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-1 py-2 outline-none"
          : "soft-scrollbar relative z-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pb-2 pt-4 outline-none sm:px-5 sm:pt-5 xl:px-7"
      }
      style={{ overflowAnchor: "none", scrollbarGutter: "stable" }}
      role={viewport.ariaLabel ? "region" : undefined}
      aria-label={viewport.ariaLabel}
      tabIndex={viewport.ariaLabel ? 0 : -1}
      onPointerDown={viewport.onPointerDown}
      onScroll={viewport.onScroll}
      onTouchEnd={viewport.onTouchEnd}
      onTouchMove={viewport.onTouchMove}
      onTouchStart={viewport.onTouchStart}
      onWheel={viewport.onWheel}
    >
      {viewport.isHistoryLoading ? (
        <div
          className={`${CONVERSATION_CONTENT_LANE_CLASS_NAME} pointer-events-none sticky top-2 z-20 flex h-0 justify-center`}
          data-conversation-history-loading-overlay
        >
          <UiBadge shape="pill" size="md" role="status">
            {t("room.loading_earlier_messages")}
          </UiBadge>
        </div>
      ) : null}
      {children}
      {floatingDockClearance > 0 ? (
        <div
          aria-hidden="true"
          className="h-14"
          data-conversation-dock-clearance
          style={{ height: `${floatingDockClearance}px` }}
        />
      ) : null}
    </div>
  );
}

export function ConversationPanelFloatingControls({
  activity,
  anchor = "stack",
  isMobileLayout,
  scrollToLatest,
}: {
  anchor?: "goal" | "stack";
  activity?: ReactNode;
  isMobileLayout: boolean;
  scrollToLatest: ConversationScrollToLatestModel;
}) {
  if (!activity && !scrollToLatest.visible) {
    return null;
  }
  const anchoredToGoal = anchor === "goal";
  // 只有活动层参与正文尾部避让的测量；回到底部控件悬浮在正文之上，不占位。
  return (
    <div
      className={
        anchoredToGoal
          ? isMobileLayout
            ? `pointer-events-none absolute inset-x-0 bottom-full z-30 mx-auto ${CONVERSATION_ACTIVITY_STACK_GAP_CLASS_NAME} flex min-h-11 w-full max-w-[720px] items-center justify-center px-4`
            : `pointer-events-none absolute inset-x-0 bottom-full z-30 mx-auto ${CONVERSATION_ACTIVITY_STACK_GAP_CLASS_NAME} flex min-h-11 w-full max-w-[768px] items-center justify-center px-3 sm:px-5 xl:px-6`
          : isMobileLayout
            ? `pointer-events-none absolute inset-x-0 top-0 z-30 mx-auto flex min-h-11 w-full max-w-[720px] ${CONVERSATION_ACTIVITY_STACK_OFFSET_CLASS_NAME} items-center justify-center px-4`
            : `pointer-events-none absolute inset-x-0 top-0 z-30 mx-auto flex min-h-11 w-full max-w-[768px] ${CONVERSATION_ACTIVITY_STACK_OFFSET_CLASS_NAME} items-center justify-center px-3 sm:px-5 xl:px-6`
      }
      data-conversation-activity-dock={activity ? true : undefined}
    >
      {scrollToLatest.visible ? (
        <div
          className={activity
            ? "pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2"
            : "pointer-events-none shrink-0"}
          data-conversation-dock-scroll
        >
          <ScrollToLatestButton
            isGenerating={scrollToLatest.isGenerating}
            onClick={scrollToLatest.onClick}
            visible
          />
        </div>
      ) : null}
      {activity ? (
        <div
          className="pointer-events-none flex min-w-0 max-w-full justify-center"
          data-conversation-dock-activity
        >
          {activity}
        </div>
      ) : null}
    </div>
  );
}

export function ConversationPanelBottomArea({
  activity,
  children,
  goal,
  isMobileLayout,
  isReconciling,
  onReconcile,
  providerWarningVisible,
  reliability,
  roundIndexResource,
  scrollToLatest,
}: {
  activity?: ReactNode;
  children: ReactNode;
  goal?: ReactNode;
  isMobileLayout: boolean;
  isReconciling: boolean;
  onReconcile: () => void;
  providerWarningVisible: boolean;
  reliability: ComponentProps<typeof ConversationReliabilityNotice>["reliability"];
  roundIndexResource?: Pick<
    SessionRoundIndexResource,
    "access" | "error" | "isLoading" | "isStale" | "retry"
  >;
  scrollToLatest: ConversationScrollToLatestModel;
}) {
  const { t } = useI18n();
  const conversationStatusVisible = hasConversationReliabilityNotice(reliability);
  const roundIndexStatusVisible = !conversationStatusVisible
    && Boolean(roundIndexResource?.error);
  const providerStatusVisible = !conversationStatusVisible
    && !roundIndexStatusVisible
    && providerWarningVisible;
  const hasStatusNotice = conversationStatusVisible
    || roundIndexStatusVisible
    || providerStatusVisible;
  const visibleGoal = !hasStatusNotice
    ? goal
    : null;
  return (
    <div
      className="relative z-10 shrink-0"
      data-conversation-bottom-area
    >
      <div
        className="relative"
        data-conversation-bottom-stack
      >
        {visibleGoal || hasStatusNotice ? null : (
          <ConversationPanelFloatingControls
            activity={activity}
            isMobileLayout={isMobileLayout}
            scrollToLatest={scrollToLatest}
          />
        )}
        {/* 状态提示脱离文档流锚在 Composer 上缘，避免异步 Provider/连接态到达时顶起输入框和居中欢迎按钮。 */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-full z-20"
          data-conversation-status-stack
        >
          {hasStatusNotice ? (
            <div className="relative">
              <div className="pointer-events-auto">
                {conversationStatusVisible ? (
                  <ConversationReliabilityNotice
                    compact={isMobileLayout}
                    isReconciling={isReconciling}
                    onReconcile={onReconcile}
                    reliability={reliability}
                  />
                ) : roundIndexStatusVisible && roundIndexResource?.error ? (
                  <div
                    className={isMobileLayout
                      ? "px-4 pt-1"
                      : `${CONVERSATION_COMPOSER_LANE_CLASS_NAME} px-3 pt-1 sm:px-5 xl:px-6`}
                  >
                    <ReadResourceReliabilityNotice
                      impact={t(roundIndexResource.access
                        ? "conversation.round_index_access_impact"
                        : roundIndexResource.isStale
                        ? "conversation.round_index_stale_impact"
                        : "conversation.round_index_unavailable_impact")}
                      isRefreshing={roundIndexResource.isLoading}
                      onRefresh={roundIndexResource.retry}
                      problem={t("conversation.round_index_refresh_failed")}
                      resource="session-round-index"
                      stale={roundIndexResource.isStale}
                      variant="contained"
                    />
                  </div>
                ) : providerStatusVisible ? (
                  <ProviderUnavailableBanner compact={isMobileLayout} />
                ) : null}
              </div>
              <ConversationPanelFloatingControls
                activity={activity}
                anchor="goal"
                isMobileLayout={isMobileLayout}
                scrollToLatest={scrollToLatest}
              />
            </div>
          ) : null}
        </div>
        <div
          className="relative"
          data-conversation-composer-anchor
        >
          {visibleGoal ? (
            <div
              className="pointer-events-none absolute inset-x-0 bottom-full z-20"
              data-conversation-goal-float
            >
              <div className="relative">
                {/* GoalPanel 无 Goal 时渲染空节点；empty:hidden 让间距随之消失，不在正文尾部留下空白避让。 */}
                <div
                  className={`pointer-events-auto empty:hidden ${CONVERSATION_ACTIVITY_STACK_CLEARANCE_CLASS_NAME}`}
                  data-conversation-goal-content
                >
                  {visibleGoal}
                </div>
                <ConversationPanelFloatingControls
                  activity={activity}
                  anchor="goal"
                  isMobileLayout={isMobileLayout}
                  scrollToLatest={scrollToLatest}
                />
              </div>
            </div>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  );
}
