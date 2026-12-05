/**
 * INPUT: owner-scoped Preferences GET/PATCH、服务端 version 与本页偏好草稿。
 * OUTPUT: 完整权威快照、首次读取门禁、If-Match CAS、未知结果对账和可显式重应用的偏好状态。
 * POS: General/Runtime 共用的 Preferences 交互事务边界；读写请求栅栏复用 useOwnerFencedRequest，草稿未确认前不发布为全局 runtime 默认值。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
} from "@/shared/auth/auth-owner-generation";
import { useOwnerFencedRequest } from "@/shared/lib/react/use-owner-fenced-request";
import { setUserPreferences } from "@/config/runtime-options";
import {
  getUserPreferencesApi,
  updateUserPreferencesApi,
} from "@/lib/api/settings/preferences-api";
import { projectMutationFailure } from "@/lib/error-message";
import { useAuth } from "@/shared/auth/auth-context";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { UserPreferences } from "@/types/settings/preferences";

import {
  type PreferenceFeedback,
  type PreferenceRecoveryControls,
  buildPreferencesUpdatePayload,
  equivalentPreferences,
  normalizePreferences,
  rebasePreferenceDraft,
} from "./model/settings-preferences-model";

type PreferenceMutation = (current: UserPreferences) => UserPreferences;

interface PendingPreferenceDraft {
  base: UserPreferences;
  draft: UserPreferences;
  latest: UserPreferences | null;
  projectionRepairRequired: boolean;
}

export function useUserPreferences() {
  const { t } = useI18n();
  const { status: authStatus } = useAuth();
  const authOwnerReloadKey = preferencesAuthOwnerReloadKey(authStatus);
  const [preferences, setPreferences] = useState<UserPreferences>(() =>
    normalizePreferences(null),
  );
  const [loading, setLoading] = useState(true);
  // 保存与投影修复共用同一写入栅栏；读取对账使用独立栅栏。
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
    pending: checking,
    reset: resetCheck,
  } = useOwnerFencedRequest();
  const [repairing, setRepairing] = useState(false);
  const [writable, setWritable] = useState(false);
  const [comparisonReady, setComparisonReady] = useState(false);
  const [projectionRepairReady, setProjectionRepairReady] = useState(false);
  const [feedback, setFeedback] = useState<PreferenceFeedback | null>(null);
  const preferencesRef = useRef(preferences);
  const translateRef = useRef(t);
  const lastSavedRef = useRef<UserPreferences | null>(null);
  const pendingRef = useRef<PendingPreferenceDraft | null>(null);
  translateRef.current = t;

  const showDraft = useCallback((next: UserPreferences) => {
    const normalized = normalizePreferences(next);
    preferencesRef.current = normalized;
    setPreferences(normalized);
    return normalized;
  }, []);

  const publishAuthoritative = useCallback((next: UserPreferences) => {
    const normalized = showDraft(next);
    lastSavedRef.current = normalized;
    setUserPreferences(normalized);
    return normalized;
  }, [showDraft]);

  useEffect(() => {
    let cancelled = false;
    const ownerGeneration = captureAuthOwnerScopeGeneration();
    resetSave();
    resetCheck();
    lastSavedRef.current = null;
    pendingRef.current = null;
    showDraft(normalizePreferences(null));
    setLoading(true);
    setRepairing(false);
    setWritable(false);
    setComparisonReady(false);
    setProjectionRepairReady(false);
    setFeedback(null);
    void getUserPreferencesApi()
      .then((result) => {
        if (
          cancelled
          || !isAuthOwnerScopeGenerationCurrent(ownerGeneration)
        ) {
          return;
        }
        const normalized = requirePreferencesVersion(result);
        publishAuthoritative(normalized);
        pendingRef.current = null;
        setComparisonReady(false);
        setProjectionRepairReady(false);
        setFeedback(null);
        setWritable(true);
      })
      .catch(() => {
        if (
          !cancelled
          && isAuthOwnerScopeGenerationCurrent(ownerGeneration)
        ) {
          const translate = translateRef.current;
          setFeedback(loadFailureFeedback(translate));
        }
      })
      .finally(() => {
        if (
          !cancelled
          && isAuthOwnerScopeGenerationCurrent(ownerGeneration)
        ) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authOwnerReloadKey, publishAuthoritative, resetCheck, resetSave, showDraft]);

  const persistAtVersion = useCallback(async (
    draft: UserPreferences,
    base: UserPreferences,
  ) => {
    if (isSaveInFlight() || !validPreferencesVersion(base.version)) {
      return null;
    }
    const ticket = beginSave();
    if (!ticket) {
      return null;
    }
    const optimistic = showDraft({ ...draft, version: base.version });
    setFeedback(null);

    try {
      const result = await updateUserPreferencesApi(
        buildPreferencesUpdatePayload(optimistic),
        { expectedVersion: base.version },
      );
      if (!isSaveCurrent(ticket)) {
        return null;
      }
      const saved = publishAuthoritative(requirePreferencesVersion(result));
      pendingRef.current = null;
      setComparisonReady(false);
      setProjectionRepairReady(false);
      setWritable(true);
      return saved;
    } catch (error) {
      if (!isSaveCurrent(ticket)) {
        return null;
      }
      const failure = projectMutationFailure(
        error,
        t("settings.providers.save_failed_title"),
      );
      const needsReconciliation = failure.effect !== "not_applied"
        || failure.code === "preferences.version_conflict";
      if (needsReconciliation) {
        pendingRef.current = {
          base,
          draft: optimistic,
          latest: null,
          projectionRepairRequired:
            failure.code === "preferences.projection_result_unknown",
        };
        setComparisonReady(false);
        setProjectionRepairReady(false);
        setWritable(false);
        setFeedback(failure.code === "preferences.version_conflict"
          ? prefFeedback(t, "warning", "preferences_conflict_title", "preferences_conflict_impact")
          : prefFeedback(t, "warning", "preferences_unknown_title", "preferences_unknown_impact"));
      } else {
        // 已确认未写入时仍保留本页草稿；lastSaved/global runtime
        // 继续指向服务端基线，避免未确认值影响其他页面。
        showDraft(optimistic);
        setProjectionRepairReady(false);
        setWritable(true);
        setFeedback(prefFeedback(t, "error", "preferences_not_applied_title", "preferences_not_applied_impact"));
      }
      throw normalizeError(error, t("settings.providers.save_failed_title"));
    } finally {
      finishSave(ticket);
    }
  }, [beginSave, finishSave, isSaveCurrent, isSaveInFlight, publishAuthoritative, showDraft, t]);

  const persistPreferences = useCallback(async (next: UserPreferences) => {
    if (!writable || pendingRef.current) {
      return null;
    }
    const base = lastSavedRef.current;
    if (!base || !validPreferencesVersion(base.version)) {
      setWritable(false);
      setFeedback(loadFailureFeedback(t));
      return null;
    }
    return persistAtVersion(next, base);
  }, [persistAtVersion, t, writable]);

  const checkLatest = useCallback(() => {
    const ticket = beginCheck();
    if (!ticket) {
      return;
    }
    setProjectionRepairReady(false);
    setWritable(false);
    void getUserPreferencesApi()
      .then((result) => {
        if (!isCheckCurrent(ticket)) {
          return;
        }
        const latest = requirePreferencesVersion(result);
        const pending = pendingRef.current;
        if (!pending) {
          publishAuthoritative(latest);
          setComparisonReady(false);
          setProjectionRepairReady(false);
          setFeedback(null);
          setWritable(true);
          return;
        }
        pending.latest = normalizePreferences(latest);
        if (pending.projectionRepairRequired) {
          setComparisonReady(false);
          setProjectionRepairReady(true);
          setWritable(false);
          setFeedback(prefFeedback(t, "warning", "preferences_projection_repair_title", "preferences_projection_repair_impact"));
          return;
        }
        if (equivalentPreferences(pending.latest, pending.draft)) {
          publishAuthoritative(pending.latest);
          pendingRef.current = null;
          setComparisonReady(false);
          setProjectionRepairReady(false);
          setWritable(true);
          setFeedback(prefSuccessFeedback(t, "preferences_committed_title", "preferences_committed_message"));
          return;
        }
        setComparisonReady(true);
        setProjectionRepairReady(false);
        setWritable(false);
        setFeedback(equivalentPreferences(pending.latest, pending.base)
          ? prefFeedback(t, "warning", "preferences_reconciled_not_applied_title", "preferences_reconciled_not_applied_impact")
          : prefFeedback(t, "warning", "preferences_reconciled_difference_title", "preferences_reconciled_difference_impact"));
      })
      .catch(() => {
        if (!isCheckCurrent(ticket)) {
          return;
        }
        const hasDraft = pendingRef.current !== null;
        setFeedback(prefFeedback(
          t,
          "error",
          "preferences_check_failed_title",
          hasDraft ? "preferences_check_failed_draft_impact" : "preferences_load_impact",
        ));
        setWritable(!hasDraft && lastSavedRef.current !== null);
      })
      .finally(() => finishCheck(ticket));
  }, [beginCheck, finishCheck, isCheckCurrent, publishAuthoritative, t]);

  const repairProjectionSnapshot = useCallback(async () => {
    const pending = pendingRef.current;
    if (!pending?.latest) {
      return null;
    }
    const ticket = beginSave();
    if (!ticket) {
      return null;
    }
    setRepairing(true);
    setProjectionRepairReady(false);
    setFeedback(null);
    const latest = pending.latest;
    try {
      const result = await updateUserPreferencesApi(
        buildPreferencesUpdatePayload(latest),
        { expectedVersion: latest.version },
      );
      if (!isSaveCurrent(ticket)) {
        return null;
      }
      const saved = publishAuthoritative(requirePreferencesVersion(result));
      const rebasedDraft = rebasePreferenceDraft(
        pending.base,
        pending.draft,
        saved,
      );
      if (equivalentPreferences(saved, rebasedDraft)) {
        pendingRef.current = null;
        setComparisonReady(false);
        setProjectionRepairReady(false);
        setWritable(true);
        setFeedback(prefSuccessFeedback(t, "preferences_projection_repaired_title", "preferences_projection_repaired_message"));
        return saved;
      }
      pendingRef.current = {
        base: saved,
        draft: rebasedDraft,
        latest: saved,
        projectionRepairRequired: false,
      };
      showDraft(rebasedDraft);
      setComparisonReady(true);
      setWritable(false);
      setFeedback(prefFeedback(t, "warning", "preferences_projection_repaired_title", "preferences_projection_repaired_draft_impact"));
      return saved;
    } catch (error) {
      if (!isSaveCurrent(ticket)) {
        return null;
      }
      const failure = projectMutationFailure(
        error,
        t("settings.providers.save_failed_title"),
      );
      const currentPending = pendingRef.current;
      if (currentPending) {
        currentPending.latest = null;
        currentPending.projectionRepairRequired =
          failure.code === "preferences.projection_result_unknown"
          || currentPending.projectionRepairRequired;
      }
      setComparisonReady(false);
      setProjectionRepairReady(false);
      setWritable(false);
      setFeedback(failure.code === "preferences.version_conflict"
        ? prefFeedback(t, "warning", "preferences_conflict_title", "preferences_conflict_impact")
        : prefFeedback(t, "warning", "preferences_unknown_title", "preferences_unknown_impact"));
      throw normalizeError(error, t("settings.providers.save_failed_title"));
    } finally {
      // 只有仍属于当前 owner 的最新写入才收起修复态，与写入栅栏的释放规则一致。
      if (isSaveCurrent(ticket)) {
        setRepairing(false);
      }
      finishSave(ticket);
    }
  }, [beginSave, finishSave, isSaveCurrent, publishAuthoritative, showDraft, t]);

  const repairProjection = useCallback(() => {
    void repairProjectionSnapshot().catch(() => {});
  }, [repairProjectionSnapshot]);

  const reapplyDraft = useCallback(() => {
    const pending = pendingRef.current;
    if (!pending?.latest || isSaveInFlight()) {
      return;
    }
    const rebased = rebasePreferenceDraft(
      pending.base,
      pending.draft,
      pending.latest,
    );
    pendingRef.current = null;
    setComparisonReady(false);
    setProjectionRepairReady(false);
    void persistAtVersion(rebased, pending.latest).catch(() => {});
  }, [isSaveInFlight, persistAtVersion]);

  const updatePreferences = useCallback((mutate: PreferenceMutation) => {
    void persistPreferences(mutate(preferencesRef.current)).catch(() => {});
  }, [persistPreferences]);

  const getCurrentPreferences = useCallback(
    () => preferencesRef.current,
    [],
  );

  const acceptExternalAggregateSnapshot = useCallback((
    expectedVersion: number,
    snapshot: { enabled: boolean; version: number },
  ): boolean => {
    if (
      isSaveInFlight()
      || pendingRef.current
      || !validPreferencesVersion(expectedVersion)
      || !validPreferencesVersion(snapshot.version)
    ) {
      return false;
    }
    const current = lastSavedRef.current;
    if (!current) {
      return false;
    }
    if (current.version === snapshot.version) {
      publishAuthoritative({ ...current, echo_enabled: snapshot.enabled });
      return true;
    }
    if (current.version !== expectedVersion || snapshot.version <= expectedVersion) {
      return false;
    }
    publishAuthoritative({
      ...current,
      echo_enabled: snapshot.enabled,
      version: snapshot.version,
    });
    return true;
  }, [isSaveInFlight, publishAuthoritative]);

  const recovery: PreferenceRecoveryControls = {
    canCompare: comparisonReady,
    canRepairProjection: projectionRepairReady,
    checking,
    checkLatest,
    reapplyDraft,
    repairProjection,
    repairing,
  };

  return {
    acceptExternalAggregateSnapshot,
    feedback,
    getCurrentPreferences,
    hasUnresolvedMutation: pendingRef.current !== null,
    loading,
    persistPreferences,
    preferences,
    recovery,
    saving,
    setFeedback,
    updatePreferences,
    writable,
  };
}

function validPreferencesVersion(value: number | undefined): value is number {
  return Number.isSafeInteger(value) && (value ?? 0) > 0;
}

function requirePreferencesVersion(value: UserPreferences): UserPreferences {
  if (!validPreferencesVersion(value.version)) {
    throw new Error("Preferences response is missing a valid version");
  }
  return normalizePreferences(value);
}

function normalizeError(error: unknown, fallback: string): Error {
  return error instanceof Error ? error : new Error(fallback);
}

type Translate = ReturnType<typeof useI18n>["t"];

function preferencesAuthOwnerReloadKey(
  status: ReturnType<typeof useAuth>["status"],
): string {
  if (!status) {
    return "pending";
  }
  if (!status.authenticated) {
    return "signed-out";
  }
  return [
    "signed-in",
    status.user_id?.trim() ?? "",
    status.username?.trim() ?? "",
  ].join("\u001f");
}

function loadFailureFeedback(t: Translate): PreferenceFeedback {
  return prefFeedback(t, "error", "preferences_load_title", "preferences_load_impact");
}

function prefFeedback(
  t: Translate,
  tone: "error" | "warning",
  title: string,
  impact: string,
): PreferenceFeedback {
  return {
    impact: t(`settings.general.${impact}` as TranslationKey),
    title: t(`settings.general.${title}` as TranslationKey),
    tone,
  };
}

function prefSuccessFeedback(
  t: Translate,
  title: string,
  message: string,
): PreferenceFeedback {
  return {
    message: t(`settings.general.${message}` as TranslationKey),
    title: t(`settings.general.${title}` as TranslationKey),
    tone: "success",
  };
}
