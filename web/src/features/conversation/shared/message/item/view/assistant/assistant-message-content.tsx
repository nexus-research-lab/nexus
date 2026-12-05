/**
 * INPUT: Assistant direct/process/final 投影、活动状态、待确认请求切片与本轮开出的后台任务引用。
 * OUTPUT: 原位更新的本轮计划清单、DM/Thread 的折叠工具段、Room 主 Feed 的等高单行活动摘要、固定位置的 final 正文、回复尾部生成文件汇总与唯一人工响应面；
 *         主窗口（个人助理呈现）在回复尾部文件卡之前显示本条回复开出的后台任务卡（管道工具已在投影入口移除）。
 * POS: Assistant 正文、过程、终态与人工介入的纯视图编排层；Room 公区不消费具体工具过程。
 */
import { useMemo } from "react";
import { WorkspaceFileArtifactList } from "../../../blocks/artifact/workspace-file-artifacts";
import { AlertTriangle } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import type {
  ContentBlock,
  ToolUseContent,
  WorkspaceFileArtifactContent,
} from "@/types/conversation/message/content";
import type { TodoItem } from "@/types/conversation/conversation";

import { ThreadReferenceList } from "@/features/conversation/shared/resident-threads/thread-reference";
import type { ThreadReference } from "@/features/conversation/shared/resident-threads/thread-reference-model";

import type { ContentProjection } from "../../message-item-projection";
import { getLocalizedToolActivityLabel } from "../../../tool-activity";
import { ProcessActivityIconStack } from "../../../ui/activity-icon";
import { LocalizedMessageActivityStatus, ROOM_RESULT_ACTIVITY_ALIGNMENT_CLASS_NAME } from "../message-activity-status";
import { ContentRenderer } from "../content/content-renderer";
import type {
  AssistantActivityState,
  AssistantContentEnvironment,
  AssistantDirectState,
  AssistantFinalState,
  AssistantPermissionState,
  AssistantProcessState,
} from "./assistant-message-model";
import { AssistantToolRuns } from "./assistant-dm-tool-runs";
import { AssistantPlanChecklist } from "./assistant-plan-checklist";
import { AssistantProcessCallchain } from "./assistant-process-callchain";

interface AssistantMessageContentProps {
  activity: AssistantActivityState;
  direct: AssistantDirectState;
  environment: AssistantContentEnvironment;
  final: AssistantFinalState;
  permissions: AssistantPermissionState;
  plan: TodoItem[];
  process: AssistantProcessState;
  showMaxTokensWarning: boolean;
  threadReferences: ThreadReference[];
}

export function AssistantMessageContent({
  activity,
  direct,
  environment,
  final,
  permissions,
  plan,
  process,
  showMaxTokensWarning,
  threadReferences,
}: AssistantMessageContentProps) {
  const filePresentation = useMemo(() => {
    const content = [
      ...process.projection.content,
      ...direct.projection.content,
      ...(final.visible && Array.isArray(final.content) ? final.content : []),
    ];
    const finalProjection = Array.isArray(final.content)
      ? withoutFileArtifacts({ content: final.content, streamingIndexes: new Set(final.streamingIndexes) })
      : null;
    const directProjection = withoutFileArtifacts(direct.projection);
    const processProjection = withoutFileArtifacts(process.projection);
    // 过程只剩文件卡时由尾部文件卡承接，不留空的折叠栏。
    return {
      direct: { ...direct, projection: directProjection },
      process: { ...process, projection: processProjection, visible: process.visible && processProjection.content.length > 0 },
      final: finalProjection ? { ...final, content: finalProjection.content, streamingIndexes: finalProjection.streamingIndexes } : final,
      content,
    };
  }, [direct, process, final]);
  const artifacts = useMemo(
    () => [...new Set(filePresentation.content)].filter(
      (block): block is WorkspaceFileArtifactContent => (
        block.type === "workspace_file_artifact"
        && block.role !== "working_file"
        && (!block.producer_agent_id || block.producer_agent_id === environment.workspaceAgentId)
        && Boolean(block.path?.trim())
      ),
    ),
    [environment.workspaceAgentId, filePresentation.content],
  );
  // 尾部活动行只有一个 owner：final 已有可见内容（正文、Widget 等）时它在最底部，过程区让出活动行。
  const finalOwnsTail = final.visible && hasVisibleContent(filePresentation.final.content);
  // 计划清单固定在回复内容最下面，文字（过程叙述与正文）始终在它上方；
  // 有清单时尾部活动行接在清单下面，过程区、正文末尾与开头的独立活动行都让出。
  const planOwnsTail = plan.length > 0;
  return (
    <>
      {planOwnsTail ? null : (
        <StandaloneActivity
          activity={activity}
          stableSlot={environment.mode === "room_result"}
        />
      )}
      <EmptyStreamStatus status={activity.emptyStreamStatus} />
      <AssistantDirectContent
        activity={activity}
        direct={filePresentation.direct}
        environment={environment}
        ownsTail={!finalOwnsTail && !planOwnsTail}
        permissions={permissions}
        responseResumed={final.isStreaming}
      />
      <AssistantProcessCallchain
        activity={activity}
        environment={environment}
        permissions={permissions}
        process={filePresentation.process}
      />
      <AssistantFinalContent
        activity={activity}
        environment={environment}
        final={filePresentation.final}
        permissions={permissions}
        showTrailingActivity={!direct.visible && !planOwnsTail}
      />
      <FinalTailActivity
        activity={activity}
        environment={environment}
        visible={finalOwnsTail && !final.isStreaming && !planOwnsTail}
      />
      <AssistantPlanChecklist todos={plan} />
      {/* 正文流式输出时文字本身就是「正在回复」，清单下不再追加活动行。 */}
      <PlanTailActivity
        activity={activity}
        environment={environment}
        visible={planOwnsTail && !final.isStreaming}
      />
      <RoomResultProcessActivity
        activity={activity}
        direct={filePresentation.direct}
        environment={environment}
      />
      <RoomResultTrailingActivity
        activity={activity}
        direct={filePresentation.direct}
        environment={environment}
        final={filePresentation.final}
      />
      <MaxTokensWarning visible={showMaxTokensWarning} />
      <ThreadReferenceList className="mt-3" references={threadReferences} />
      <WorkspaceFileArtifactList
        artifacts={artifacts}
        className="mt-3"
        onOpenWorkspaceFile={environment.onOpenWorkspaceFile}
        workspaceAgentId={environment.workspaceAgentId}
      />
    </>
  );
}

// 文件卡统一在回复尾部承接，不留在正文与过程里；移除块时同步重排 streaming 标记。
function withoutFileArtifacts(projection: ContentProjection): ContentProjection {
  const content: ContentBlock[] = [];
  const streamingIndexes = new Set<number>();
  projection.content.forEach((block, index) => {
    if (block.type === "workspace_file_artifact") return;
    if (projection.streamingIndexes.has(index)) streamingIndexes.add(content.length);
    content.push(block);
  });
  return { content, streamingIndexes };
}

function RoomResultProcessActivity({
  activity,
  direct,
  environment,
}: {
  activity: AssistantActivityState;
  direct: AssistantDirectState;
  environment: AssistantContentEnvironment;
}) {
  const { t } = useI18n();
  if (
    environment.mode !== "room_result"
    || !direct.visible
    || !activity.state
  ) {
    return null;
  }
  const runningTool = findLatestRunningTool(
    direct.projection.content,
    activity.state,
  );
  if (runningTool) {
    return (
      <div
        className="flex h-7 min-w-0 items-center gap-1.5 py-1 text-sm font-normal leading-5 text-primary"
        data-room-tool-activity
      >
        <ProcessActivityIconStack content={direct.projection.content} />
        <span
          aria-live="polite"
          className="nexus-live-tool-text min-w-0 flex-1 truncate"
        >
          {getLocalizedToolActivityLabel(
            runningTool.name,
            t,
            runningTool.input,
          )}
        </span>
      </div>
    );
  }
  return (
    <LocalizedMessageActivityStatus
      className={ROOM_RESULT_ACTIVITY_ALIGNMENT_CLASS_NAME}
      stableSlot
      state={activity.state}
      uniformTone
    />
  );
}

function findLatestRunningTool(
  content: readonly ContentBlock[],
  activityState: AssistantActivityState["state"],
): ToolUseContent | null {
  if (activityState !== "browsing" && activityState !== "executing") {
    return null;
  }
  const resolvedToolUseIds = new Set(content.flatMap((block) => (
    block.type === "tool_result" ? [block.tool_use_id] : []
  )));
  return content.findLast(
    (block): block is ToolUseContent => block.type === "tool_use"
      && !resolvedToolUseIds.has(block.id),
  ) ?? null;
}

function RoomResultTrailingActivity({
  activity,
  direct,
  environment,
  final,
}: {
  activity: AssistantActivityState;
  direct: AssistantDirectState;
  environment: AssistantContentEnvironment;
  final: AssistantFinalState;
}) {
  if (
    environment.mode !== "room_result"
    || activity.standalone
    || direct.visible
    || final.isStreaming
    || !activity.state
  ) {
    return null;
  }
  return (
    <LocalizedMessageActivityStatus
      className={ROOM_RESULT_ACTIVITY_ALIGNMENT_CLASS_NAME}
      label={activity.label}
      stableSlot
      state={activity.state}
    />
  );
}

/**
 * final 已有内容但不在流式正文时（如 Widget 仍在生成）的唯一尾部活动行，位于整条回复最底部。
 * 流式正文本身就是“正在回复”，此时不追加；Room 公区由自己的单行活动位负责。
 */
function FinalTailActivity({
  activity,
  environment,
  visible,
}: {
  activity: AssistantActivityState;
  environment: AssistantContentEnvironment;
  visible: boolean;
}) {
  if (
    !visible
    || environment.mode === "room_result"
    || !activity.showCursor
    || !activity.state
  ) {
    return null;
  }
  return (
    <LocalizedMessageActivityStatus
      className="pt-1"
      label={activity.label}
      state={activity.state}
    />
  );
}

/** 计划清单下方的尾部活动行：有清单时它是整条回复唯一的尾部活动行。 */
function PlanTailActivity({
  activity,
  environment,
  visible,
}: {
  activity: AssistantActivityState;
  environment: AssistantContentEnvironment;
  visible: boolean;
}) {
  if (
    !visible
    || environment.mode === "room_result"
    || !(activity.showCursor || activity.standalone)
    || !activity.state
  ) {
    return null;
  }
  return (
    <LocalizedMessageActivityStatus
      className="py-1"
      label={activity.label}
      state={activity.state}
    />
  );
}

function hasVisibleContent(content: AssistantFinalState["content"]): boolean {
  return typeof content === "string" ? Boolean(content.trim()) : Boolean(content?.length);
}

function StandaloneActivity({
  activity,
  stableSlot,
}: {
  activity: AssistantActivityState;
  stableSlot: boolean;
}) {
  if (!activity.standalone || !activity.state) {
    return null;
  }
  return (
    <LocalizedMessageActivityStatus
      className={stableSlot
        ? ROOM_RESULT_ACTIVITY_ALIGNMENT_CLASS_NAME
        : "py-1"}
      label={activity.label}
      stableSlot={stableSlot}
      state={activity.state}
    />
  );
}

function AssistantDirectContent({
  activity,
  direct,
  environment,
  ownsTail,
  permissions,
  responseResumed,
}: {
  activity: AssistantActivityState;
  direct: AssistantDirectState;
  environment: AssistantContentEnvironment;
  ownsTail: boolean;
  permissions: AssistantPermissionState;
  responseResumed: boolean;
}) {
  if (!direct.visible) {
    return null;
  }
  if (environment.mode === "room_result") {
    return null;
  }
  if (environment.mode !== "dm_archived") {
    return (
      <AssistantToolRuns
        activity={activity}
        environment={environment}
        ownsTail={ownsTail}
        permissions={permissions}
        projection={direct.projection}
        responseResumed={responseResumed}
      />
    );
  }
  return (
    <ContentRenderer
      canRespondToPermissions={environment.canRespondToPermissions}
      content={direct.projection.content}
      fallbackActivityLabel={activity.label}
      fallbackActivityState={activity.state}
      hiddenToolNames={environment.hiddenToolNames}
      isStreaming={activity.showCursor && ownsTail && !responseResumed}
      onOpenSubagentTask={environment.onOpenSubagentTask}
      onOpenWorkspaceFile={environment.onOpenWorkspaceFile}
      pendingPermissionsByToolUseId={permissions.matchedByToolUseId}
      permissionReadOnlyReason={environment.permissionReadOnlyReason}
      streamingBlockIndexes={direct.projection.streamingIndexes}
      unresolvedToolStatus={environment.unresolvedToolStatus}
      workspaceAgentId={environment.workspaceAgentId}
      agentMentionDirectory={environment.agentMentionDirectory}
      onOpenAgentContact={environment.onOpenAgentContact}
    />
  );
}

function AssistantFinalContent({
  activity,
  environment,
  final,
  permissions,
  showTrailingActivity,
}: {
  activity: AssistantActivityState;
  environment: AssistantContentEnvironment;
  final: AssistantFinalState;
  permissions: AssistantPermissionState;
  showTrailingActivity: boolean;
}) {
  if (!final.visible) {
    return null;
  }
  return (
    <ContentRenderer
      canRespondToPermissions={environment.canRespondToPermissions}
      className="nexus-chat-final-content mt-3.5 first:mt-0"
      content={final.content ?? []}
      fallbackActivityLabel={activity.label}
      fallbackActivityState={activity.state}
      isStreaming={final.isStreaming}
      onOpenSubagentTask={environment.onOpenSubagentTask}
      onOpenWorkspaceFile={environment.onOpenWorkspaceFile}
      pendingPermissionsByToolUseId={permissions.matchedByToolUseId}
      permissionReadOnlyReason={environment.permissionReadOnlyReason}
      showTrailingActivity={showTrailingActivity}
      streamingBlockIndexes={final.streamingIndexes}
      unresolvedToolStatus={environment.unresolvedToolStatus}
      workspaceAgentId={environment.workspaceAgentId}
      agentMentions={final.mentions}
      agentMentionDirectory={environment.agentMentionDirectory}
      onOpenAgentContact={environment.onOpenAgentContact}
    />
  );
}

const EMPTY_STREAM_STATUS = {
  cancelled: {
    className: "text-xs italic text-(--text-soft)",
    labelKey: "message.stopped",
  },
  error: {
    className: "text-xs italic text-(--destructive)",
    labelKey: "message.failed",
  },
} as const;

function EmptyStreamStatus({
  status,
}: {
  status: AssistantActivityState["emptyStreamStatus"];
}) {
  const { t } = useI18n();
  if (!status) {
    return null;
  }
  const presentation = EMPTY_STREAM_STATUS[status];
  return <span className={presentation.className}>{t(presentation.labelKey)}</span>;
}

function MaxTokensWarning({ visible }: { visible: boolean }) {
  const { t } = useI18n();
  if (!visible) {
    return null;
  }
  return (
    <UiInlineNotice
      className="mt-2"
      icon={<AlertTriangle />}
      message={t("message.max_tokens_warning")}
      tone="warning"
    />
  );
}
