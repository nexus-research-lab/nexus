// INPUT: 附件准备失败、明确拒绝和受理未知的发送结果。
// OUTPUT: 所有失败被捕获，只有已认领且明确失败的草稿可恢复；引用片段附在正文之后发送。
// POS: Composer 提交事务的异常边界回归。
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EMPTY_COMPOSER_DRAFT } from "../composer-draft-store";
import { useComposerMessageSubmit } from "./use-composer-message-submit";

afterEach(() => vi.restoreAllMocks());

it("queues input when the runtime phase is active before isLoading catches up", async () => {
  const enqueue = vi.fn().mockResolvedValue(undefined);
  const send = vi.fn().mockResolvedValue(undefined);
  const draft = { ...EMPTY_COMPOSER_DRAFT, input: "follow up" };
  const { result } = renderHook(() => useComposerMessageSubmit({
    attachmentCount: 0,
    claimDraftSubmission: vi.fn(() => draft),
    clearAttachmentError: vi.fn(),
    defaultDeliveryPolicy: "queue",
    input: draft.input,
    isLoading: false,
    isPreparingAttachments: false,
    onEnqueueMessage: enqueue,
    onSendMessage: send,
    prepareAttachments: vi.fn().mockResolvedValue([]),
    queueItemCount: 0,
    queueWhenSessionBusy: true,
    quote: null,
    recordHistory: vi.fn(),
    resetTextareaHeight: vi.fn(),
    restoreFailedDraftSubmission: vi.fn(() => true),
    runtimePhase: "streaming",
    targetAgentIDs: [],
  }));

  await act(async () => { await result.current(); });

  expect(enqueue).toHaveBeenCalledWith("follow up", "queue", [], []);
  expect(send).not.toHaveBeenCalled();
});

it("sends a quote after the typed text and records only the typed text in history", async () => {
  const send = vi.fn().mockResolvedValue(undefined);
  const recordHistory = vi.fn();
  const draft = { ...EMPTY_COMPOSER_DRAFT, input: "/plan 看下报错", quote: "npm ERR! missing script" };
  const options = {
    attachmentCount: 0,
    claimDraftSubmission: vi.fn(() => draft),
    clearAttachmentError: vi.fn(),
    defaultDeliveryPolicy: "queue" as const,
    input: draft.input,
    isLoading: false,
    isPreparingAttachments: false,
    onEnqueueMessage: vi.fn(),
    onSendMessage: send,
    prepareAttachments: vi.fn().mockResolvedValue([]),
    queueItemCount: 0,
    queueWhenSessionBusy: true,
    quote: draft.quote,
    recordHistory,
    resetTextareaHeight: vi.fn(),
    restoreFailedDraftSubmission: vi.fn(() => true),
    runtimePhase: null,
    targetAgentIDs: [],
  };
  const { result, rerender } = renderHook((props) => useComposerMessageSubmit(props), { initialProps: options });

  await act(async () => { await result.current(); });
  expect(send).toHaveBeenLastCalledWith("/plan 看下报错\n\n```text\nnpm ERR! missing script\n```", "queue", [], []);
  expect(recordHistory).toHaveBeenCalledWith("/plan 看下报错");

  rerender({ ...options, input: "  " });
  await act(async () => { await result.current(); });
  expect(send).toHaveBeenLastCalledWith("```text\nnpm ERR! missing script\n```", "queue", [], []);
  expect(recordHistory).toHaveBeenCalledTimes(1);
});
