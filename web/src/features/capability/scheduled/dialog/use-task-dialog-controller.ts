// INPUT: Scheduled 创建/编辑表单、owner scope、服务端版本/回执与 FailureCore。
// OUTPUT: 表单资源、提交命令、精简失败事实和显式对账动作。
// POS: Scheduled 表单控制器；创建 ID 可跨重载恢复，更新结果以服务端事实为准。

"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  createScheduledTaskApi,
  getScheduledTaskCreateRequestApi,
  updateScheduledTaskApi,
} from "@/lib/api/capability/scheduled-task-api";
import { isExternalSessionChannel } from "@/lib/conversation/external-session";
import { parseSessionKey } from "@/lib/conversation/session-key";
import { getErrorMessage, getResourceFailure, type ResourceFailure } from "@/lib/error-message";
import { type I18nContextValue, useI18n } from "@/shared/i18n/i18n-context";
import { generateUuid } from "@/shared/lib/uuid";
import type {
  ScheduledTaskCreateRequestStatus,
  ScheduledTaskItem,
  UpdateScheduledTaskParams,
} from "@/types/capability/scheduled-task/task";

import {
  clearScheduledTaskCreateRequestId,
  loadScheduledTaskCreateRequestId,
  saveScheduledTaskCreateRequestId,
} from "../controller/scheduled-task-create-intent";
import { scheduledTaskConfigurationCommandTarget } from "../controller/scheduled-task-directory-model";
import {
  projectScheduledTaskMutationFailure,
  type ScheduledTaskMutationFailureProjection,
} from "../controller/scheduled-task-mutation-outcome";
import { buildDefaultTaskDialogInitialState, buildTaskDialogInitialState } from "./form/task-form-initializer";
import {
  buildScheduledTaskPayload,
  getTaskDialogValidationError,
  type TaskDialogSubmitContext,
} from "./form/task-form-submit";
import { useTaskForm } from "./form/use-task-form";
import { useTaskDialogData } from "./resources/use-task-dialog-data";
import { useTaskSchedule } from "./schedule/use-task-schedule";
import type { TaskDialogCreatePreset, TaskDialogRefs, TaskDialogSessionOption } from "./scheduled-task-dialog-types";

interface TaskDialogControllerOptions {
  agentId: string;
  createPreset?: TaskDialogCreatePreset | null;
  initialTask?: ScheduledTaskItem | null;
  isOpen: boolean;
  onAccessFailure?: (failure: ResourceFailure) => void;
  onClose: () => void;
  onConfirmMutationReviewed?: (command: "update", targetId: string) => void;
  onCreated?: (task: ScheduledTaskItem) => void | Promise<void>;
  onCreateIntentResolved?: (status?: ScheduledTaskCreateRequestStatus) => void;
  onIsMutationBlocked?: (jobId: string) => boolean;
  onReconcile?: () => Promise<void>;
  onSaved?: (task: ScheduledTaskItem) => void | Promise<void>;
  scopeKey: string | null;
}

function createTaskRequestId(): string {
  return `web-create:${generateUuid()}`;
}

function needsLegacyDeliveryRebind(task: ScheduledTaskItem | null): boolean {
  if (!task || task.execution_kind === "script" || task.delivery.mode === "none") return false;
  const parsed = parseSessionKey(task.delivery.session_key?.trim() || task.delivery.to?.trim() || "");
  return !parsed.is_structured || (parsed.kind === "agent" && parsed.channel === "internal" && parsed.ref === "automation-inbox");
}

function isUnavailableExternalSession(
  resource: { error: unknown; loading: boolean },
  options: readonly TaskDialogSessionOption[],
  selectedKey: string,
): boolean {
  return !resource.loading
    && !resource.error
    && Boolean(selectedKey)
    && isExternalSessionChannel(null, selectedKey)
    && !options.some((option) => option.value === selectedKey);
}

function localMutationFailure(
  effect: "not_applied" | "unknown",
  message: string,
  category: ScheduledTaskMutationFailureProjection["category"] = null,
): ScheduledTaskMutationFailureProjection {
  return {
    access: null,
    blocksRepeat: effect !== "not_applied",
    category,
    code: null,
    effect,
    message,
    transportRequestId: null,
  };
}

function buildUpdatePayload(
  payload: UpdateScheduledTaskParams,
  initialTask: ScheduledTaskItem,
  expiresAtDraft: string,
  permissionModeDraft: TaskDialogSubmitContext["form"]["permissionMode"],
): UpdateScheduledTaskParams {
  // source 是任务创建来源，不是可编辑配置；更新时保持原始 provenance。
  const { source: _source, ...configurationPayload } = payload;
  const next: UpdateScheduledTaskParams = permissionModeDraft === "copy"
    ? { ...configurationPayload, permission_mode: "" as const }
    : configurationPayload;
  return expiresAtDraft.trim() || initialTask.expires_at === null
    ? next
    : { ...next, clear_expires_at: true };
}

async function submitTaskDialog(
  context: TaskDialogSubmitContext,
  createRequestId: string,
  initialTask: ScheduledTaskItem | null,
  t: I18nContextValue["t"],
  callbacks: Pick<TaskDialogControllerOptions, "onCreated" | "onSaved">,
): Promise<void> {
  const payload = buildScheduledTaskPayload(context, t);
  if (initialTask) {
    const updatePayload = buildUpdatePayload(payload, initialTask, context.form.expiresAt, context.form.permissionMode);
    updatePayload.expected_configuration_version = initialTask.configuration_version;
    const updated = await updateScheduledTaskApi(initialTask.job_id, updatePayload);
    await callbacks.onSaved?.(updated);
    return;
  }
  const created = await createScheduledTaskApi({ ...payload, request_id: createRequestId });
  await callbacks.onCreated?.(created);
}

export function useTaskDialogController({
  agentId,
  createPreset = null,
  initialTask = null,
  isOpen,
  onAccessFailure,
  onClose,
  onConfirmMutationReviewed,
  onCreated,
  onCreateIntentResolved,
  onIsMutationBlocked,
  onReconcile,
  onSaved,
  scopeKey,
}: TaskDialogControllerOptions) {
  const { t } = useI18n();
  const initialState = useMemo(
    () => (initialTask ? buildTaskDialogInitialState(initialTask) : buildDefaultTaskDialogInitialState(agentId, createPreset)),
    [agentId, createPreset, initialTask],
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [createRequestId, setCreateRequestId] = useState(createTaskRequestId);
  const [isRestoredCreateIntent, setIsRestoredCreateIntent] = useState(false);
  const [isReconciling, setIsReconciling] = useState(false);
  const [isMutationReviewed, setIsMutationReviewed] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [mutationFailure, setMutationFailure] = useState<ScheduledTaskMutationFailureProjection | null>(null);

  const mutationFailureRef = useRef<ScheduledTaskMutationFailureProjection | null>(null);
  const activeCreateRequestCheckRef = useRef<string | null>(null);
  const activeScopeKeyRef = useRef(scopeKey);
  const submitInFlightRef = useRef(false);
  const refs: TaskDialogRefs = {
    dailyPickerAnchorRef: useRef<HTMLButtonElement>(null),
    nameRef: useRef<HTMLInputElement>(null),
    singlePickerAnchorRef: useRef<HTMLButtonElement>(null),
  };

  useLayoutEffect(() => { activeScopeKeyRef.current = scopeKey; }, [scopeKey]);

  const updateMutationFailure = useCallback((failure: ScheduledTaskMutationFailureProjection | null) => {
    mutationFailureRef.current = failure;
    setMutationFailure(failure);
  }, []);

  const restoreCreateIntent = useCallback((requestId: string) => {
    setCreateRequestId(requestId);
    setIsRestoredCreateIntent(true);
    updateMutationFailure(localMutationFailure("unknown", t("capability.scheduled_dialog_create_restored_message")));
  }, [t, updateMutationFailure]);

  const startFreshCreateIntent = useCallback(() => {
    setCreateRequestId(createTaskRequestId());
    setIsRestoredCreateIntent(false);
    updateMutationFailure(null);
    setFormError(null);
  }, [updateMutationFailure]);

  const clearError = useCallback(() => {
    if (!mutationFailureRef.current?.blocksRepeat) setFormError(null);
  }, []);

  const form = useTaskForm(initialState.form, clearError);
  const schedule = useTaskSchedule(initialState.schedule, clearError);
  const { hydrate: hydrateForm, resolveDefaultSessions } = form;
  const { resolveSelectedRoomIds } = form.actions;
  const { hydrate: hydrateSchedule } = schedule;
  const data = useTaskDialogData({ form: form.draft, isOpen });

  useEffect(() => {
    if (!initialTask && isOpen && !isSubmitting && !isRestoredCreateIntent && !mutationFailure) {
      resolveDefaultSessions(
        data.sessions.loading || data.sessions.error ? [] : data.sessionOptions,
        data.deliverySessions.loading || data.deliverySessions.error ? [] : data.deliverySessionOptions,
      );
    }
  }, [
    data.deliverySessionOptions, data.deliverySessions.error, data.deliverySessions.loading,
    data.sessionOptions, data.sessions.error, data.sessions.loading,
    initialTask, isOpen, isRestoredCreateIntent, isSubmitting, mutationFailure, resolveDefaultSessions,
  ]);

  const selectedSession = data.sessionOptions.find((option) => option.value === form.draft.selectedSessionKey) ?? null;
  const selectedReplySession = data.deliverySessionOptions.find(
    (option) => option.value === form.draft.selectedReplySessionKey,
  ) ?? null;
  const needsSessionRebind = initialTask?.session_binding_state === "rebind_required"
    || isUnavailableExternalSession(data.sessions, data.sessionOptions, form.draft.selectedSessionKey)
    || isUnavailableExternalSession(data.deliverySessions, data.deliverySessionOptions, form.draft.selectedReplySessionKey)
    || needsLegacyDeliveryRebind(initialTask ?? null);
  const updateTargetId = initialTask
    ? scheduledTaskConfigurationCommandTarget(initialTask.job_id, initialTask.configuration_version)
    : null;

  const submitContext = useMemo<TaskDialogSubmitContext>(() => ({
    defaultDeliveryRoomAgentId: data.defaultDeliveryRoomAgentId,
    defaultExecutionRoomAgentId: data.defaultExecutionRoomAgentId,
    form: form.draft,
    schedule: schedule.draft,
    selectedReplySession,
    selectedSession,
  }), [
    data.defaultDeliveryRoomAgentId, data.defaultExecutionRoomAgentId,
    form.draft, schedule.draft, selectedReplySession, selectedSession,
  ]);

  const hydrate = useCallback(() => {
    hydrateForm(initialState.form);
    hydrateSchedule(initialState.schedule);
    setFormError(null);
    setIsReconciling(false);
    setIsMutationReviewed(false);
    setIsSubmitting(false);
    updateMutationFailure(null);
    setIsRestoredCreateIntent(false);
    submitInFlightRef.current = false;
    if (!initialTask) {
      const restoredRequestId = loadScheduledTaskCreateRequestId(scopeKey);
      if (restoredRequestId) restoreCreateIntent(restoredRequestId);
      else startFreshCreateIntent();
    }
  }, [hydrateForm, hydrateSchedule, initialState, initialTask, restoreCreateIntent, scopeKey, startFreshCreateIntent, updateMutationFailure]);

  const handleSubmit = useCallback(async () => {
    if (submitInFlightRef.current || mutationFailureRef.current?.blocksRepeat) return;
    const validationError = getTaskDialogValidationError(submitContext, t);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    const submissionScopeKey = scopeKey;
    submitInFlightRef.current = true;
    setIsSubmitting(true);
    setFormError(null);
    updateMutationFailure(null);
    setIsMutationReviewed(false);
    if (!initialTask) saveScheduledTaskCreateRequestId(scopeKey, createRequestId);
    try {
      await submitTaskDialog(submitContext, createRequestId, initialTask, t, { onCreated, onSaved });
      if (!initialTask) clearScheduledTaskCreateRequestId(submissionScopeKey, createRequestId);
      if (activeScopeKeyRef.current !== submissionScopeKey) return;
      if (!initialTask) {
        onCreateIntentResolved?.("committed");
        setCreateRequestId(createTaskRequestId());
      }
      onClose();
    } catch (error) {
      const fallback = initialTask ? t("capability.scheduled_dialog_save_failed") : t("capability.scheduled_dialog_create_failed");
      const projection = projectScheduledTaskMutationFailure(error, getErrorMessage(error, fallback));
      if (projection.access) {
        if (!initialTask && !projection.blocksRepeat) {
          clearScheduledTaskCreateRequestId(submissionScopeKey, createRequestId);
          onCreateIntentResolved?.();
        }
        if (activeScopeKeyRef.current === submissionScopeKey) {
          onAccessFailure?.({ access: projection.access, message: projection.message });
        }
        return;
      }
      if (projection.blocksRepeat) setIsMutationReviewed(false);
      else if (!initialTask) clearScheduledTaskCreateRequestId(submissionScopeKey, createRequestId);
      if (activeScopeKeyRef.current !== submissionScopeKey) return;
      if (!projection.blocksRepeat && !initialTask) {
        const nextRequestId = loadScheduledTaskCreateRequestId(submissionScopeKey);
        onCreateIntentResolved?.();
        if (nextRequestId) {
          restoreCreateIntent(nextRequestId);
          return;
        }
      }
      updateMutationFailure(projection);
      if (!projection.blocksRepeat && !initialTask) {
        setCreateRequestId(createTaskRequestId());
        setIsRestoredCreateIntent(false);
      }
    } finally {
      if (activeScopeKeyRef.current === submissionScopeKey) {
        submitInFlightRef.current = false;
        setIsSubmitting(false);
      }
    }
  }, [
    createRequestId, initialTask, onAccessFailure, onClose, onCreated,
    onCreateIntentResolved, onSaved, restoreCreateIntent, scopeKey, submitContext, t, updateMutationFailure,
  ]);

  const reconcileCreateRequest = useCallback(async (requestId: string): Promise<void> => {
    const requestScopeKey = scopeKey;
    const checkKey = `${requestScopeKey ?? "no-scope"}:${requestId}`;
    if (activeCreateRequestCheckRef.current === checkKey) return;
    activeCreateRequestCheckRef.current = checkKey;
    try {
      const result = await getScheduledTaskCreateRequestApi(requestId);
      if (activeScopeKeyRef.current !== requestScopeKey) return;
      if (
        result.request_id !== requestId
        || !["committed", "gone", "not_found"].includes(result.status)
        || (result.status === "committed" ? !result.task : Boolean(result.task))
      ) {
        throw new Error(t("capability.scheduled_dialog_create_status_invalid"));
      }
      if (result.status === "committed" && result.task) {
        clearScheduledTaskCreateRequestId(requestScopeKey, requestId);
        setCreateRequestId(createTaskRequestId());
        setIsRestoredCreateIntent(false);
        updateMutationFailure(null);
        onCreateIntentResolved?.(result.status);
        await onCreated?.(result.task);
        if (activeScopeKeyRef.current === requestScopeKey) onClose();
        return;
      }
      if (result.status === "gone") {
        clearScheduledTaskCreateRequestId(requestScopeKey, requestId);
        const nextRequestId = loadScheduledTaskCreateRequestId(requestScopeKey);
        if (nextRequestId) {
          restoreCreateIntent(nextRequestId);
        } else {
          setCreateRequestId(createTaskRequestId());
          setIsRestoredCreateIntent(false);
          updateMutationFailure(localMutationFailure("not_applied", t("capability.scheduled_dialog_create_gone")));
        }
        onCreateIntentResolved?.(result.status);
        return;
      }
      // not_found 无法排除已受理请求正在提交；保留锁，只允许用户显式开启新意图。
      setIsRestoredCreateIntent(true);
      updateMutationFailure(localMutationFailure("unknown", t("capability.scheduled_dialog_create_not_found"), "not_found"));
    } catch (error) {
      if (activeScopeKeyRef.current !== requestScopeKey) return;
      const failure = getResourceFailure(error, t("capability.scheduled_dialog_create_status_failed"));
      if (failure.access) onAccessFailure?.(failure);
      throw error;
    } finally {
      if (activeCreateRequestCheckRef.current === checkKey) activeCreateRequestCheckRef.current = null;
    }
  }, [onAccessFailure, onClose, onCreated, onCreateIntentResolved, restoreCreateIntent, scopeKey, t, updateMutationFailure]);

  const startNewCreateIntent = useCallback(() => {
    if (initialTask || isReconciling || isSubmitting) return;
    clearScheduledTaskCreateRequestId(scopeKey, createRequestId);
    onCreateIntentResolved?.();
    const nextRequestId = loadScheduledTaskCreateRequestId(scopeKey);
    if (nextRequestId) restoreCreateIntent(nextRequestId);
    else startFreshCreateIntent();
  }, [createRequestId, initialTask, isReconciling, isSubmitting, onCreateIntentResolved, restoreCreateIntent, scopeKey, startFreshCreateIntent]);

  const confirmReviewedMutation = useCallback(() => {
    if (!initialTask || !isMutationReviewed || isReconciling || isSubmitting) return;
    const reviewedScopeKey = scopeKey;
    onConfirmMutationReviewed?.("update", updateTargetId ?? initialTask.job_id);
    if (activeScopeKeyRef.current !== reviewedScopeKey) return;
    updateMutationFailure(null);
    setFormError(null);
    setIsMutationReviewed(false);
    // 当前表单仍基于旧 configuration_version，解除保护后必须重新打开。
    onClose();
  }, [initialTask, isMutationReviewed, isReconciling, isSubmitting, onClose, onConfirmMutationReviewed, scopeKey, updateMutationFailure, updateTargetId]);

  const reconcileMutation = useCallback(async () => {
    if (
      !mutationFailureRef.current?.blocksRepeat
      || (initialTask && (!onReconcile || !onIsMutationBlocked))
      || isReconciling
    ) {
      return;
    }
    const reconcileScopeKey = scopeKey;
    setIsReconciling(true);
    try {
      if (!initialTask) {
        await reconcileCreateRequest(createRequestId);
        return;
      }
      await onReconcile?.();
      if (activeScopeKeyRef.current === reconcileScopeKey) setIsMutationReviewed(true);
    } catch {
      // 保留当前锁等待用户重试对账。
    } finally {
      if (activeScopeKeyRef.current === reconcileScopeKey) setIsReconciling(false);
    }
  }, [createRequestId, initialTask, isReconciling, onIsMutationBlocked, onReconcile, reconcileCreateRequest, scopeKey]);

  useEffect(() => {
    resolveSelectedRoomIds({
      deliveryRoomId: data.resolvedDeliveryRoomId,
      executionRoomId: data.resolvedExecutionRoomId,
    });
  }, [data.resolvedDeliveryRoomId, data.resolvedExecutionRoomId, resolveSelectedRoomIds]);

  useEffect(() => {
    const restoredRequestId = loadScheduledTaskCreateRequestId(scopeKey);
    if (restoredRequestId) void reconcileCreateRequest(restoredRequestId).catch(() => undefined);
  }, [reconcileCreateRequest, scopeKey]);

  useEffect(() => {
    if (isOpen) hydrate();
  }, [hydrate, isOpen]);

  return {
    clearError,
    confirmReviewedMutation,
    data,
    form,
    formError,
    handleSubmit,
    isCloseBlocked: isSubmitting || isReconciling || Boolean(mutationFailure?.blocksRepeat),
    isMutationReviewed,
    isReconciling,
    isRestoredCreateIntent,
    isSubmitting,
    mutationFailure,
    needsSessionRebind,
    reconcileMutation,
    refs,
    schedule,
    startNewCreateIntent,
  };
}
