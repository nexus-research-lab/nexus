/**
 * INPUT: owner-scoped Echo PUT/对账 GET、Preferences 权威快照与领域 failure effect。
 * OUTPUT: CAS 保存、结果未知对账和单一安全恢复动作；关闭只改开关，已安排的 Echo 到点即静默，无需前端收口。
 * POS: 主动跟进设置的唯一前端事务边界；读写请求栅栏复用 useOwnerFencedRequest，未知写入不自动重放且不被其他资源刷新解锁。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  getEchoApi,
  updateEchoApi,
  type EchoSettings,
} from "@/lib/api/settings/echo-api";
import { projectMutationFailure } from "@/lib/error-message";
import { useI18n } from "@/shared/i18n/i18n-context";
import { useOwnerFencedRequest } from "@/shared/lib/react/use-owner-fenced-request";

import type {
  EchoSettingsFeedback,
  EchoSettingsRecoveryControls,
  PendingEchoChange,
} from "./model/echo-settings-reliability-model";
import { validEchoSettings } from "./model/echo-settings-reliability-model";

type RecoveryPurpose = "normal" | "reapply";

export function useEchoSettings({
  aggregate,
  aggregateLoading,
  blocked,
  onAggregateSnapshot,
}: {
  aggregate: EchoSettings | null;
  aggregateLoading: boolean;
  blocked: boolean;
  onAggregateSnapshot: (expectedVersion: number, snapshot: EchoSettings) => void;
}) {
  const { t } = useI18n();
  const [enabled, setEnabled] = useState(false);
  const {
    begin: beginSave,
    finish: finishSave,
    isCurrent: isSaveCurrent,
    isInFlight: isSaveInFlight,
    pending: saving,
    reset: resetSave,
  } = useOwnerFencedRequest();
  const {
    begin: beginCheck,
    finish: finishCheck,
    isCurrent: isCheckCurrent,
    isInFlight: isCheckInFlight,
    pending: checking,
    reset: resetCheck,
  } = useOwnerFencedRequest();
  const [writable, setWritable] = useState(false);
  const [comparisonReady, setComparisonReady] = useState(false);
  const [checkReady, setCheckReady] = useState(false);
  const [feedback, setFeedback] = useState<EchoSettingsFeedback | null>(null);
  const authoritativeRef = useRef<EchoSettings | null>(null);
  const pendingRef = useRef<PendingEchoChange | null>(null);

  const publishAuthoritative = useCallback((settings: EchoSettings) => {
    if (!validEchoSettings(settings)) {
      throw new Error("Echo response is missing a valid version");
    }
    authoritativeRef.current = settings;
    setEnabled(settings.enabled);
    return settings;
  }, []);

  useEffect(() => {
    if (aggregateLoading) {
      resetSave();
      resetCheck();
      authoritativeRef.current = null;
      pendingRef.current = null;
      setEnabled(false);
      setWritable(false);
      setComparisonReady(false);
      setCheckReady(false);
      setFeedback(null);
      return;
    }
    if (
      blocked
      || isSaveInFlight()
      || isCheckInFlight()
      || pendingRef.current
      || !aggregate
      || !validEchoSettings(aggregate)
    ) {
      return;
    }
    publishAuthoritative(aggregate);
    setWritable(true);
  }, [aggregate, aggregateLoading, blocked, isCheckInFlight, isSaveInFlight, publishAuthoritative, resetCheck, resetSave]);

  const submitAtVersion = useCallback(async (
    desired: boolean,
    base: EchoSettings,
    purpose: RecoveryPurpose,
  ) => {
    if (isSaveInFlight() || !validEchoSettings(base)) {
      return null;
    }
    const ticket = beginSave();
    if (!ticket) {
      return null;
    }
    setEnabled(desired);
    setWritable(false);
    setComparisonReady(false);
    setCheckReady(false);
    setFeedback(null);
    try {
      const settings = await updateEchoApi(
        { enabled: desired },
        { expectedVersion: base.version },
      );
      if (!isSaveCurrent(ticket)) {
        return null;
      }
      const saved = publishAuthoritative(settings);
      pendingRef.current = null;
      setWritable(true);
      onAggregateSnapshot(base.version, saved);
      setFeedback(purpose === "reapply" ? echoFeedback("echo_reapplied", t, "success") : null);
      return saved;
    } catch (error) {
      if (!isSaveCurrent(ticket)) {
        return null;
      }
      const failure = projectMutationFailure(
        error,
        t("settings.general.echo_save_failed"),
      );
      const needsReconciliation = failure.effect !== "not_applied"
        || failure.code === "echo.version_conflict"
        || purpose !== "normal";
      if (needsReconciliation) {
        pendingRef.current = { base, desired, latest: null };
        setEnabled(desired);
        setWritable(false);
        setFeedback(failure.code === "echo.version_conflict"
          ? echoFeedback("echo_conflict", t, "warning")
          : failure.effect === "committed"
            ? echoFeedback("echo_committed_needs_check", t, "warning")
            : failure.effect === "not_applied"
              ? echoFeedback("echo_recovery_not_applied", t, "error")
              : echoFeedback("echo_unknown", t, "warning"));
        setCheckReady(true);
      } else {
        pendingRef.current = null;
        setEnabled(base.enabled);
        setWritable(true);
        setFeedback(echoFeedback("echo_not_applied", t, "error"));
        setCheckReady(false);
      }
      return null;
    } finally {
      finishSave(ticket);
    }
  }, [beginSave, finishSave, isSaveCurrent, isSaveInFlight, onAggregateSnapshot, publishAuthoritative, t]);

  const checkLatest = useCallback(() => {
    const ticket = beginCheck();
    if (!ticket) {
      return;
    }
    setWritable(false);
    setComparisonReady(false);
    setCheckReady(false);
    void getEchoApi()
      .then((settings) => {
        if (!isCheckCurrent(ticket)) {
          return;
        }
        if (!validEchoSettings(settings)) {
          throw new Error("Echo response is missing a valid version");
        }
        const pending = pendingRef.current;
        const expectedVersion = pending?.base.version
          ?? authoritativeRef.current?.version
          ?? settings.version;
        onAggregateSnapshot(expectedVersion, settings);
        if (!pending) {
          publishAuthoritative(settings);
          setWritable(true);
          setFeedback(null);
          return;
        }
        pending.latest = settings;
        if (settings.enabled === pending.desired) {
          publishAuthoritative(settings);
          pendingRef.current = null;
          setWritable(true);
          setCheckReady(false);
          setFeedback(echoFeedback("echo_committed", t, "success"));
          return;
        }
        setEnabled(pending.desired);
        setComparisonReady(true);
        setCheckReady(false);
        setFeedback(echoFeedback("echo_difference", t, "warning"));
      })
      .catch(() => {
        if (!isCheckCurrent(ticket)) {
          return;
        }
        setFeedback(echoFeedback(pendingRef.current !== null ? "echo_check_failure_pending" : "echo_load_failure", t, "error"));
        setCheckReady(true);
        setWritable(pendingRef.current === null && authoritativeRef.current !== null);
      })
      .finally(() => finishCheck(ticket));
  }, [beginCheck, finishCheck, isCheckCurrent, onAggregateSnapshot, publishAuthoritative, t]);

  const reapplyChange = useCallback(() => {
    const pending = pendingRef.current;
    if (!pending?.latest) {
      return;
    }
    void submitAtVersion(pending.desired, pending.latest, "reapply");
  }, [submitAtVersion]);

  const handleEnabledChange = useCallback((desired: boolean) => {
    const base = authoritativeRef.current;
    if (blocked || !writable || !base || desired === enabled) {
      return;
    }
    void submitAtVersion(
      desired,
      base,
      "normal",
    );
  }, [blocked, enabled, submitAtVersion, writable]);

  const recovery: EchoSettingsRecoveryControls = {
    canCheckLatest: checkReady,
    canCompare: comparisonReady,
    checking,
    checkLatest,
    reapplyChange,
  };

  return {
    disabled: blocked || aggregateLoading || saving || !writable,
    enabled,
    feedback,
    handleEnabledChange,
    hasUnresolvedMutation: pendingRef.current !== null,
    loading: aggregateLoading,
    recovery,
    saving,
  };
}

type Translate = ReturnType<typeof useI18n>["t"];
type EchoFeedbackPrefix =
  | "echo_check_failure_pending"
  | "echo_committed"
  | "echo_committed_needs_check"
  | "echo_conflict"
  | "echo_difference"
  | "echo_load_failure"
  | "echo_not_applied"
  | "echo_reapplied"
  | "echo_recovery_not_applied"
  | "echo_unknown";

function echoFeedback(
  prefix: EchoFeedbackPrefix,
  t: Translate,
  tone: EchoSettingsFeedback["tone"],
): EchoSettingsFeedback {
  if (tone === "success") {
    return {
      title: t(`settings.general.${prefix}_title`),
      message: t(`settings.general.${prefix}_message`),
      tone,
    };
  }
  return {
    title: t(`settings.general.${prefix}_title`),
    impact: t(`settings.general.${prefix}_impact`),
    tone,
  };
}
