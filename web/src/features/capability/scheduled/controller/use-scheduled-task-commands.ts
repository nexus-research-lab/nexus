// INPUT: owner-scoped Scheduled 资源、服务端版本/回执与 FailureCore 结果。
// OUTPUT: 运行/配置/权限/删除命令、人工停止确认、权威对账与精简反馈。
// POS: Scheduled 写命令控制器；8 个写命令只声明请求与回执落地，共用 runTaskCommand 的互斥、scope 栅栏与结果未知保护；跨页面结果只以服务端事实为准。

"use client";

import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  confirmScheduledTaskDeletionStoppedApi,
  decideAutomationPermissionRequestApi,
  deleteScheduledTaskApi,
  recoverScheduledTaskRunApi,
  resumeAutomationPermissionRunApi,
  retryScheduledTaskRunDeliveryApi,
  runScheduledTaskApi,
  updateScheduledTaskStatusApi,
} from "@/lib/api/capability/scheduled-task-api";
import { getErrorMessage, type ResourceFailure } from "@/lib/error-message";
import { generateUuid } from "@/shared/lib/uuid";
import { useI18n } from "@/shared/i18n/i18n-context";
import type {
  AutomationPermissionDecision,
  AutomationPermissionRequest,
} from "@/types/capability/scheduled-task/permission";
import type { AutomationPermissionDecisionResult } from "@/types/capability/scheduled-task/permission-decision";
import type { ScheduledTaskItem } from "@/types/capability/scheduled-task/task";
import type { ScheduledTaskRunItem, ScheduledTaskRunNowResponse } from "@/types/capability/scheduled-task/run";

import { notifyCapabilitySummaryMutated } from "../../capability-summary-events";
import {
  SCHEDULED_TASK_COMMAND_KINDS,
  allowScheduledTaskRepeat,
  hasScheduledTaskCommandForJob,
  isScheduledTaskMutationBlocked,
  reconcileScheduledTaskUnconfirmed,
  scheduledTaskCommandKey,
  scheduledTaskConfigurationCommandTarget,
  scheduledTaskDeliveryCommandTarget,
  scheduledTaskCommandTarget,
  scheduledTaskCommandTargetsJob,
  scheduledTaskPermissionCommandTarget,
  scheduledTaskRunCommandTarget,
  type ScheduledTaskCommandKind,
  type ScheduledTaskFeedback,
  type ScheduledTaskReconcileExpectation,
  type ScheduledTaskUnconfirmedCommands,
} from "./scheduled-task-directory-model";
import { createPendingCommandState, setPendingCommand } from "./pending-command-model";
import { projectScheduledTaskMutationFailure } from "./scheduled-task-mutation-outcome";
import type { ScheduledTasksPrimarySnapshot } from "./use-scheduled-tasks-resource";
import {
  type CommandFailureFeedback,
  type ManualMutationReviewTarget,
  type ManualReviewTarget,
  type MutationFeedback,
  ORIGINAL_DELETE_REVIEW_LOCK,
  ScheduledTaskCommandScopeSupersededError,
  buildMutationFailureFeedback,
  findDeletingTaskForUnconfirmedDelete,
  findManualMutationReviewTarget,
  findManualReviewTarget,
  hasUnconfirmedCommands,
  permissionDecisionMessage,
  taskFromPermissionResult,
} from "./scheduled-task-command-feedback";

interface ScheduledTaskCommandResource {
  invalidateAccess: (failure: ResourceFailure) => void;
  isAccessInvalidated: () => boolean;
  refresh: (options?: {
    includePermissions?: boolean;
    silent?: boolean;
  }) => Promise<ScheduledTasksPrimarySnapshot>;
  refreshPermissionRequests: () => Promise<AutomationPermissionRequest[]>;
  removeTask: (jobId: string, expectedScopeKey: string | null) => void;
  upsertTask: (
    task: ScheduledTaskItem,
    expectedScopeKey: string | null,
  ) => void;
}

interface RunPendingOptions {
  ignoreUnconfirmedCommands?: ReadonlySet<ScheduledTaskCommandKind>;
}

/** 回执落地方式：写回服务端返回的任务、按 job 移除，或只依赖静默刷新。 */
type ScheduledTaskWriteBack =
  | { kind: "none" }
  | { kind: "remove"; jobId: string }
  | { kind: "upsert"; task: ScheduledTaskItem };

const NO_WRITE_BACK: ScheduledTaskWriteBack = { kind: "none" };

interface ScheduledTaskCommandReceipt {
  agentId: string;
  success: MutationFeedback;
  writeBack: ScheduledTaskWriteBack;
}

interface ScheduledTaskCommandSpec<Result> {
  command: ScheduledTaskCommandKind;
  failure: CommandFailureFeedback;
  jobId: string;
  pendingOptions?: RunPendingOptions;
  request: () => Promise<Result>;
  /** 在 scope 栅栏内把成功回执投影为本地写回和成功反馈；可同步解除关联锁。 */
  settle: (result: Result) => ScheduledTaskCommandReceipt;
  targetId: string;
}

export function useScheduledTaskCommands(
  resource: ScheduledTaskCommandResource,
  scopeKey: string | null,
) {
  const { t } = useI18n();
  const {
    refresh,
    refreshPermissionRequests,
    invalidateAccess,
    isAccessInvalidated,
    removeTask,
    upsertTask,
  } = resource;
  const [feedback, setFeedback] = useState<ScheduledTaskFeedback | null>(null);
  const [pending, setPending] = useState(() => (
    createPendingCommandState(SCHEDULED_TASK_COMMAND_KINDS)
  ));
  const [unconfirmed, setUnconfirmed] = useState<ScheduledTaskUnconfirmedCommands>(() => (
    createPendingCommandState(SCHEDULED_TASK_COMMAND_KINDS)
  ));
  const pendingPromisesRef = useRef(new Map<string, Promise<unknown>>());
  const pendingRef = useRef(pending);
  const accessBlockedRef = useRef(false);
  const activeScopeKeyRef = useRef(scopeKey);
  const reconcileExpectationsRef = useRef(
    new Map<string, ScheduledTaskReconcileExpectation>(),
  );
  const unconfirmedRef = useRef(unconfirmed);

  useLayoutEffect(() => {
    activeScopeKeyRef.current = scopeKey;
    const nextPending = createPendingCommandState(SCHEDULED_TASK_COMMAND_KINDS);
    const nextUnconfirmed = createPendingCommandState(SCHEDULED_TASK_COMMAND_KINDS);
    pendingRef.current = nextPending;
    unconfirmedRef.current = nextUnconfirmed;
    reconcileExpectationsRef.current = new Map();
    setPending(nextPending);
    setUnconfirmed(nextUnconfirmed);
    setFeedback(null);
  }, [scopeKey]);

  const updateUnconfirmed = useCallback((
    command: ScheduledTaskCommandKind,
    targetId: string,
    blocked: boolean,
  ): void => {
    if (
      accessBlockedRef.current
      || activeScopeKeyRef.current !== scopeKey
    ) {
      return;
    }
    const next = setPendingCommand(
      unconfirmedRef.current,
      command,
      targetId,
      blocked,
    );
    unconfirmedRef.current = next;
    setUnconfirmed(next);
  }, [scopeKey]);

  const applyReconcileEvidence = useCallback((snapshot: {
    commands?: ReadonlySet<
      | "confirmDeletionStopped"
      | "delete"
      | "permission"
      | "recover"
      | "run"
      | "toggle"
      | "update"
    >;
    items: ScheduledTaskItem[] | null;
    permissionRequests: AutomationPermissionRequest[] | null;
    runs: ScheduledTaskRunItem[] | null;
  }): ScheduledTaskUnconfirmedCommands => {
    if (
      accessBlockedRef.current
      || activeScopeKeyRef.current !== scopeKey
    ) {
      return unconfirmedRef.current;
    }
    const reconciled = reconcileScheduledTaskUnconfirmed(
      unconfirmedRef.current,
      {
        expectations: reconcileExpectationsRef.current,
        ...snapshot,
      },
    );
    for (const [key] of reconcileExpectationsRef.current) {
      const stillLocked = SCHEDULED_TASK_COMMAND_KINDS.some((command) => (
        [...(reconciled.get(command) ?? [])].some((targetId) => (
          scheduledTaskCommandKey(command, targetId) === key
        ))
      ));
      if (!stillLocked) {
        reconcileExpectationsRef.current.delete(key);
      }
    }
    unconfirmedRef.current = reconciled;
    setUnconfirmed(reconciled);
    return reconciled;
  }, [scopeKey]);

  const confirmReviewedMutation = useCallback((
    command: ManualMutationReviewTarget["command"],
    targetId: string,
  ): void => {
    if (
      accessBlockedRef.current
      || activeScopeKeyRef.current !== scopeKey
    ) {
      return;
    }
    const reconciled = allowScheduledTaskRepeat(
      unconfirmedRef.current,
      command,
      targetId,
    );
    reconcileExpectationsRef.current.delete(
      scheduledTaskCommandKey(command, targetId),
    );
    unconfirmedRef.current = reconciled;
    setUnconfirmed(reconciled);
    setFeedback({
      impact: t("capability.scheduled_mutation_review_unlocked_impact"),
      message: t("capability.scheduled_mutation_review_unlocked_message"),
      nextStep: t("capability.scheduled_mutation_review_unlocked_next_step"),
      title: t("capability.scheduled_mutation_review_unlocked_title"),
      tone: "warning",
    });
  }, [scopeKey, t]);

  const showManualMutationConfirmation = useCallback((
    target: ManualMutationReviewTarget,
  ): void => {
    setFeedback({
      action: {
        label: t("capability.scheduled_mutation_review_unlock_action"),
        onClick: () => confirmReviewedMutation(target.command, target.targetId),
      },
      impact: t("capability.scheduled_mutation_review_impact"),
      message: t("capability.scheduled_mutation_review_message"),
      nextStep: t("capability.scheduled_mutation_review_next_step"),
      title: t("capability.scheduled_mutation_review_title"),
      tone: "warning",
    });
  }, [confirmReviewedMutation, t]);

  const reconcile = useCallback(async (): Promise<void> => {
    // 权限读与主任务读分别落状态；辅助请求不会延迟或否定主列表对账。
    void refreshPermissionRequests().then((permissionRequests) => {
      const reconciled = applyReconcileEvidence({
        commands: new Set(["permission"]),
        items: null,
        permissionRequests,
        runs: null,
      });
      const manualMutationReview = findManualMutationReviewTarget(
        reconciled,
        reconcileExpectationsRef.current,
        new Set(["permission"]),
      );
      if (manualMutationReview) {
        showManualMutationConfirmation(manualMutationReview);
      } else if (!hasUnconfirmedCommands(reconciled)) {
        setFeedback(null);
      }
    }).catch(() => undefined);
    const snapshot = await refresh({ includePermissions: false });
    const itemsById = new Map(snapshot.items.map((item) => [item.job_id, item]));
    const reconciled = applyReconcileEvidence({
      commands: new Set([
        "confirmDeletionStopped",
        "delete",
        "recover",
        "toggle",
        "update",
      ]),
      items: snapshot.items,
      permissionRequests: null,
      runs: null,
    });
    const manualReview = findManualReviewTarget(
      reconciled,
      reconcileExpectationsRef.current,
    );
    const manualMutationReview = findManualMutationReviewTarget(
      reconciled,
      reconcileExpectationsRef.current,
      new Set(["confirmDeletionStopped", "delete", "toggle", "update"]),
      itemsById,
    );
    const deletingTask = findDeletingTaskForUnconfirmedDelete(
      reconciled,
      reconcileExpectationsRef.current,
      itemsById,
    );
    if (manualMutationReview?.command === "confirmDeletionStopped") {
      showManualMutationConfirmation(manualMutationReview);
    } else if (deletingTask) {
      const deletionNeedsReview = deletingTask.deletion_state?.trim() === "review_required";
      setFeedback({
        impact: t(deletionNeedsReview
          ? "capability.scheduled_delete_review_required_impact"
          : "capability.scheduled_delete_finishing_impact"),
        message: t(deletionNeedsReview
          ? "capability.scheduled_delete_review_required_message"
          : "capability.scheduled_delete_finishing_message", {
          name: deletingTask.name,
        }),
        nextStep: t(deletionNeedsReview
          ? "capability.scheduled_delete_review_required_next_step"
          : "capability.scheduled_delete_finishing_next_step"),
        title: t(deletionNeedsReview
          ? "capability.scheduled_delete_review_required_title"
          : "capability.scheduled_delete_finishing_title"),
        tone: "warning",
      });
    } else if (manualReview) {
      setFeedback({
        impact: t("capability.scheduled_reconcile_run_unproven_impact"),
        message: t("capability.scheduled_reconcile_run_unproven_message"),
        nextStep: t("capability.scheduled_reconcile_run_unproven_next_step"),
        title: t("capability.scheduled_reconcile_incomplete_title"),
        tone: "warning",
      });
    } else if (manualMutationReview) {
      showManualMutationConfirmation(manualMutationReview);
    } else if (hasUnconfirmedCommands(reconciled)) {
      setFeedback({
        impact: t("capability.scheduled_reconcile_incomplete_impact"),
        message: t("capability.scheduled_reconcile_incomplete_message"),
        nextStep: t("capability.scheduled_reconcile_incomplete_next_step"),
        title: t("capability.scheduled_reconcile_incomplete_title"),
        tone: "warning",
      });
    } else {
      setFeedback(null);
    }
  }, [
    applyReconcileEvidence,
    refresh,
    refreshPermissionRequests,
    showManualMutationConfirmation,
    t,
  ]);

  const confirmRunHistoryReconciled = useCallback((
    task: ScheduledTaskItem,
    runs: ScheduledTaskRunItem[],
  ): void => {
    if (
      accessBlockedRef.current
      || activeScopeKeyRef.current !== scopeKey
    ) {
      return;
    }
    const jobId = task.job_id;
    const reconciledFromHistory = applyReconcileEvidence({
      commands: new Set(["recover", "run"]),
      items: [task],
      permissionRequests: null,
      runs,
    });
    const showConfirmation = (target: ManualReviewTarget): void => {
      const isDelivery = target.command === "retryDelivery";
      const isPermissionResume = target.command === "permission";
      const runExpectation = target.command === "run"
        ? reconcileExpectationsRef.current.get(
            scheduledTaskCommandKey(target.command, target.targetId),
          )
        : null;
      setFeedback({
        action: {
          label: t(isDelivery
            ? "capability.scheduled_delivery_allow_repeat_action"
            : isPermissionResume
              ? "capability.scheduled_permission_resume_allow_repeat_action"
              : "capability.scheduled_run_allow_repeat_action"),
          onClick: () => {
            if (runExpectation?.kind === "run") {
              setFeedback({
                impact: "这次核对会沿用原来的启动请求，不会创建第二个运行意图。",
                message: "正在确认这次启动是否已经进入运行记录…",
                nextStep: "请稍候，Nexus 会返回同一次启动的权威结果。",
                title: "正在核对启动结果",
                tone: "warning",
              });
              void runScheduledTaskApi(
                runExpectation.jobId,
                runExpectation.baseConfigurationVersion,
                runExpectation.requestId,
              ).then(async () => {
                if (
                  accessBlockedRef.current
                  || isAccessInvalidated()
                  || activeScopeKeyRef.current !== scopeKey
                ) {
                  return;
                }
                const reconciled = allowScheduledTaskRepeat(
                  unconfirmedRef.current,
                  target.command,
                  target.targetId,
                );
                reconcileExpectationsRef.current.delete(
                  scheduledTaskCommandKey(target.command, target.targetId),
                );
                unconfirmedRef.current = reconciled;
                setUnconfirmed(reconciled);
                notifyCapabilitySummaryMutated({
                  agent_id: task.agent_id,
                  source: "scheduled_tasks",
                });
                try {
                  await refresh({ silent: true });
                } catch {
                  // exact run receipt 已足以解除重复保护；列表刷新失败只影响
                  // 当前画面的新鲜度，后续 realtime/手动刷新仍会补齐。
                }
                if (
                  accessBlockedRef.current
                  || isAccessInvalidated()
                  || activeScopeKeyRef.current !== scopeKey
                ) {
                  return;
                }
                setFeedback({
                  impact: t("capability.scheduled_mutation_confirmed_impact"),
                  message: task.session_target.kind === "main"
                    ? `${task.name} 已交给主窗口执行`
                    : `${task.name} 的这次启动已确认`,
                  nextStep: t("capability.scheduled_run_next_step"),
                  title: "启动结果已确认",
                  tone: "success",
                });
              }).catch((error: unknown) => {
                if (activeScopeKeyRef.current !== scopeKey) {
                  return;
                }
                const projection = projectScheduledTaskMutationFailure(
                  error,
                  "核对启动结果失败",
                );
                // 这里处理的是“原请求结果未知”之后的再次核对。重新鉴权前
                // 被 401/403 拒绝，只能证明本次核对没有进入业务层，不能证明
                // 原启动未受理，因此必须保留原 request identity 和动作锁。
                if (projection.access) {
                  accessBlockedRef.current = true;
                  invalidateAccess({
                    access: projection.access,
                    message: projection.message,
                  });
                  return;
                }
                if (!projection.blocksRepeat) {
                  const reconciled = allowScheduledTaskRepeat(
                    unconfirmedRef.current,
                    target.command,
                    target.targetId,
                  );
                  reconcileExpectationsRef.current.delete(
                    scheduledTaskCommandKey(target.command, target.targetId),
                  );
                  unconfirmedRef.current = reconciled;
                  setUnconfirmed(reconciled);
                }
                setFeedback(buildMutationFailureFeedback(
                  projection,
                  {
                    actionLabel: t("capability.scheduled_review_history_action"),
                    fallbackMessage: "核对启动结果失败",
                    onReconcile: () => showConfirmation(target),
                    title: "启动结果仍未确认",
                  },
                  () => showConfirmation(target),
                  t,
                ));
              });
              return;
            }
            const reconciled = allowScheduledTaskRepeat(
              unconfirmedRef.current,
              target.command,
              target.targetId,
            );
            reconcileExpectationsRef.current.delete(
              scheduledTaskCommandKey(target.command, target.targetId),
            );
            unconfirmedRef.current = reconciled;
            setUnconfirmed(reconciled);
            const remaining = findManualReviewTarget(
              reconciled,
              reconcileExpectationsRef.current,
              jobId,
            );
            if (remaining) {
              showConfirmation(remaining);
              return;
            }
            setFeedback({
              impact: t("capability.scheduled_repeat_unlocked_impact"),
              message: t("capability.scheduled_repeat_unlocked_message"),
              nextStep: t("capability.scheduled_repeat_unlocked_next_step"),
              title: t("capability.scheduled_repeat_unlocked_title"),
              tone: "warning",
            });
          },
        },
        impact: t(isDelivery
          ? "capability.scheduled_delivery_manual_review_impact"
          : isPermissionResume
            ? "capability.scheduled_permission_resume_manual_review_impact"
            : "capability.scheduled_run_manual_review_impact"),
        message: t(isDelivery
          ? "capability.scheduled_delivery_manual_review_message"
          : isPermissionResume
            ? "capability.scheduled_permission_resume_manual_review_message"
            : "capability.scheduled_run_manual_review_message"),
        nextStep: t(isDelivery
          ? "capability.scheduled_delivery_manual_review_next_step"
          : isPermissionResume
            ? "capability.scheduled_permission_resume_manual_review_next_step"
            : "capability.scheduled_run_manual_review_next_step"),
        title: t(isDelivery
          ? "capability.scheduled_delivery_manual_review_title"
          : isPermissionResume
            ? "capability.scheduled_permission_resume_manual_review_title"
            : "capability.scheduled_run_manual_review_title"),
        tone: "warning",
      });
    };

    const target = findManualReviewTarget(
      reconciledFromHistory,
      reconcileExpectationsRef.current,
      jobId,
    );
    if (target) {
      showConfirmation(target);
    } else if (!SCHEDULED_TASK_COMMAND_KINDS.some((command) => (
      hasScheduledTaskCommandForJob(reconciledFromHistory, command, jobId)
    ))) {
      setFeedback(null);
    }
  }, [
    applyReconcileEvidence,
    invalidateAccess,
    isAccessInvalidated,
    refresh,
    scopeKey,
    t,
  ]);

  const requestReconcile = useCallback((): void => {
    void reconcile().catch(() => undefined);
  }, [reconcile]);

  const setAccessBlocked = useCallback((blocked: boolean): void => {
    accessBlockedRef.current = blocked;
    if (!blocked) {
      return;
    }
    // 访问权失效后只清在途按钮状态；结果未知仍由当前页面对账，重新进入
    // 页面则直接读取服务端事实，不恢复浏览器侧影子日志。
    const clearedPending = createPendingCommandState(SCHEDULED_TASK_COMMAND_KINDS);
    pendingRef.current = clearedPending;
    setPending(clearedPending);
    setFeedback(null);
  }, []);

  const runPending = useCallback(<Result,>(
    command: ScheduledTaskCommandKind,
    jobId: string,
    targetId: string,
    execute: () => Promise<Result>,
    options: RunPendingOptions = {},
  ): Promise<Result> => {
    const commandScopeKey = scopeKey;
    if (accessBlockedRef.current) {
      return Promise.reject(new Error(t("state.permission_title")));
    }
    if (unconfirmedRef.current.get(command)?.has(targetId)) {
      return Promise.reject(new Error(t("capability.scheduled_mutation_locked")));
    }
    // 同一个 job_id 可以出现在不同 owner 下；in-flight Promise 也必须按
    // scope 隔离，不能让旧账号的请求占用新账号的动作槽。
    const commandKey = `${commandScopeKey ?? "no-scope"}:${command}:${targetId}`;
    const pendingPromise = pendingPromisesRef.current.get(commandKey);
    if (pendingPromise) {
      return pendingPromise as Promise<Result>;
    }
    const mutationBlocked = options.ignoreUnconfirmedCommands
      ? SCHEDULED_TASK_COMMAND_KINDS.some((candidate) => (
          hasScheduledTaskCommandForJob(pendingRef.current, candidate, jobId)
          || (
            !options.ignoreUnconfirmedCommands?.has(candidate)
            && hasScheduledTaskCommandForJob(
              unconfirmedRef.current,
              candidate,
              jobId,
            )
          )
        ))
      : isScheduledTaskMutationBlocked(
          pendingRef.current,
          unconfirmedRef.current,
          jobId,
        );
    if (mutationBlocked) {
      return Promise.reject(new Error(t("capability.scheduled_mutation_conflict_locked")));
    }
    const nextPending = setPendingCommand(
      pendingRef.current,
      command,
      targetId,
      true,
    );
    pendingRef.current = nextPending;
    setPending(nextPending);
    const nextPromise = execute().finally(() => {
      pendingPromisesRef.current.delete(commandKey);
      if (activeScopeKeyRef.current !== commandScopeKey) {
        return;
      }
      const settledPending = setPendingCommand(
        pendingRef.current,
        command,
        targetId,
        false,
      );
      pendingRef.current = settledPending;
      setPending(settledPending);
    });
    pendingPromisesRef.current.set(commandKey, nextPromise);
    return nextPromise;
  }, [scopeKey, t]);

  const executeCommand = useCallback(async <Result,>(
    command: ScheduledTaskCommandKind,
    targetId: string,
    execute: () => Promise<Result>,
    failure: CommandFailureFeedback,
  ): Promise<Result> => {
    const commandScopeKey = scopeKey;
    try {
      const result = await execute();
      if (
        isAccessInvalidated()
        || activeScopeKeyRef.current !== commandScopeKey
      ) {
        throw new ScheduledTaskCommandScopeSupersededError();
      }
      return result;
    } catch (error) {
      if (error instanceof ScheduledTaskCommandScopeSupersededError) {
        throw error;
      }
      const projection = projectScheduledTaskMutationFailure(
        error,
        failure.fallbackMessage,
      );
      if (projection.access) {
        if (projection.blocksRepeat) {
          if (failure.expectation) {
            reconcileExpectationsRef.current.set(
              scheduledTaskCommandKey(command, targetId),
              failure.expectation,
            );
          }
          updateUnconfirmed(command, targetId, true);
        } else {
          reconcileExpectationsRef.current.delete(
            scheduledTaskCommandKey(command, targetId),
          );
          updateUnconfirmed(command, targetId, false);
        }
        if (activeScopeKeyRef.current === commandScopeKey) {
          // React state 关闭页面前先同步 fence 当前 scope；其他已在途命令即使
          // 随后成功，也只能结束其服务端事实，不能再投影到已失效页面。
          accessBlockedRef.current = true;
          invalidateAccess({
            access: projection.access,
            message: projection.message,
          });
        }
        throw error;
      }
      if (
        accessBlockedRef.current
        || isAccessInvalidated()
        || activeScopeKeyRef.current !== commandScopeKey
      ) {
        throw error;
      }
      if (projection.blocksRepeat) {
        if (failure.expectation) {
          reconcileExpectationsRef.current.set(
            scheduledTaskCommandKey(command, targetId),
            failure.expectation,
          );
        }
        updateUnconfirmed(command, targetId, true);
      }
      setFeedback(buildMutationFailureFeedback(
        projection,
        failure,
        failure.onReconcile ?? requestReconcile,
        t,
      ));
      throw error;
    }
  }, [
    invalidateAccess,
    isAccessInvalidated,
    requestReconcile,
    scopeKey,
    t,
    updateUnconfirmed,
  ]);

  const synchronizeMutation = useCallback(async (
    agentId: string,
    success: MutationFeedback,
    expectedScopeKey: string | null,
  ): Promise<void> => {
    if (
      accessBlockedRef.current
      || isAccessInvalidated()
      || activeScopeKeyRef.current !== expectedScopeKey
    ) {
      return;
    }
    notifyCapabilitySummaryMutated({
      agent_id: agentId,
      source: "scheduled_tasks",
    });
    try {
      await refresh({ silent: true });
      if (
        accessBlockedRef.current
        || isAccessInvalidated()
        || activeScopeKeyRef.current !== expectedScopeKey
      ) {
        return;
      }
      setFeedback({
        impact: t("capability.scheduled_mutation_confirmed_impact"),
        message: success.message,
        nextStep: success.nextStep,
        title: success.title,
        tone: "success",
      });
    } catch (error) {
      if (
        accessBlockedRef.current
        || isAccessInvalidated()
        || activeScopeKeyRef.current !== expectedScopeKey
      ) {
        return;
      }
      setFeedback({
        action: {
          label: t("capability.scheduled_reconcile_action"),
          onClick: requestReconcile,
        },
        impact: t("capability.scheduled_mutation_confirmed_stale_impact"),
        message: `${success.message}；${getErrorMessage(error, t("capability.scheduled_refresh_failed"))}`,
        nextStep: t("capability.scheduled_mutation_confirmed_stale_next_step"),
        title: success.title,
        tone: "warning",
      });
    }
  }, [isAccessInvalidated, refresh, requestReconcile, t]);

  const acceptCreatedTask = useCallback(async (task: ScheduledTaskItem): Promise<void> => {
    upsertTask(task, scopeKey);
    await synchronizeMutation(task.agent_id, {
      message: `${task.name} 已加入自动化任务列表`,
      nextStep: t("capability.scheduled_created_next_step"),
      title: "任务已创建",
    }, scopeKey);
  }, [scopeKey, synchronizeMutation, t, upsertTask]);

  const acceptSavedTask = useCallback(async (task: ScheduledTaskItem): Promise<void> => {
    upsertTask(task, scopeKey);
    await synchronizeMutation(task.agent_id, {
      message: `${task.name} 的配置已保存`,
      nextStep: t("capability.scheduled_saved_next_step"),
      title: "任务已更新",
    }, scopeKey);
  }, [scopeKey, synchronizeMutation, t, upsertTask]);

  /**
   * 8 个写命令共用的单一事务模板：同任务互斥 → 请求 → 本地写回 → 静默对账。
   * 命令只声明请求、回执如何落地和失败文案；锁、scope 栅栏与结果未知保护
   * 全部由 runPending/executeCommand 持有，不得在单个命令里复制。
   */
  const runTaskCommand = useCallback(<Result,>({
    command,
    failure,
    jobId,
    pendingOptions,
    request,
    settle,
    targetId,
  }: ScheduledTaskCommandSpec<Result>): Promise<Result> => runPending(
    command,
    jobId,
    targetId,
    () => executeCommand(command, targetId, async () => {
      const result = await request();
      const receipt = settle(result);
      if (receipt.writeBack.kind === "upsert") {
        upsertTask(receipt.writeBack.task, scopeKey);
      } else if (receipt.writeBack.kind === "remove") {
        removeTask(receipt.writeBack.jobId, scopeKey);
      }
      await synchronizeMutation(receipt.agentId, receipt.success, scopeKey);
      return result;
    }, failure),
    pendingOptions,
  ), [executeCommand, removeTask, runPending, scopeKey, synchronizeMutation, upsertTask]);

  const runTask = useCallback(async (
    task: ScheduledTaskItem,
    reviewHistory?: () => void,
  ): Promise<ScheduledTaskRunNowResponse> => {
    const requestId = `web-run:${generateUuid()}`;
    return runTaskCommand({
      command: "run",
      failure: {
        actionLabel: reviewHistory
          ? t("capability.scheduled_review_history_action")
          : undefined,
        expectation: {
          baseConfigurationVersion: task.configuration_version,
          jobId: task.job_id,
          kind: "run",
          requestId,
        },
        fallbackMessage: "立即运行失败",
        nextStep: reviewHistory
          ? t("capability.scheduled_run_unknown_next_step")
          : undefined,
        onReconcile: reviewHistory,
        title: "任务执行失败",
      },
      jobId: task.job_id,
      request: () => runScheduledTaskApi(
        task.job_id,
        task.configuration_version,
        requestId,
      ),
      settle: () => ({
        agentId: task.agent_id,
        success: {
          message: task.session_target.kind === "main"
            ? `${task.name} 已交给主窗口执行`
            : `${task.name} 已开始执行`,
          nextStep: t("capability.scheduled_run_next_step"),
          title: "任务已触发",
        },
        writeBack: NO_WRITE_BACK,
      }),
      targetId: scheduledTaskRunCommandTarget(task.job_id, requestId),
    });
  }, [runTaskCommand, t]);

  const toggleTask = useCallback(async (
    task: ScheduledTaskItem,
  ): Promise<ScheduledTaskItem> => runTaskCommand({
    command: "toggle",
    failure: {
      expectation: {
        baseConfigurationVersion: task.configuration_version,
        expectedEnabled: !task.enabled,
        jobId: task.job_id,
        kind: "toggle",
      },
      fallbackMessage: "切换任务状态失败",
      title: "状态更新失败",
    },
    jobId: task.job_id,
    request: () => updateScheduledTaskStatusApi(task.job_id, {
      enabled: !task.enabled,
      expected_configuration_version: task.configuration_version,
    }),
    settle: (updatedTask) => ({
      agentId: updatedTask.agent_id,
      success: {
        message: updatedTask.enabled
          ? `${updatedTask.name} 已恢复自动调度`
          : `${updatedTask.name} 不再参与后续调度`,
        nextStep: t("capability.scheduled_toggle_next_step"),
        title: updatedTask.enabled ? "任务已启用" : "任务已暂停",
      },
      writeBack: { kind: "upsert", task: updatedTask },
    }),
    targetId: scheduledTaskConfigurationCommandTarget(
      task.job_id,
      task.configuration_version,
    ),
  }), [runTaskCommand, t]);

  const decidePermission = useCallback(async (
    task: ScheduledTaskItem,
    decision: AutomationPermissionDecision,
  ): Promise<AutomationPermissionDecisionResult> => {
    const request = task.pending_permission_request;
    if (!request) {
      throw new Error("权限请求已变化，请刷新任务后重试");
    }
    return runTaskCommand({
      command: "permission",
      failure: {
        expectation: {
          decision,
          jobId: task.job_id,
          kind: "permission_decision",
          originalStatus: request.status,
          policyRevision: request.policy_revision,
          requestId: request.request_id,
          runId: request.run_id ?? null,
        },
        fallbackMessage: "处理任务权限失败",
        title: "权限操作失败",
      },
      jobId: task.job_id,
      request: () => decideAutomationPermissionRequestApi(
        request.request_id,
        {
          decision,
          job_id: request.job_id,
          policy_revision: request.policy_revision,
          run_id: request.run_id ?? "",
        },
      ),
      settle: (result) => {
        const updatedTask = taskFromPermissionResult(result);
        return {
          agentId: updatedTask.agent_id,
          success: {
            message: `${task.name}：${permissionDecisionMessage(decision)}`,
            nextStep: t("capability.scheduled_permission_next_step"),
            title: decision === "deny" ? "权限已拒绝" : "权限已更新",
          },
          writeBack: { kind: "upsert", task: updatedTask },
        };
      },
      targetId: scheduledTaskPermissionCommandTarget(task.job_id, request),
    });
  }, [runTaskCommand, t]);

  const resumePermissionRun = useCallback(async (
    task: ScheduledTaskItem,
  ): Promise<AutomationPermissionDecisionResult> => {
    const request = task.pending_permission_request;
    const runId = request?.run_id;
    if (!request || request.status !== "approved" || !runId) {
      throw new Error("待重试的运行记录已变化，请刷新后重试");
    }
    return runTaskCommand({
      command: "permission",
      failure: {
        expectation: {
          jobId: task.job_id,
          kind: "permission_resume",
          policyRevision: request.policy_revision,
          requestId: request.request_id,
          runId,
        },
        fallbackMessage: "继续任务运行失败",
        title: "任务重试失败",
      },
      jobId: task.job_id,
      request: () => resumeAutomationPermissionRunApi(task.job_id, runId, {
        policy_revision: request.policy_revision,
        request_id: request.request_id,
      }),
      settle: (result) => {
        const updatedTask = taskFromPermissionResult(result);
        return {
          agentId: updatedTask.agent_id,
          success: {
            message: `${task.name} 已确认重试同一次运行`,
            nextStep: t("capability.scheduled_run_next_step"),
            title: "任务已继续",
          },
          writeBack: { kind: "upsert", task: updatedTask },
        };
      },
      targetId: scheduledTaskPermissionCommandTarget(task.job_id, request),
    });
  }, [runTaskCommand, t]);

  const confirmDeletionStopped = useCallback(async (
    task: ScheduledTaskItem,
  ): Promise<void> => {
    if (task.deletion_state?.trim() !== "review_required") {
      throw new Error("任务当前不需要人工确认，请刷新任务状态");
    }
    await runTaskCommand({
      command: "confirmDeletionStopped",
      failure: {
        actionLabel: t("capability.scheduled_reconcile_action"),
        expectation: {
          baseConfigurationVersion: task.configuration_version,
          jobId: task.job_id,
          kind: "confirm_deletion_stopped",
        },
        fallbackMessage: "继续删除失败",
        nextStep: t("capability.scheduled_delete_confirmation_failed_next_step"),
        reconcileWhenNotApplied: true,
        title: "继续删除失败",
      },
      jobId: task.job_id,
      pendingOptions: { ignoreUnconfirmedCommands: ORIGINAL_DELETE_REVIEW_LOCK },
      request: () => confirmScheduledTaskDeletionStoppedApi(
        task.job_id,
        task.configuration_version,
      ),
      settle: () => {
        // confirm-stopped 的成功回执同时证明原删除 intent 已完成；清掉
        // 当前页面 review_required 期间保留的旧 delete 保护。
        for (const deleteTargetId of unconfirmedRef.current.get("delete") ?? []) {
          if (!scheduledTaskCommandTargetsJob(deleteTargetId, task.job_id)) {
            continue;
          }
          reconcileExpectationsRef.current.delete(
            scheduledTaskCommandKey("delete", deleteTargetId),
          );
          updateUnconfirmed("delete", deleteTargetId, false);
        }
        return {
          agentId: task.agent_id,
          success: {
            message: `${task.name} 已删除；未完成的运行已停止，运行和投递记录会保留用于核对`,
            nextStep: t("capability.scheduled_delete_confirmed_next_step"),
            title: "任务已删除",
          },
          writeBack: { jobId: task.job_id, kind: "remove" },
        };
      },
      targetId: scheduledTaskConfigurationCommandTarget(
        task.job_id,
        task.configuration_version,
      ),
    });
  }, [runTaskCommand, t, updateUnconfirmed]);

  const deleteTask = useCallback(async (task: ScheduledTaskItem): Promise<void> => {
    await runTaskCommand({
      command: "delete",
      failure: {
        expectation: {
          baseConfigurationVersion: task.configuration_version,
          jobId: task.job_id,
          kind: "delete",
        },
        fallbackMessage: "删除任务失败",
        reconcileWhenNotApplied: true,
        title: "删除失败",
      },
      jobId: task.job_id,
      request: () => deleteScheduledTaskApi(
        task.job_id,
        task.configuration_version,
      ),
      settle: () => ({
        agentId: task.agent_id,
        success: {
          message: `${task.name} 已从自动化任务列表移除`,
          nextStep: t("capability.scheduled_delete_next_step"),
          title: "任务已删除",
        },
        writeBack: { jobId: task.job_id, kind: "remove" },
      }),
      targetId: scheduledTaskConfigurationCommandTarget(
        task.job_id,
        task.configuration_version,
      ),
    });
  }, [runTaskCommand, t]);

  const recoverRun = useCallback(async (
    task: ScheduledTaskItem,
    run: ScheduledTaskRunItem,
  ): Promise<ScheduledTaskItem> => runTaskCommand({
    command: "recover",
    failure: {
      expectation: {
        jobId: task.job_id,
        kind: "recover",
        runId: run.run_id,
      },
      fallbackMessage: "释放运行占用失败",
      title: "释放运行占用失败",
    },
    jobId: task.job_id,
    request: () => recoverScheduledTaskRunApi(task.job_id, {
      run_id: run.run_id,
    }),
    settle: (updatedTask) => ({
      agentId: updatedTask.agent_id,
      success: {
        message: `${task.name} 的当前 run 已标记为 cancelled`,
        nextStep: t("capability.scheduled_recover_next_step"),
        title: "运行占用已释放",
      },
      writeBack: { kind: "upsert", task: updatedTask },
    }),
    targetId: scheduledTaskCommandTarget(task.job_id, run.run_id),
  }), [runTaskCommand, t]);

  const retryDelivery = useCallback(async (
    task: ScheduledTaskItem,
    run: ScheduledTaskRunItem,
    reconcileHistory?: () => Promise<void>,
    options?: { confirmUnverifiedAttempt?: boolean },
  ): Promise<void> => {
    await runTaskCommand({
      command: "retryDelivery",
      failure: {
        actionLabel: t("capability.scheduled_review_history_action"),
        fallbackMessage: "重试投递失败",
        nextStep: t("capability.scheduled_delivery_unknown_next_step"),
        onReconcile: reconcileHistory
          ? () => void reconcileHistory().catch(() => undefined)
          : undefined,
        title: "重试投递失败",
      },
      jobId: task.job_id,
      request: () => retryScheduledTaskRunDeliveryApi(
        task.job_id,
        run.run_id,
        task.configuration_version,
        run.delivery_attempts ?? undefined,
        options?.confirmUnverifiedAttempt === true,
      ),
      settle: (updatedRun) => {
        const deliverySucceeded = updatedRun.delivery_status === "succeeded";
        return {
          agentId: task.agent_id,
          success: {
            message: deliverySucceeded
              ? `${task.name} 的运行结果已重新投递`
              : `${task.name} 的投递状态已更新为 ${updatedRun.delivery_status ?? "unknown"}`,
            nextStep: t("capability.scheduled_delivery_next_step"),
            title: deliverySucceeded ? "投递已恢复" : "投递已重试",
          },
          writeBack: NO_WRITE_BACK,
        };
      },
      targetId: scheduledTaskDeliveryCommandTarget(
        task.job_id,
        run.run_id,
        run.delivery_attempts,
      ),
    });
  }, [runTaskCommand, t]);
  const dismissFeedback = useCallback(() => setFeedback(null), []);
  const isTaskMutationBlocked = useCallback((jobId: string): boolean => (
    isScheduledTaskMutationBlocked(
      pendingRef.current,
      unconfirmedRef.current,
      jobId,
    )
  ), []);

  return {
    acceptCreatedTask,
    acceptSavedTask,
    confirmDeletionStopped,
    confirmRunHistoryReconciled,
    confirmReviewedMutation,
    decidePermission,
    deleteTask,
    dismissFeedback,
    feedback,
    isTaskMutationBlocked,
    pending,
    reconcile,
    recoverRun,
    resumePermissionRun,
    retryDelivery,
    runTask,
    setAccessBlocked,
    toggleTask,
    unconfirmed,
  };
}
