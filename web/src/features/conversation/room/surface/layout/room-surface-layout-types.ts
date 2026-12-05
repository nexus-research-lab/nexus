// INPUT: Room 桌面/移动装配共用数据、身份与页面命令。
// OUTPUT: 共享基础 Props（RoomSurfaceSharedProps）与桌面布局参数合同（RoomSurfaceLayoutProps）。
// POS: Room Surface 消费侧类型边界；不定义业务真相或宽度状态。

import type { ExecutionResource } from "@/features/conversation/shared/execution/use-execution-resource";
import type { ConversationTaskRun } from "@/features/conversation/shared/todos/todo-projection-model";
import type { RoomDialogSubmission } from "@/features/conversation/room/members/create-room-dialog";
import type { FinalConversationReplacementHandler } from "@/features/navigation/conversation-tabs/final-conversation-replacement";
import type { ResourceFailure } from "@/lib/error-message";
import type { Agent } from "@/types/agent/agent";
import type { AgentConversationIdentity, RoomEventPayload } from "@/types/agent/agent-conversation";
import type { ConversationSnapshotPayload, RoomConversationView } from "@/types/conversation/conversation";
import type { AgentRuntimeKind } from "@/types/settings/preferences";

export interface RoomExternalSessionsReliability {
  failure: ResourceFailure | null;
  isLoading: boolean;
  isStale: boolean;
  refresh: () => void;
}

export interface RoomSurfaceSharedProps {
  activeWorkspacePath: string | null;
  availableRoomAgents: Agent[];
  conversationId: string | null;
  currentAgent: Agent;
  currentAgentSessionIdentity: AgentConversationIdentity | null;
  currentRoomConversations: RoomConversationView[];
  currentRoomTitle: string;
  currentRoomType: string;
  executionResource: ExecutionResource;
  executionTaskRuns: ConversationTaskRun[];
  externalSessionsReliability: RoomExternalSessionsReliability;
  initialDraft?: string | null;
  onConversationSnapshotChange: (snapshot: ConversationSnapshotPayload) => void;
  onCreateConversation: (title?: string) => Promise<string | null>;
  onDeleteConversation: (conversationId: string) => Promise<string | null>;
  onExecutionTaskRunsChange: (runs: ConversationTaskRun[]) => void;
  onInitialDraftConsumed?: () => void;
  onManageRoom: (submission: RoomDialogSubmission) => Promise<void>;
  onOpenAgentContact?: (agentId: string) => void;
  onOpenMemberManager: () => Promise<void>;
  onOpenWorkspaceFile: (path: string | null, workspaceAgentId?: string | null) => void;
  onRoomEvent?: (eventType: string, data: RoomEventPayload) => void;
  onSelectConversation: (conversationId: string) => void;
  onUpdateConversationTitle: (conversationId: string, title: string) => Promise<void>;
  roomAvatar?: string | null;
  roomHostAgentId: string | null;
  roomHostAutoReplyEnabled: boolean;
  roomId: string | null;
  roomMembers: Agent[];
  roomPrivateMessagesEnabled: boolean;
  roomSkillNames: string[];
  runtimeKind: AgentRuntimeKind;
}

export interface RoomSurfaceLayoutProps extends RoomSurfaceSharedProps {
  onCloseConversation: (conversationId: string) => Promise<void>;
  onReplaceFinalConversation: FinalConversationReplacementHandler;
  onSidePanelWidthChange: (percent: number) => void;
  sidePanelWidthPercent: number;
}
