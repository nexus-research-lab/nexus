import type {
  AgentConversationIdentity,
  RoomEventPayload,
} from "@/types/agent/agent-conversation";
import type { ConversationIntroductionContent } from "@/features/conversation/shared/conversation-empty-introduction";
import type { ExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import type { Agent } from "@/types/agent/agent";
import type { SessionSnapshotPayload } from "@/types/conversation/conversation";
import type { AgentRuntimeKind } from "@/types/settings/preferences";

export interface DmEmbeddedEditorIntroduction {
  description: string;
  examples: readonly string[];
  examplesLabel: string;
  footer: string;
  title: string;
}

export interface DmChatPanelProps {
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
  onOpenSubagentTask?: (
    toolUseId: string,
    hostAgentId?: string | null,
  ) => void;
  onOpenWorkGraph?: () => void;
  onOpenWorkspaceFile?: (path: string) => void;
  /** 打开一条主窗口后台任务；与 `personal` 一起提供时流内任务卡可点。 */
  onOpenThread?: (threadId: string) => void;
  /** 主窗口与它的后台任务用个人助理呈现；普通 Agent DM 缺省为开发态。 */
  personal?: boolean;
  /** 主窗口本身不显示过程；后台任务详情与项目对话保留。 */
  hideProcess?: boolean;
  onConversationSnapshotChange?: (snapshot: SessionSnapshotPayload) => void;
  onRoomEvent?: (eventType: string, data: RoomEventPayload) => void;
}
