/**
 * INPUT: tool block、精确匹配请求、execution terminal fallback 与只读交互原因。
 * OUTPUT: 工具状态与只读执行证据；结构化问答与权限操作统一由 Composer 持有。
 * POS: StructuredContent 中禁止消息上下文重新挂载人工交互选项的工具展示边界。
 */
import type { ReactNode } from "react";

import { isGenerativeUIWidgetToolName } from "@/lib/conversation/conversation-events";
import type { PendingPermission } from "@/types/conversation/interaction/permission";
import type { ToolUseContent } from "@/types/conversation/message/content";

import { GenerativeUIBlock } from "../../../blocks/tool/generative-ui-block";
import { ToolBlock } from "../../../blocks/tool/tool-block";
import type { UnresolvedToolStatus } from "./content-renderer-contract";
import {
  resolveToolBlockStatus,
  type StructuredContentProjection,
} from "./content-renderer-model";

interface ContentToolBlockContext {
  canRespondToPermissions: boolean;
  onOpenSubagentTask?: (
    toolUseId: string,
    hostAgentId?: string | null,
  ) => void;
  onOpenWorkspaceFile?: (path: string) => void;
  pendingPermission?: PendingPermission;
  permissionReadOnlyReason?: string;
  projection: StructuredContentProjection;
  unresolvedToolStatus?: UnresolvedToolStatus;
  workspaceAgentId?: string | null;
}

export function ContentToolBlock({
  block,
  context,
}: {
  block: ToolUseContent;
  context: ContentToolBlockContext;
}): ReactNode {
  const toolUse = context.projection.toolUseById.get(block.id);
  const status = resolveToolBlockStatus(
    toolUse,
    Boolean(context.pendingPermission),
    context.unresolvedToolStatus,
  );
  // A widget only renders a live preview or a confirmed result. Marking a partial widget
  // complete would run its scripts.
  if (isGenerativeUIWidgetToolName(block.name) && (status === "running" || status === "success")) {
    return (
      <GenerativeUIBlock
        complete={status === "success"}
        toolUse={block}
        workspaceAgentId={context.workspaceAgentId}
      />
    );
  }
  return (
    <div className="min-w-0">
      <ToolBlock
        interactionDisabled={!context.canRespondToPermissions}
        interactionDisabledReason={context.permissionReadOnlyReason}
        liveProgress={context.projection.taskProgressByToolUseId.get(block.id) ?? null}
        onOpenSubagentTask={context.onOpenSubagentTask}
        onOpenWorkspaceFile={context.onOpenWorkspaceFile}
        status={status}
        toolResult={toolUse?.result}
        toolUse={block}
        workspaceAgentId={context.workspaceAgentId}
      />
    </div>
  );
}
