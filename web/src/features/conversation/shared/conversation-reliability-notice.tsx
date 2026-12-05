/**
 * INPUT: Conversation reliability 的 transport、provider retry 与用户级失败分类。
 * OUTPUT: 与 Composer 输入框内缘对齐、不含技术详情的单句状态和必要刷新动作。
 * POS: DM 与 Room 共用的可靠性状态展示；不进入消息 Feed。
 */
"use client";

import { LoaderCircle, RefreshCw, TriangleAlert, WifiOff } from "lucide-react";

import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { cn } from "@/shared/ui/class-name";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import type {
  ConversationFailureCode,
  ConversationReliabilitySnapshot,
} from "@/types/agent/agent-conversation-reliability";

import { CONVERSATION_COMPOSER_LANE_CLASS_NAME } from "./conversation-panel-styles";

const WARNING_FAILURE_CODES = new Set<ConversationFailureCode>([
  "connection_unavailable",
  "delivery_unknown",
  "provider_unavailable",
  "session_load_failed",
  "usage_limited",
]);

const RECONCILABLE_FAILURE_CODES = new Set<ConversationFailureCode>([
  "delivery_unknown",
  "session_load_failed",
]);

function failureTitleKey(code: ConversationFailureCode): TranslationKey {
  return code === "validation_failed"
    ? "conversation.reliability.request_rejected"
    : (`conversation.reliability.${code}` as TranslationKey);
}

export function ConversationReliabilityNotice({
  compact,
  isReconciling,
  onReconcile,
  reliability,
}: {
  compact: boolean;
  isReconciling: boolean;
  onReconcile: () => void;
  reliability: ConversationReliabilitySnapshot;
}) {
  const { t } = useI18n();
  const failureCode: ConversationFailureCode | null = reliability.transport_phase === "unavailable"
    ? "connection_unavailable"
    : reliability.transport_phase === "recovering" || reliability.provider_retry
      ? null
      : reliability.failure?.code ?? null;
  const recoveringMessage = reliability.transport_phase === "recovering"
    ? t("conversation.reliability.connection_recovering")
    : reliability.provider_retry
      ? t("conversation.reliability.provider_retrying")
      : null;

  if (!failureCode && !recoveringMessage) return null;

  const isRecovering = failureCode === null;
  const Icon = isRecovering ? LoaderCircle : failureCode === "connection_unavailable" ? WifiOff : TriangleAlert;
  const canReconcile = failureCode !== null && RECONCILABLE_FAILURE_CODES.has(failureCode);

  return (
    <div
      className={cn(
        compact
          ? "px-4 pt-1"
          : `${CONVERSATION_COMPOSER_LANE_CLASS_NAME} px-3 pt-1 sm:px-5 xl:px-6`,
      )}
    >
      <UiInlineNotice
        action={canReconcile
          ? { icon: <RefreshCw />, label: t("common.refresh"), onClick: onReconcile, pending: isReconciling }
          : undefined}
        data-conversation-failure-code={failureCode ?? undefined}
        data-conversation-reliability={isRecovering ? "recovering" : "failure"}
        icon={<Icon className={cn(isRecovering && getUiSpinnerClassName({ size: "sm" }))} />}
        message={failureCode ? t(`conversation.reliability.${failureCode}_impact` as TranslationKey) : recoveringMessage ?? ""}
        title={failureCode ? t(failureTitleKey(failureCode)) : undefined}
        tone={isRecovering ? "neutral" : WARNING_FAILURE_CODES.has(failureCode) ? "warning" : "danger"}
      />
    </div>
  );
}
