import { useCallback } from "react";
import { notifyDesktopDiagnostic } from "@/config/desktop-runtime";

import type {
  AgentConversationDefaultDeliveryPolicy,
  AgentConversationDeliveryPolicy,
  AgentConversationRuntimePhase,
} from "@/types/agent/agent-conversation";
import type { MessageAttachment } from "@/types/conversation/message/attachment";

import type { ComposerDraftSnapshot } from "../composer-draft-store";
import { resolveComposerDelivery } from "../composer-model";

type DeliverMessage = (
  content: string,
  deliveryPolicy: AgentConversationDeliveryPolicy,
  attachments?: MessageAttachment[],
  targetAgentIDs?: string[],
) => void | Promise<void>;

interface UseComposerMessageSubmitOptions {
  attachmentCount: number;
  claimDraftSubmission: () => ComposerDraftSnapshot | null;
  clearAttachmentError: () => void;
  defaultDeliveryPolicy: AgentConversationDefaultDeliveryPolicy;
  input: string;
  isLoading: boolean;
  isPreparingAttachments: boolean;
  onEnqueueMessage: DeliverMessage;
  onSendMessage: DeliverMessage;
  prepareAttachments: () => Promise<MessageAttachment[] | null>;
  queueItemCount: number;
  queueWhenSessionBusy: boolean;
  quote: string | null;
  recordHistory: (value: string) => void;
  resetTextareaHeight: () => void;
  restoreFailedDraftSubmission: (
    submittedDraft: ComposerDraftSnapshot,
  ) => boolean;
  runtimePhase: AgentConversationRuntimePhase | null;
  targetAgentIDs: string[];
}

interface ComposerMessageSubmission {
  content: string;
  typed: string;
  deliver: DeliverMessage;
  policy: AgentConversationDeliveryPolicy;
}

/** 受理状态未知时禁止回填草稿，避免把可能已落盘的消息再次发送。 */
export function shouldRestoreMessageDraftAfterFailure(error: unknown): boolean {
  return !(error instanceof Error
    && error.name === "RequestAcceptanceUnknownError");
}

export function useComposerMessageSubmit(
  {
    attachmentCount,
    claimDraftSubmission,
    clearAttachmentError,
    defaultDeliveryPolicy,
    input,
    isLoading,
    isPreparingAttachments,
    onEnqueueMessage,
    onSendMessage,
    prepareAttachments,
    queueItemCount,
    queueWhenSessionBusy,
    quote,
    recordHistory,
    resetTextareaHeight,
    restoreFailedDraftSubmission,
    runtimePhase,
    targetAgentIDs,
  }: UseComposerMessageSubmitOptions,
) {
  return useCallback(
    () => runComposerMessageSubmission({
      attachmentCount,
      claimDraftSubmission,
      clearAttachmentError,
      defaultDeliveryPolicy,
      input,
      isLoading,
      isPreparingAttachments,
      onEnqueueMessage,
      onSendMessage,
      prepareAttachments,
      queueItemCount,
      queueWhenSessionBusy,
      quote,
      recordHistory,
      resetTextareaHeight,
      restoreFailedDraftSubmission,
      runtimePhase,
      targetAgentIDs,
    }),
    [
      attachmentCount,
      claimDraftSubmission,
      clearAttachmentError,
      defaultDeliveryPolicy,
      input,
      isLoading,
      isPreparingAttachments,
      onEnqueueMessage,
      onSendMessage,
      prepareAttachments,
      queueItemCount,
      queueWhenSessionBusy,
      quote,
      recordHistory,
      resetTextareaHeight,
      restoreFailedDraftSubmission,
      runtimePhase,
      targetAgentIDs,
    ],
  );
}

async function runComposerMessageSubmission(
  options: UseComposerMessageSubmitOptions,
): Promise<void> {
  const submission = resolveMessageSubmission(options);
  if (!submission) {
    return;
  }
  let submittedDraft: ComposerDraftSnapshot | null = null;
  try {
    const attachments = await options.prepareAttachments();
    if (!attachments) {
      return;
    }
    const delivery = submission.deliver(
      submission.content,
      submission.policy,
      attachments,
      options.targetAgentIDs,
    );
    submittedDraft = options.claimDraftSubmission();
    if (submittedDraft) {
      options.clearAttachmentError();
      options.resetTextareaHeight();
    }
    await delivery;
    if (submission.typed) {
      options.recordHistory(submission.typed);
    }
  } catch (error) {
    if (submittedDraft && shouldRestoreMessageDraftAfterFailure(error)) {
      options.restoreFailedDraftSubmission(submittedDraft);
    }
    console.error("发送消息失败:", error);
    notifyDesktopDiagnostic("composer.submit_failed", {}, error);
  }
}

function resolveMessageSubmission(
  options: UseComposerMessageSubmitOptions,
): ComposerMessageSubmission | null {
  const typed = options.input.trim();
  const content = appendComposerQuote(typed, options.quote);
  if (!canStartMessageSubmission(content, options)) {
    return null;
  }
  const delivery = resolveComposerDelivery(
    [
      options.isLoading,
      options.queueItemCount > 0,
      options.runtimePhase !== null && options.runtimePhase !== "idle",
    ].some(Boolean),
    options.queueWhenSessionBusy,
    options.defaultDeliveryPolicy,
  );
  const handlers = {
    enqueue: options.onEnqueueMessage,
    send: options.onSendMessage,
  };
  const deliver = handlers[delivery.handler];
  return { content, deliver, policy: delivery.policy, typed };
}

/** 引用片段附在正文之后，保证 `/plan` 等前导指令仍位于消息开头。 */
function appendComposerQuote(content: string, quote: string | null | undefined): string {
  const snippet = quote?.trim();
  if (!snippet) {
    return content;
  }
  const fenced = `\`\`\`text\n${snippet}\n\`\`\``;
  return content ? `${content}\n\n${fenced}` : fenced;
}

function canStartMessageSubmission(
  content: string,
  options: UseComposerMessageSubmitOptions,
): boolean {
  const hasContent = [Boolean(content), options.attachmentCount > 0].some(
    Boolean,
  );
  return [
    hasContent,
    !options.isPreparingAttachments,
    options.runtimePhase !== "awaiting_permission",
  ].every(Boolean);
}
