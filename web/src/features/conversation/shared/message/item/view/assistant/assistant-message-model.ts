/**
 * INPUT: controller 已投影的 Assistant 活动、内容、权限及交互状态。
 * OUTPUT: Assistant 子视图按职责消费的窄状态与来源环境；空白消息身份不阻断明确工作区。
 * POS: MessageItem controller 到 Assistant 视图的类型边界，不选择内容模式策略。
 */
import type {
  ReactNode,
  RefObject,
} from "react";

import type { ContentBlock } from "@/types/conversation/message/content";
import type { TodoItem } from "@/types/conversation/todo";
import type {
  AgentMention,
  GoalCompletionReceipt,
  PublicHandoffReply,
  RecalledMemoryReference,
} from "@/types/conversation/message/entity";
import type { PendingPermission } from "@/types/conversation/interaction/permission";

import type {
  AssistantContentMode,
  ContentProjection,
  ToolUseSummaryProjection,
} from "../../message-item-projection";
import type { MessageActivityState } from "../../activity/message-activity-state";
import type { ProcessSummaryProjection } from "../../process/message-process-summary";
import type { UnresolvedToolStatus } from "../content/content-renderer-contract";
import type { ThreadReference } from "@/features/conversation/shared/resident-threads/thread-reference-model";

export interface AssistantActivityState {
  emptyStreamStatus: "cancelled" | "error" | null;
  label: string | null;
  showCursor: boolean;
  standalone: boolean;
  state: MessageActivityState | null;
  toolUseSummary: ToolUseSummaryProjection | null;
}

export interface AssistantDirectState {
  projection: ContentProjection;
  visible: boolean;
}

export interface AssistantFinalState {
	content: string | ContentBlock[] | null;
	mentions: AgentMention[];
  isStreaming: boolean;
  streamingIndexes: ReadonlySet<number>;
  visible: boolean;
}

export interface AssistantFooterState {
  copied: boolean;
  goalCompletionReceipt: GoalCompletionReceipt | null;
  memories: RecalledMemoryReference[];
  onCopy?: () => Promise<void>;
  onFork?: () => Promise<void>;
  stats: AssistantFooterStats | null;
  visible: boolean;
}

export interface AssistantFooterStats {
  cacheReadTokens: string | null;
  cost: string | null;
  duration: string | null;
  tokens: string | null;
}

interface AssistantHeaderState {
  agentId: string | null;
  automationTaskName: string | null;
  echo: boolean;
  canStop: boolean;
  handoffReply: PublicHandoffReply | null;
  stop: () => void;
  timestamp: number | undefined;
}

export interface AssistantPermissionState {
  all: PendingPermission[];
  matchedByToolUseId: ReadonlyMap<string, PendingPermission>;
  unmatched: PendingPermission[];
}

export interface AssistantProcessState {
  anchorRef: RefObject<HTMLElement | null>;
  expanded: boolean;
  projection: ContentProjection;
  summary: ProcessSummaryProjection;
  toggle: () => void;
  visible: boolean;
}

interface MessageAssistantState {
  activity: AssistantActivityState;
  direct: AssistantDirectState;
  final: AssistantFinalState;
  footer: AssistantFooterState;
  header: AssistantHeaderState;
  hidden: boolean;
  model?: string;
  permissions: AssistantPermissionState;
  /** 本轮计划步骤，在对话里原位显示。 */
  plan: TodoItem[];
  process: AssistantProcessState;
  showMaxTokensWarning: boolean;
  // 个人助理呈现下本轮开出的后台任务；其他呈现为空。
  threadReferences: ThreadReference[];
}

export interface AssistantContentEnvironment {
  canRespondToPermissions: boolean;
  hiddenToolNames: string[];
  mode: AssistantContentMode;
  onOpenSubagentTask?: (
    toolUseId: string,
    hostAgentId?: string | null,
  ) => void;
  onOpenWorkspaceFile?: (path: string) => void;
  permissionReadOnlyReason?: string;
	workspaceAgentId?: string | null;
	unresolvedToolStatus?: UnresolvedToolStatus;
	agentMentionDirectory?: import("../../../agent-mention-chip").AgentMentionDirectory;
	onOpenAgentContact?: (agentId: string) => void;
}

export interface MessageAssistantSectionProps {
  assistant: MessageAssistantState;
  assistantContentMode: AssistantContentMode;
  assistantEmptyState?: ReactNode;
  assistantHeaderAction?: ReactNode;
  assistantReplyTarget?: {name: string; avatar?: string | null; message?: string};
  canRespondToPermissions: boolean;
  compact: boolean;
  currentAgentAvatar?: string | null;
  currentAgentName?: string | null;
  hiddenToolNames: string[];
  onOpenAgentContact?: (agentId: string) => void;
  onOpenSubagentTask?: (
    toolUseId: string,
    hostAgentId?: string | null,
  ) => void;
  onOpenWorkspaceFile?: (path: string) => void;
  permissionReadOnlyReason?: string;
  showHeader: boolean;
  showIdentity: boolean;
  workspaceAgentId?: string | null;
  unresolvedToolStatus?: UnresolvedToolStatus;
  agentMentionDirectory?: import("../../../agent-mention-chip").AgentMentionDirectory;
}

interface AssistantMessageScopeOptions {
  assistantAgentId: string | null;
  hasContactAction: boolean;
  workspaceAgentId?: string | null;
}

export interface AssistantMessageScope {
  canOpenContact: boolean;
  contactAgentId: string | null;
  contentWorkspaceAgentId?: string | null;
}

export function resolveAssistantMessageScope({
  assistantAgentId,
  hasContactAction,
  workspaceAgentId,
}: AssistantMessageScopeOptions): AssistantMessageScope {
  const contentWorkspaceAgentId = resolveContentWorkspaceAgentId(
    assistantAgentId,
    workspaceAgentId,
  );
  const contactAgentId = contentWorkspaceAgentId ?? null;
  return {
    canOpenContact: hasContactAction && Boolean(contactAgentId),
    contactAgentId,
    contentWorkspaceAgentId,
  };
}

function resolveContentWorkspaceAgentId(
  assistantAgentId: string | null,
  workspaceAgentId?: string | null,
) {
  return assistantAgentId?.trim() || workspaceAgentId;
}
