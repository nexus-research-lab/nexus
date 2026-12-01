/**
 * INPUT: ToolBlock 展开与结果复制资格。
 * OUTPUT: 复用共享微型 IconButton 的结果复制动作，以及只读展开指示。
 * POS: ToolBlock Header 的唯一动作组；权限决策只归 Composer，不拥有整行展开事件。
 */
import type { MouseEventHandler } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
} from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";

interface ToolBlockHeaderActionsProps {
  canCopyResult: boolean;
  canToggle: boolean;
  copied: boolean;
  expanded: boolean;
  onCopyResult: () => void;
}

export function ToolBlockHeaderActions({
  canCopyResult,
  canToggle,
  copied,
  expanded,
  onCopyResult,
}: ToolBlockHeaderActionsProps) {
  return (
    <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
      <CopyResultAction
        copied={copied}
        onCopyResult={onCopyResult}
        visible={canCopyResult && expanded}
      />
      <ExpansionIndicator canToggle={canToggle} expanded={expanded} />
    </div>
  );
}

function CopyResultAction({
  copied,
  onCopyResult,
  visible,
}: {
  copied: boolean;
  onCopyResult: () => void;
  visible: boolean;
}) {
  const { t } = useI18n();
  if (!visible) {
    return null;
  }
  const CopyIcon = copied ? Check : Copy;
  const label = t(copied
    ? "message.tool_copied_result"
    : "message.tool_copy_result");
  return (
    <UiIconButton
      aria-label={label}
      onClick={stopPropagationAndRun(onCopyResult)}
      size="xs"
      tone={copied ? "success" : "default"}
      tooltip={label}
      variant="ghost"
    >
      <CopyIcon className="h-3.5 w-3.5" />
    </UiIconButton>
  );
}

function ExpansionIndicator({
  canToggle,
  expanded,
}: {
  canToggle: boolean;
  expanded: boolean;
}) {
  if (!canToggle) {
    return null;
  }
  const ExpansionIcon = expanded ? ChevronDown : ChevronRight;
  return (
    <div className="shrink-0 text-(--icon-muted)">
      <ExpansionIcon className="h-3.5 w-3.5" />
    </div>
  );
}

function stopPropagationAndRun(action: () => void): MouseEventHandler<HTMLButtonElement> {
  return (event) => {
    event.stopPropagation();
    action();
  };
}
