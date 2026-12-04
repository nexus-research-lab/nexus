/**
 * INPUT: Tool use/result、运行状态、只读交互原因与工作区动作。
 * OUTPUT: 收起工具摘要或完整输入/结果明细；待确认只显示静态证据，权限决策只归 Composer。
 * POS: DM/Room 共用普通工具执行块编排入口。
 */
"use client";

import type { RefObject } from "react";

import { ToolBlockHeader } from "./header/tool-block-header";
import { ToolBlockResult } from "./tool-block-detail";
import type {
  ToolBlockProps,
  ToolBlockViewModel,
} from "./tool-block-types";
import { useToolBlockController } from "./use-tool-block-controller";
import { isSubagentToolName } from "../../message-content-model";
import { SubagentTaskToolEntry } from "./subagent-task-tool-entry";
import { MessageDetailFrame } from "../../ui/message-rail";

export function ToolBlock({
  toolUse,
  toolResult,
  liveProgress,
  status = "success",
  startTime,
  endTime,
  interactionDisabled = false,
  interactionDisabledReason,
  onOpenSubagentTask,
  onOpenWorkspaceFile,
  workspaceAgentId,
}: ToolBlockProps) {
  const controller = useToolBlockController({
    endTime,
    interactionDisabled,
    interactionDisabledReason,
    liveProgress,
    startTime,
    status,
    toolResult,
    toolUse,
  });
  if (
    isSubagentToolName(toolUse.name)
    && onOpenSubagentTask
    && controller.model.status !== "waiting_permission"
  ) {
    return (
      <div
        className="message-cjk-font min-w-0"
        ref={controller.anchorRef as RefObject<HTMLDivElement>}
      >
        <SubagentTaskToolEntry
          model={controller.model}
          onOpen={() => onOpenSubagentTask(toolUse.id, workspaceAgentId)}
          toolUse={toolUse}
        />
      </div>
    );
  }
  return (
    <div
      className="message-cjk-font group/tool-block min-w-0"
      ref={controller.anchorRef as RefObject<HTMLDivElement>}
    >
      <ToolBlockHeader {...controller.header} />
      <OptionalToolDetails
        isExpanded={controller.isExpanded}
        model={controller.model}
        onOpenWorkspaceFile={onOpenWorkspaceFile}
        toolResult={toolResult}
        workspaceAgentId={workspaceAgentId}
      />
    </div>
  );
}

function OptionalToolDetails({
  isExpanded,
  model,
  onOpenWorkspaceFile,
  toolResult,
  workspaceAgentId,
}: Pick<
  ToolBlockProps,
  "onOpenWorkspaceFile" | "toolResult" | "workspaceAgentId"
> & { isExpanded: boolean; model: ToolBlockViewModel }) {
  if (!isExpanded) {
    return null;
  }
  const inputDetail = model.expandedInputText;
  if (!inputDetail && !toolResult) {
    return null;
  }
  return (
    <MessageDetailFrame>
      <div data-tool-block-details>
        {inputDetail ? (
          <pre
            className="message-cjk-font whitespace-pre-wrap break-all text-xs text-(--text-muted)"
            data-tool-block-input-detail
          >
            {inputDetail}
          </pre>
        ) : null}
        {toolResult ? (
          <div className={inputDetail ? "mt-1.5" : undefined}>
            <ToolBlockResult
              onOpenWorkspaceFile={onOpenWorkspaceFile}
              toolResult={toolResult}
              workspaceAgentId={workspaceAgentId}
            />
          </div>
        ) : null}
      </div>
    </MessageDetailFrame>
  );
}
