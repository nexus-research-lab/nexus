/**
 * INPUT: DM Composer、Feed、Goal、执行面板与 Frame 组件的 props 契约。
 * OUTPUT: DM 面板视图模型类型，以及空态接待/内容存在性的纯投影。
 * POS: DM 控制器与纯视图共同依赖的模型边界；控制器写入、视图读取，两者不再相互导入。
 */
import type { ComponentProps } from "react";

import type { ComposerInteractionSurfaceProps } from "@/features/conversation/shared/composer/components/interaction/composer-interaction-surface";
import type { ComposerPanel } from "@/features/conversation/shared/composer/composer-panel";
import type { ConversationIntroductionContent } from "@/features/conversation/shared/conversation-empty-introduction";
import type { ConversationPanelFrameModel } from "@/features/conversation/shared/conversation-panel-model";
import type { ConversationFeed } from "@/features/conversation/shared/feed/conversation-feed";
import type { ExecutionProcessPanel } from "@/features/conversation/shared/execution/execution-process-panel";
import type { ExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import type { GoalPanel } from "@/features/conversation/shared/goal/goal-panel";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import type { Agent } from "@/types/agent/agent";
import type { AgentConversationIdentity, RoomEventPayload } from "@/types/agent/agent-conversation";
import type { SessionSnapshotPayload, ThreadScope } from "@/types/conversation/conversation";
import type { AgentRuntimeKind } from "@/types/settings/preferences";

export interface DmEmbeddedEditorIntroduction {
  description: string;
  examples: readonly string[];
  examplesLabel: string;
  footer: string;
  title: string;
}

export interface DmChatPanelProps {
  desktopAssist?: boolean;
  currentAgent: Agent;
  executionResource: ExecutionResource;
  sessionIdentity: AgentConversationIdentity | null;
  runtimeKind: AgentRuntimeKind;
  layout: "desktop" | "mobile";
  embeddedEditor?: {
    introduction: DmEmbeddedEditorIntroduction;
    placeholder: string;
    visibleAfterUnixMilli: number;
  };
  initialDraft?: string | null;
  /** 宿主语境的空态（如 Project 协调者）；缺省时按 Agent 身份显示通用空态。 */
  introduction?: ConversationIntroductionContent;
  onInitialDraftConsumed?: () => void;
  onExecutionTaskRunsChange?: (runs: ConversationTaskRun[]) => void;
  onBusyChange?: (busy: boolean) => void;
  onOpenAgentContact?: (agentId: string) => void;
  onOpenSubagentTask?: (toolUseId: string, hostAgentId?: string | null) => void;
  onOpenWorkGraph?: () => void;
  onOpenWorkspaceFile?: (path: string) => void;
  /** 打开一条后台任务；与 `personal` 一起提供时流内任务卡可点。 */
  onOpenThread?: (threadId: string) => void;
  /** 主窗口、项目对话与它们的后台任务用个人助理呈现；普通 Agent DM 缺省为开发态。 */
  personal?: boolean;
  /** 本对话所属的线程作用域（流内任务卡与转发标注）；缺省为主窗口。 */
  threadScope?: ThreadScope;
  /** 主智能体常驻对话（项目协调者与线程）不显示系统事件。 */
  hideSystemEvents?: boolean;
  /** 前厅（主窗口与项目协调者）不显示过程；后台任务详情保留。 */
  hideProcess?: boolean;
  onConversationSnapshotChange?: (snapshot: SessionSnapshotPayload) => void;
  onRoomEvent?: (eventType: string, data: RoomEventPayload) => void;
}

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
  /** 宿主语境的空态内容；null 时按 Agent 身份显示通用空态。 */
  introduction: ConversationIntroductionContent | null;
  composer: DmChatComposerModel;
  composerInteraction: ComposerInteractionSurfaceProps;
  feed: FeedModel;
  goalPanel: GoalPanelModel;
  executionPanel: ComponentProps<typeof ExecutionProcessPanel> | null;
}

/**
 * 空态与顶栏头像共用的会话内容判定：有轮次、待发送输入或运行中即有内容，空态介绍在场即为空，其余视为仍在加载（null）。
 */
export function projectDmConversationContent(model: Pick<
  DmChatPanelViewModel,
  "composer" | "embedded" | "feed" | "isSessionLoading" | "sessionKey" | "viewport"
>): { hasContent: boolean | null; showIntroduction: boolean; timelineEmpty: boolean } {
  const timelineEmpty = model.feed.source.roundIds.length === 0
    && model.feed.source.liveRoundIds.length === 0;
  const queued = model.composer.inputQueueItems.length > 0;
  const showIntroduction = !model.embedded
    && Boolean(model.sessionKey)
    && !model.isSessionLoading
    && !model.viewport.isHistoryLoading
    && !model.composer.isLoading
    && !queued
    && timelineEmpty;
  // 运行中（含刚发出首条输入、尚未回显）同样视为有内容，保证头像在中央离场后立即接力。
  const hasContent = !timelineEmpty || queued || model.composer.isLoading
    ? true
    : showIntroduction ? false : null;
  return { hasContent, showIntroduction, timelineEmpty };
}
