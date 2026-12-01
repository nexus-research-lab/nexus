"use client";

/**
 * INPUT: Tool 生命周期、只读交互原因和可选 generation-bound 完整结果引用。
 * OUTPUT: 展开/复制动作及稳定 ToolBlock 展示模型；权限决策只归 Composer。
 * POS: ToolBlock 的交互与按需完整结果控制器。
 */

import { useCallback } from "react";

import { useScrollAnchoredState } from "@/features/conversation/shared/timeline/scroll/use-scroll-anchored-state";
import { useCopyToClipboard } from "@/shared/lib/react/use-copy-to-clipboard";
import { useI18n } from "@/shared/i18n/i18n-context";
import { getSessionMessageDetailApi } from "@/lib/api/conversation/session-api";
import type { ToolResultContent } from "@/types/conversation/message/content";

import { buildToolBlockViewModel } from "./tool-block-model";
import type { ToolBlockProps } from "./tool-block-types";

export function useToolBlockController({
  endTime,
  interactionDisabled = false,
  interactionDisabledReason,
  liveProgress,
  startTime,
  status = "success",
  toolResult,
  toolUse,
}: Pick<
  ToolBlockProps,
  | "endTime"
  | "interactionDisabled"
  | "interactionDisabledReason"
  | "liveProgress"
  | "startTime"
  | "status"
  | "toolResult"
  | "toolUse"
>) {
  const localization = useI18n();
  const expansion = useScrollAnchoredState(false);
  const { copied, copy } = useCopyToClipboard();
  const model = buildToolBlockViewModel({
    endTime,
    interactionDisabled,
    interactionDisabledReason,
    localization,
    liveProgress,
    startTime,
    status,
    toolResult,
    toolUse,
  });
  const copyResult = useCallback(async () => {
    try {
      const content = getToolResultCopyText(
        await resolveCompleteToolResult(toolResult),
      );
      if (content === null) {
        return;
      }
      await copy(content);
    } catch (error) {
      console.error("[conversation] Failed to copy complete tool result", error);
    }
  }, [copy, toolResult]);
  return {
    anchorRef: expansion.anchorRef,
    header: {
      copied,
      isExpanded: expansion.isOpen,
      model,
      onCopyResult: copyResult,
      onToggle: expansion.toggle,
    },
    isExpanded: expansion.isOpen,
    model,
  };
}

async function resolveCompleteToolResult(
  toolResult: ToolResultContent | undefined,
): Promise<ToolResultContent | undefined> {
  const detailRef = toolResult?.detail_ref?.trim();
  const sessionKey = toolResult?.detail_session_key?.trim();
  if (!toolResult || !detailRef || !sessionKey) {
    return toolResult;
  }
  const detail = await getSessionMessageDetailApi(sessionKey, detailRef);
  return { ...toolResult, content: detail.content };
}

function getToolResultCopyText(
  toolResult: ToolResultContent | undefined,
): string | null {
  if (!toolResult) {
    return null;
  }
  if (typeof toolResult.content === "string") {
    return toolResult.content;
  }
  return JSON.stringify(toolResult.content, null, 2);
}
