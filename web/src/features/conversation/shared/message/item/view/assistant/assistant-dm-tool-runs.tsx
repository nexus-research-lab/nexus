/**
 * INPUT: DM/Room live 过程、当前 ToolUseSummary、final 恢复信号与人工交互工具集合。
 * OUTPUT: 执行中覆盖整段 process 的单行摘要，终态切换为中性审计入口；首层展开过程目录，各子项再独立展开详情。
 * POS: Assistant live 共用过程视图；权限、用户提问与生成式 UI 不进入折叠批次；生成文件汇总由回复尾部统一展示。
 */
"use client";

import { useEffect, useId, useMemo, type RefObject } from "react";
import { Wrench } from "lucide-react";

import { useScrollAnchoredState } from "@/features/conversation/shared/timeline/scroll/use-scroll-anchored-state";
import { useResettableState } from "@/shared/lib/react/state-hooks";
import { isGenerativeUIWidgetToolName } from "@/lib/conversation/conversation-events";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { cn } from "@/shared/ui/class-name";
import type { ContentBlock } from "@/types/conversation/message/content";

import {
  getLocalizedToolActivityLabel,
} from "../../../tool-activity";
import { MessageDetailScroll } from "../../../ui/message-rail";
import { ProcessActivityIconStack } from "../../../ui/activity-icon";
import {
  projectToolRunSegments,
  type ToolProcessSegment,
  type ToolRunSegment,
} from "../../process/dm-tool-run-segments";
import { ContentRenderer } from "../content/content-renderer";
import { LocalizedMessageActivityStatus } from "../message-activity-status";
import { MessageDetailToggle } from "../../../ui/message-detail-toggle";
import type {
  AssistantActivityState,
  AssistantContentEnvironment,
  AssistantPermissionState,
} from "./assistant-message-model";
import type { ContentProjection } from "../../message-item-projection";

interface AssistantToolRunsProps {
  activity: AssistantActivityState;
  environment: AssistantContentEnvironment;
  permissions: AssistantPermissionState;
  projection: ContentProjection;
  responseResumed: boolean;
  /** 过程区是否位于整条回复的尾部；final 已有内容时尾部活动行归 final 之后，过程区不得再挂。 */
  ownsTail?: boolean;
}

export function AssistantToolRuns({
  activity,
  environment,
  ownsTail = true,
  permissions,
  projection,
  responseResumed,
}: AssistantToolRunsProps) {
  const interactiveToolUseIds = useMemo(
    () => collectInteractiveToolUseIds(
      permissions.all,
      permissions.matchedByToolUseId,
      projection.content,
    ),
    [permissions.all, permissions.matchedByToolUseId, projection.content],
  );
  const segments = useMemo(
    () => projectToolRunSegments({
      interactiveToolUseIds,
      live: activity.showCursor,
      projection,
      responseResumed,
      toolUseSummary: activity.toolUseSummary,
      unresolvedToolStatus: environment.unresolvedToolStatus,
    }),
    [
      activity.showCursor,
      interactiveToolUseIds,
      projection,
      responseResumed,
      activity.toolUseSummary,
      environment.unresolvedToolStatus,
    ],
  );

  return (
    <div
      className="nexus-chat-block-stack min-w-0 space-y-0.5"
      data-tool-run-list="true"
    >
      {segments.map((segment, index) => {
        const streaming = (
          activity.showCursor
          && ownsTail
          && index === segments.length - 1
        );
        return (
          <ToolProcessSegmentView
            activity={activity}
            environment={environment}
            key={segment.id}
            permissions={permissions}
            segment={segment}
            streaming={streaming}
          />
        );
      })}
    </div>
  );
}

function ToolProcessSegmentView({
  activity,
  environment,
  permissions,
  segment,
  streaming,
}: {
  activity: AssistantActivityState;
  environment: AssistantContentEnvironment;
  permissions: AssistantPermissionState;
  segment: ToolProcessSegment;
  streaming: boolean;
}) {
  if (segment.kind === "tool_run" && shouldCollapseToolRun(segment)) {
    return (
      <ToolRun
        activity={activity}
        environment={environment}
        permissions={permissions}
        segment={segment}
        streaming={streaming}
      />
    );
  }
  return (
    <div className="min-w-0">
      <ToolProcessSegmentContent
        activity={activity}
        environment={environment}
        permissions={permissions}
        projection={segment.projection}
        showTrailingActivity
        streaming={streaming}
      />
    </div>
  );
}

function shouldCollapseToolRun(segment: ToolRunSegment): boolean {
  return segment.toolUseIds.length > 1
    || segment.projection.content.some((block) => (
      block.type === "thinking" && Boolean(block.thinking.trim())
    ));
}

function ToolRun({
  activity,
  environment,
  permissions,
  segment,
  streaming,
}: {
  activity: AssistantActivityState;
  environment: AssistantContentEnvironment;
  permissions: AssistantPermissionState;
  segment: ToolRunSegment;
  streaming: boolean;
}) {
  const { t } = useI18n();
  const expansion = useScrollAnchoredState(false);
  const [closedToolUseCount, setClosedToolUseCount] = useResettableState(
    0,
    segment.id,
  );
  useEffect(() => {
    if (segment.phase === "active") {
      return;
    }
    setClosedToolUseCount((currentCount) => (
      Math.max(currentCount, segment.toolUseIds.length)
    ));
  }, [
    segment.phase,
    segment.toolUseIds.length,
    setClosedToolUseCount,
  ]);
  const active = (
    segment.phase === "active"
    && (
      segment.unresolvedToolUseCount > 0
      || segment.toolUseIds.length > closedToolUseCount
    )
  );
  const phase = active ? "active" : segment.phase;
  const expanded = expansion.isOpen;
  const contentId = useId();
  const warning = phase === "error" || phase === "round_failed" || phase === "rejected";
  const summary = formatToolRunSummary(
    segment,
    phase,
    t,
  );

  return (
    <div
      className="min-w-0 py-1.5"
      data-conversation-process-group-id={segment.id}
      data-tool-run-id={segment.id}
      data-tool-run-phase={phase}
      ref={expansion.anchorRef as RefObject<HTMLDivElement>}
    >
      <MessageDetailToggle
        aria-controls={contentId}
        expanded={expanded}
        leading={expanded ? (
          <Wrench className="h-3.5 w-3.5 shrink-0 text-(--icon-muted)" />
        ) : (
          <ProcessActivityIconStack content={segment.projection.content} />
        )}
        onClick={expansion.toggle}
        tone={warning ? "danger" : active ? "active" : "default"}
      >
        <span
          aria-live={active ? "polite" : undefined}
          className={cn(
            "min-w-0 flex-1 truncate",
            active && "nexus-live-tool-text",
          )}
          data-live-tool-text={active || undefined}
        >
          {summary}
        </span>
      </MessageDetailToggle>

      {expanded ? (
        <div data-tool-run-detail-list className="pt-1" id={contentId}>
          <MessageDetailScroll followContent={streaming && active}>
            <ToolProcessSegmentContent
              activity={activity}
              environment={environment}
              permissions={permissions}
              projection={segment.projection}
              showTrailingActivity={false}
              streaming={streaming && active}
            />
          </MessageDetailScroll>
        </div>
      ) : streaming && activity.state ? (
        <LocalizedMessageActivityStatus
          className="pt-1"
          state={activity.state}
        />
      ) : null}
    </div>
  );
}

function formatToolRunSummary(
  segment: ToolRunSegment,
  phase: ToolRunSegment["phase"],
  t: I18nContextValue["t"],
): string {
  let statusKey: TranslationKey | null = null;
  if (phase === "error") {
    statusKey = "message.failed";
  } else if (phase === "round_failed") {
    statusKey = "message.tool_status_round_failed";
  } else if (phase === "stopped") {
    statusKey = "message.stopped";
  } else if (phase === "rejected") {
    statusKey = "capability.pairing_status_rejected";
  } else if (phase === "superseded") {
    statusKey = "message.tool_run_superseded";
  } else if (phase === "no_result") {
    statusKey = "message.tool_status_no_result";
  }
  const latestToolUse = segment.projection.content.findLast(
    (block): block is Extract<ContentBlock, { type: "tool_use" }> => (
      block.type === "tool_use"
    ),
  );
  const naturalSummary = segment.summaryText?.trim() || null;
  const activeFallback = latestToolUse
    ? getLocalizedToolActivityLabel(
        latestToolUse.name,
        t,
        latestToolUse.input,
      )
    : t("team.delivery_running");
  const parts = [phase === "active"
    ? naturalSummary ?? activeFallback
    : t("message.tool_run_history")];
  if (
    statusKey
    && parts[0] !== t(statusKey)
  ) {
    parts.push(t(statusKey));
  }
  // 被恢复的历史失败不再染红，但异常数仍保留在审计摘要里。
  if (phase !== "active" && segment.errorCount > 0) {
    const errorKey = segment.errorCount === 1
      ? "message.process_error_one"
      : "message.process_error_other";
    parts.push(t(errorKey, { count: segment.errorCount }));
  }
  return parts.join(" · ");
}

function ToolProcessSegmentContent({
  activity,
  environment,
  permissions,
  projection,
  showTrailingActivity,
  streaming,
}: {
  activity: AssistantActivityState;
  environment: AssistantContentEnvironment;
  permissions: AssistantPermissionState;
  projection: ContentProjection;
  showTrailingActivity: boolean;
  streaming: boolean;
}) {
  return (
    <ContentRenderer
      canRespondToPermissions={environment.canRespondToPermissions}
      className="space-y-0.5"
      content={projection.content}
      defaultThinkingExpanded={false}
      fallbackActivityLabel={activity.label}
      fallbackActivityState={activity.state}
      hiddenToolNames={environment.hiddenToolNames}
      isStreaming={streaming}
      onOpenSubagentTask={environment.onOpenSubagentTask}
      onOpenWorkspaceFile={environment.onOpenWorkspaceFile}
      pendingPermissionsByToolUseId={permissions.matchedByToolUseId}
      permissionReadOnlyReason={environment.permissionReadOnlyReason}
      showTrailingActivity={showTrailingActivity}
      streamingBlockIndexes={projection.streamingIndexes}
      unresolvedToolStatus={environment.unresolvedToolStatus}
      workspaceAgentId={environment.workspaceAgentId}
      agentMentionDirectory={environment.agentMentionDirectory}
      onOpenAgentContact={environment.onOpenAgentContact}
    />
  );
}

function collectInteractiveToolUseIds(
  permissions: AssistantPermissionState["all"],
  matchedByToolUseId: AssistantPermissionState["matchedByToolUseId"],
  content: readonly ContentBlock[],
): Set<string> {
  const toolUseIds = new Set<string>(
    matchedByToolUseId.keys(),
  );
  permissions.forEach((permission) => {
    if (permission.tool_use_id) {
      toolUseIds.add(permission.tool_use_id);
    }
  });
  content.forEach((block) => {
    if (
      block.type === "tool_use"
      && isGenerativeUIWidgetToolName(block.name)
    ) {
      toolUseIds.add(block.id);
    }
  });
  return toolUseIds;
}
