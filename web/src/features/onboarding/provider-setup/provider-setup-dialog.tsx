/**
 * INPUT: Owner 作用域、Provider 精确 key/version、连接测试与默认偏好命令。
 * OUTPUT: 可恢复的保存、模型选择、测试、默认选择四阶段单栏连接向导及精简失败提示。
 * POS: 首次 Provider 配置编排边界，向导状态与合法转移归 provider-setup-state 的 reducer，场景视图归 provider-setup-scenes、纯流程与 journal 辅助归 provider-setup-flow；本组件只派发事件并执行四阶段副作用；owner 标识只消费无副作用共享投影，写前 journal 不保存密钥、Base URL、请求正文或 HTTP 身份。
 */
"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { isDesktopRuntime } from "@/config/desktop-runtime";
import { getDefaultAgentRuntimeKind, setUserPreferences } from "@/config/runtime-options";
import { ProviderCCSwitchDialog } from "@/features/provider-imports/cc-switch/provider-ccswitch-dialog";
import { invalidateProviderAvailability } from "@/hooks/capability/use-provider-availability";
import { getUserPreferencesApi } from "@/lib/api/settings/preferences-api";
import {
  createProviderConfigApi,
  fetchProviderModelsApi,
  listProviderConfigsApi,
  listProviderPresetsApi,
  testProviderConfigApi,
  testProviderModelApi,
  updateProviderConfigApi,
} from "@/lib/api/settings/provider-api";
import { projectMutationFailure } from "@/lib/error-message";
import { useAuth } from "@/shared/auth/auth-context";
import {
  assertAuthOwnerScopeGenerationCurrent,
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
  isAuthOwnerScopeSupersededError,
  subscribeAuthOwnerScopeGeneration,
} from "@/shared/auth/auth-owner-generation";
import { resolveAuthOwnerScope } from "@/shared/auth/auth-owner-identity";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { ConfirmDialog } from "@/shared/ui/dialog/decision/decision-dialog";
import {
  UiDialogBackdrop,
  UiDialogBody,
  UiDialogHeader,
  UiDialogPortal,
  UiDialogShell,
} from "@/shared/ui/dialog/dialog";
import type { CCSwitchSyncResult, ProviderConfigRecord } from "@/types/capability/provider";

import {
  createCustomProviderKey,
  createProviderSetupJournal,
  failureMessageKeyForUnknownStage,
  persistDefaultModelSelections,
  providerSetupPayload,
  storeJournalBeforeEffect,
  updateDefaultModelSelections,
  validConfigurationVersion,
  type ProviderConnectionDraft,
  type SetupFailureKind,
} from "./provider-setup-flow";
import {
  listCustomProviderSetupFormats,
  listProviderSetupPresets,
  type ProviderSetupPreset,
} from "./provider-setup-model";
import { ProviderSetupModelScene } from "./provider-setup-model-scene";
import {
  preferencesUseProviderSelection,
  readProviderSetupJournal,
  reconcileProviderPersist,
  reconcileProviderTest,
  removeProviderSetupJournal,
  writeProviderSetupJournal,
  type ProviderSetupJournal,
} from "./provider-setup-recovery";
import {
  CredentialsScene,
  CustomProviderScene,
  JourneyProgress,
  ProviderScene,
  ProviderSetupFailure,
  ReadyScene,
  VerifyScene,
} from "./provider-setup-scenes";
import {
  createProviderSetupState,
  providerSetupReducer,
  selectProviderSetup,
  type ProviderSetupFailureScene,
} from "./provider-setup-state";

interface ProviderSetupDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onStart?: () => void;
}

const DIALOG_TITLE_ID = "provider-setup-dialog-title";

const FAILURE_PROBLEM_KEY: Record<SetupFailureKind, TranslationKey> = {
  read: "onboarding.provider_setup_load_failed",
  validation: "onboarding.provider_setup_validation_problem",
  journal_before_submit: "onboarding.provider_setup_journal_before_problem",
  journal_after_save: "onboarding.provider_setup_journal_after_problem",
  persist_not_applied: "onboarding.provider_setup_persist_not_applied_problem",
  persist_unknown: "onboarding.provider_setup_persist_unknown_problem",
  test_failed: "onboarding.provider_setup_test_failed_problem",
  test_not_applied: "onboarding.provider_setup_test_not_applied_problem",
  test_unknown: "onboarding.provider_setup_test_unknown_problem",
  default_not_applied: "onboarding.provider_setup_default_not_applied_problem",
  default_unknown: "onboarding.provider_setup_default_unknown_problem",
};

export function ProviderSetupDialog({ isOpen, onClose, onStart }: ProviderSetupDialogProps) {
  const { t } = useI18n();
  const { status: authStatus } = useAuth();
  const ownerScope = authStatus ? resolveAuthOwnerScope(authStatus) : null;
  const runtimeKind = getDefaultAgentRuntimeKind();
  const canImportFromCCSwitch = isDesktopRuntime();
  const [state, dispatch] = useReducer(providerSetupReducer, undefined, createProviderSetupState);
  const [newIntentConfirmOpen, setNewIntentConfirmOpen] = useState(false);
  const {
    busy, ccSwitchOpen, credentials, custom, customSetups, failure, journal, loading,
    modelChoices, modelListFailed, presets, providers, result, scene, selectedPresetKey,
    selectionModel, showAllProviders, verifyPhase,
  } = state;
  const {
    apiKeyRequired, customExistingProvider, customSetup, existingProvider,
    modelSelectionLocked, persistenceLocked, selected, submitLabelKey, usesBuiltinEndpoint,
  } = selectProviderSetup(state);
  const error = failure?.message ?? null;
  const errorKind: SetupFailureKind = failure?.kind ?? "read";
  const busyRef = useRef(false);
  const translationRef = useRef(t);
  translationRef.current = t;

  const setJournal = useCallback((next: ProviderSetupJournal | null) => {
    dispatch({ journal: next, type: "journalChanged" });
  }, []);

  /** 只清除持久恢复记录；内存中的 journal 由对应 reducer 转移一并清空。 */
  const forgetJournal = () => {
    if (ownerScope) removeProviderSetupJournal(ownerScope);
  };

  useEffect(() => {
    if (!ownerScope) return undefined;
    return subscribeAuthOwnerScopeGeneration(() => {
      removeProviderSetupJournal(ownerScope);
      setJournal(null);
    });
  }, [ownerScope, setJournal]);

  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    const ownerGeneration = captureAuthOwnerScopeGeneration();
    const recoveredJournal = ownerScope ? readProviderSetupJournal(ownerScope).journal : null;
    busyRef.current = false;
    dispatch({ customProviderKey: createCustomProviderKey(), journal: recoveredJournal, type: "opened" });
    void Promise.all([listProviderPresetsApi(), listProviderConfigsApi()])
      .then(([nextPresets, nextProviders]) => {
        if (cancelled || !isAuthOwnerScopeGenerationCurrent(ownerGeneration)) return;
        dispatch({
          customSetups: listCustomProviderSetupFormats(nextPresets, runtimeKind),
          journal: recoveredJournal,
          presets: listProviderSetupPresets(nextPresets, runtimeKind, nextProviders),
          providers: nextProviders,
          type: "catalogLoaded",
          unknownStageMessage: recoveredJournal
            ? translationRef.current(failureMessageKeyForUnknownStage(recoveredJournal.stage))
            : "",
        });
      })
      .catch(() => {
        if (!cancelled && isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
          dispatch({ message: translationRef.current("onboarding.provider_setup_load_failed"), type: "catalogFailed" });
        }
      })
      .finally(() => {
        if (!cancelled && isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
          dispatch({ type: "catalogSettled" });
        }
      });
    return () => { cancelled = true; };
  }, [isOpen, ownerScope, runtimeKind]);

  if (!isOpen) return null;

  const failStage = (kind: SetupFailureKind, failureScene: ProviderSetupFailureScene): null => {
    dispatch({ kind, message: t(FAILURE_PROBLEM_KEY[kind]), scene: failureScene, type: "failed" });
    return null;
  };

  const commitJournalOrFail = (
    next: ProviderSetupJournal,
    kind: SetupFailureKind,
    failureScene: ProviderSetupFailureScene,
  ): boolean => {
    if (storeJournalBeforeEffect(next, setJournal)) return true;
    failStage(kind, failureScene);
    return false;
  };

  const resetReadyAndFail = (
    current: ProviderSetupJournal,
    kind: SetupFailureKind,
    failureScene: ProviderSetupFailureScene,
  ): null => {
    const ready: ProviderSetupJournal = { ...current, outcome: "ready" };
    writeProviderSetupJournal(ready);
    setJournal(ready);
    return failStage(kind, failureScene);
  };

  const refreshProvidersWithoutReplacingFailure = async (ownerGeneration: number) => {
    try {
      const latest = await listProviderConfigsApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      dispatch({ providers: latest, type: "providersRefreshed" });
      return latest;
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) throw setupError;
      return providers;
    }
  };

  const finishProviderSetup = (
    activeJournal: ProviderSetupJournal,
    savedPreferences: Awaited<ReturnType<typeof getUserPreferencesApi>>,
  ) => {
    setUserPreferences(savedPreferences);
    invalidateProviderAvailability();
    writeProviderSetupJournal({ ...activeJournal, outcome: "ready", stage: "complete" });
    removeProviderSetupJournal(activeJournal.ownerScope);
    dispatch({
      result: { model: activeJournal.model, provider: activeJournal.providerDisplayName },
      type: "completed",
    });
  };

  const advanceJournalAfterPersist = (
    activeJournal: ProviderSetupJournal,
    record: ProviderConfigRecord,
    failureScene: ProviderSetupFailureScene,
  ): ProviderSetupJournal | null => {
    if (!validConfigurationVersion(record.configuration_version)) {
      return failStage("journal_after_save", failureScene);
    }
    const next: ProviderSetupJournal = {
      ...activeJournal,
      configurationVersion: record.configuration_version,
      outcome: "ready",
      providerDisplayName: record.display_name || activeJournal.providerDisplayName,
      stage: "model",
      testBaselineAt: record.last_test_at?.trim() || null,
    };
    return commitJournalOrFail(next, "journal_after_save", failureScene) ? next : null;
  };

  const reconcilePersistStage = async (
    activeJournal: ProviderSetupJournal,
    failureScene: ProviderSetupFailureScene,
    ownerGeneration: number,
    commitConfirmed = false,
  ): Promise<ProviderSetupJournal | null> => {
    try {
      const latestProviders = await listProviderConfigsApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      dispatch({ providers: latestProviders, type: "providersRefreshed" });
      const outcome = await reconcileProviderPersist(activeJournal, latestProviders, commitConfirmed);
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      if (outcome.kind === "applied") {
        return advanceJournalAfterPersist(activeJournal, outcome.record, failureScene);
      }
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) throw setupError;
    }
    setJournal(activeJournal);
    return failStage("persist_unknown", failureScene);
  };

  const ensureProviderPersisted = async (
    activeJournal: ProviderSetupJournal,
    draft: ProviderConnectionDraft,
    failureScene: ProviderSetupFailureScene,
    ownerGeneration: number,
  ): Promise<ProviderSetupJournal | null> => {
    if (activeJournal.outcome === "unknown") {
      return reconcilePersistStage(activeJournal, failureScene, ownerGeneration);
    }
    const inFlight: ProviderSetupJournal = { ...activeJournal, outcome: "unknown" };
    if (!commitJournalOrFail(inFlight, "journal_before_submit", failureScene)) return null;
    let record: ProviderConfigRecord;
    try {
      const payload = providerSetupPayload(draft);
      record = draft.existingProvider
        ? await updateProviderConfigApi(draft.existingProvider.provider, payload, {
            expectedVersion: activeJournal.baselineConfigurationVersion ?? undefined,
          })
        : await createProviderConfigApi({
            ...payload,
            auth_token: draft.apiKey,
            provider: draft.providerKey,
            provider_kind: "llm",
            visibility: "private",
          });
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) throw setupError;
      const failure = projectMutationFailure(setupError, t("onboarding.provider_setup_persist_unknown_problem"));
      if (failure.effect === "not_applied") {
        return resetReadyAndFail(inFlight, "persist_not_applied", failureScene);
      }
      return reconcilePersistStage(inFlight, failureScene, ownerGeneration, failure.effect === "committed");
    }
    return advanceJournalAfterPersist(inFlight, record, failureScene);
  };

  const loadModelSelection = async (
    activeJournal: ProviderSetupJournal,
    modelsPath: string,
    ownerGeneration: number,
  ) => {
    let failed = false;
    if (modelsPath.trim() && activeJournal.outcome === "ready") {
      const discovering: ProviderSetupJournal = { ...activeJournal, outcome: "unknown" };
      const failureScene = activeJournal.presetKey === "custom" ? "custom" : "credentials";
      if (!commitJournalOrFail(discovering, "journal_after_save", failureScene)) return;
      try {
        await fetchProviderModelsApi(activeJournal.providerKey, { expectedVersion: activeJournal.configurationVersion ?? undefined });
      } catch (err) {
        if (isAuthOwnerScopeSupersededError(err)) throw err;
        failed = true;
      }
    }
    assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
    let choices: ProviderConfigRecord["models"] = [];
    try {
      const latest = await listProviderConfigsApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      dispatch({ providers: latest, type: "providersRefreshed" });
      choices = latest.find((item) => item.can_manage && item.provider === activeJournal.providerKey)?.models ?? [];
    } catch (err) {
      if (isAuthOwnerScopeSupersededError(err)) throw err;
      failed = true;
    }
    dispatch({ choices, failed, selectionModel: activeJournal.model, type: "modelsLoaded" });
  };

  const advanceJournalAfterTest = (
    activeJournal: ProviderSetupJournal,
    failureScene: ProviderSetupFailureScene,
  ): ProviderSetupJournal | null => {
    if (!activeJournal.model || !validConfigurationVersion(activeJournal.configurationVersion)) {
      return failStage("test_unknown", failureScene);
    }
    const next: ProviderSetupJournal = { ...activeJournal, outcome: "ready", stage: "default" };
    return commitJournalOrFail(next, "journal_after_save", failureScene) ? next : null;
  };

  const reconcileTestStage = async (
    activeJournal: ProviderSetupJournal,
    failureScene: ProviderSetupFailureScene,
    ownerGeneration: number,
  ): Promise<ProviderSetupJournal | null> => {
    try {
      const latestProviders = await listProviderConfigsApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      dispatch({ providers: latestProviders, type: "providersRefreshed" });
      const outcome = reconcileProviderTest(activeJournal, latestProviders);
      if (outcome.kind === "passed") {
        return advanceJournalAfterTest({
          ...activeJournal,
          configurationVersion: outcome.record.configuration_version,
          testBaselineAt: outcome.record.last_test_at?.trim() || activeJournal.testBaselineAt,
        }, failureScene);
      }
      if (outcome.kind === "failed") {
        return resetReadyAndFail({
          ...activeJournal,
          configurationVersion: outcome.record.configuration_version,
          testBaselineAt: outcome.record.last_test_at?.trim() || activeJournal.testBaselineAt,
        }, "test_failed", failureScene);
      }
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) throw setupError;
    }
    setJournal(activeJournal);
    return failStage("test_unknown", failureScene);
  };

  const ensureProviderTested = async (
    activeJournal: ProviderSetupJournal,
    failureScene: ProviderSetupFailureScene,
    ownerGeneration: number,
  ): Promise<ProviderSetupJournal | null> => {
    if (activeJournal.outcome === "unknown") {
      return reconcileTestStage(activeJournal, failureScene, ownerGeneration);
    }
    const inFlight: ProviderSetupJournal = { ...activeJournal, outcome: "unknown" };
    if (!commitJournalOrFail(inFlight, "journal_after_save", failureScene)) return null;
    try {
      const options = { expectedVersion: activeJournal.configurationVersion ?? undefined };
      const testResult = activeJournal.model
        ? await testProviderModelApi(activeJournal.providerKey, activeJournal.model, options)
        : await testProviderConfigApi(activeJournal.providerKey, options);
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      const testedJournal: ProviderSetupJournal = {
        ...inFlight,
        configurationVersion: testResult.configuration_version,
        model: testResult.model?.trim() || activeJournal.model,
        testBaselineAt: testResult.tested_at?.trim() || activeJournal.testBaselineAt,
      };
      if (!testResult.success) {
        await refreshProvidersWithoutReplacingFailure(ownerGeneration);
        return resetReadyAndFail(testedJournal, "test_failed", failureScene);
      }
      return advanceJournalAfterTest(testedJournal, failureScene);
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) throw setupError;
      const failure = projectMutationFailure(setupError, t("onboarding.provider_setup_test_unknown_problem"));
      if (failure.effect === "not_applied") {
        await refreshProvidersWithoutReplacingFailure(ownerGeneration);
        return resetReadyAndFail(inFlight, "test_not_applied", failureScene);
      }
      return reconcileTestStage(inFlight, failureScene, ownerGeneration);
    }
  };

  const reconcileDefaultStage = async (
    activeJournal: ProviderSetupJournal,
    failureScene: ProviderSetupFailureScene,
    ownerGeneration: number,
  ) => {
    try {
      const currentPreferences = await getUserPreferencesApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      if (preferencesUseProviderSelection(currentPreferences, activeJournal.providerKey, activeJournal.model)) {
        finishProviderSetup(activeJournal, currentPreferences);
        return;
      }
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) throw setupError;
    }
    setJournal(activeJournal);
    failStage("default_unknown", failureScene);
  };

  const ensureDefaultSelection = async (
    activeJournal: ProviderSetupJournal,
    failureScene: ProviderSetupFailureScene,
    ownerGeneration: number,
  ) => {
    if (activeJournal.outcome === "unknown") {
      await reconcileDefaultStage(activeJournal, failureScene, ownerGeneration);
      return;
    }
    let currentPreferences;
    try {
      currentPreferences = await getUserPreferencesApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) throw setupError;
      failStage("default_not_applied", failureScene);
      return;
    }
    if (!validConfigurationVersion(currentPreferences.version)) {
      failStage("default_not_applied", failureScene);
      return;
    }
    // 默认选择阶段的 unknown journal 必须携带偏好基线版本，否则恢复层不变量拒绝落盘。
    const inFlight: ProviderSetupJournal = {
      ...activeJournal,
      outcome: "unknown",
      preferencesBaselineVersion: currentPreferences.version,
    };
    if (!commitJournalOrFail(inFlight, "journal_after_save", failureScene)) return;
    try {
      const savedPreferences = await updateDefaultModelSelections(
        currentPreferences,
        activeJournal.providerKey,
        activeJournal.model,
      );
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      finishProviderSetup(inFlight, savedPreferences);
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) throw setupError;
      const failure = projectMutationFailure(setupError, t("onboarding.provider_setup_default_unknown_problem"));
      if (failure.effect === "not_applied") {
        resetReadyAndFail(inFlight, "default_not_applied", failureScene);
        return;
      }
      await reconcileDefaultStage(inFlight, failureScene, ownerGeneration);
    }
  };

  const runProviderSetup = async (
    draft: ProviderConnectionDraft,
    failureScene: ProviderSetupFailureScene,
    ownerGeneration: number,
  ) => {
    assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
    let activeJournal = journal;
    if (activeJournal && activeJournal.providerKey !== draft.providerKey) {
      failStage("persist_unknown", failureScene);
      return;
    }
    if (!activeJournal) {
      try {
        activeJournal = await createProviderSetupJournal(ownerScope, draft);
      } catch (setupError) {
        if (isAuthOwnerScopeSupersededError(setupError)) throw setupError;
        failStage("journal_before_submit", failureScene);
        return;
      }
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      if (!activeJournal || !commitJournalOrFail(activeJournal, "journal_before_submit", failureScene)) return;
    }
    if (activeJournal.stage === "persist") {
      dispatch({ phase: 0, type: "verifyPhaseChanged" });
      const persisted = await ensureProviderPersisted(activeJournal, draft, failureScene, ownerGeneration);
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      if (!persisted) return;
      activeJournal = persisted;
    }
    if (activeJournal.stage === "model") {
      await loadModelSelection(activeJournal, draft.modelsPath, ownerGeneration);
      return;
    }
    if (activeJournal.stage === "test") {
      dispatch({ phase: 1, type: "verifyPhaseChanged" });
      const tested = await ensureProviderTested(activeJournal, failureScene, ownerGeneration);
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      if (!tested) return;
      activeJournal = tested;
    }
    if (activeJournal.stage === "default") {
      dispatch({ phase: 2, type: "verifyPhaseChanged" });
      await ensureDefaultSelection(activeJournal, failureScene, ownerGeneration);
    }
  };

  const submitConnection = (draft: ProviderConnectionDraft, failureScene: ProviderSetupFailureScene) => {
    if (busyRef.current) return;
    const normalizedApiKey = draft.apiKey.trim();
    const normalizedBaseURL = draft.baseURL.trim();
    const requiresAPIKey = !draft.existingProvider?.auth_token_masked?.trim();
    const resumesWithoutDraft = journal?.providerKey === draft.providerKey
      && (journal.stage !== "persist" || journal.outcome === "unknown");
    if (!resumesWithoutDraft && requiresAPIKey && !normalizedApiKey) {
      dispatch({ message: t("onboarding.provider_setup_api_key_required"), type: "validationFailed" });
      return;
    }
    if (!resumesWithoutDraft && !normalizedBaseURL) {
      dispatch({ message: t("onboarding.provider_setup_base_url_required"), type: "validationFailed" });
      return;
    }
    const normalizedDraft: ProviderConnectionDraft = {
      ...draft,
      apiKey: normalizedApiKey,
      baseURL: normalizedBaseURL,
      displayName: draft.displayName.trim(),
      modelID: draft.modelID.trim(),
    };
    busyRef.current = true;
    dispatch({ type: "connectionStarted" });
    const ownerGeneration = captureAuthOwnerScopeGeneration();
    void runProviderSetup(normalizedDraft, failureScene, ownerGeneration)
      .catch((setupError: unknown) => {
        if (!isAuthOwnerScopeSupersededError(setupError)) failStage("persist_unknown", failureScene);
      })
      .finally(() => {
        if (isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
          busyRef.current = false;
          dispatch({ type: "busySettled" });
        }
      });
  };

  const submitSelectedModel = async () => {
    if (busyRef.current || !journal || !selectionModel.trim()) return;
    busyRef.current = true;
    dispatch({ type: "selectionStarted" });
    const generation = captureAuthOwnerScopeGeneration();
    try {
      if (journal.stage === "default" || (journal.stage === "test" && journal.outcome === "unknown")) {
        const next = journal.stage === "default" ? journal : await ensureProviderTested(journal, "models", generation);
        assertAuthOwnerScopeGenerationCurrent(generation);
        if (next) await ensureDefaultSelection(next, "models", generation);
        return;
      }
      // Discovery changes the aggregate revision; test only a fresh authoritative snapshot.
      const latest = await listProviderConfigsApi();
      assertAuthOwnerScopeGenerationCurrent(generation);
      const record = latest.find((item) => item.can_manage && item.provider === journal.providerKey);
      if (!record || !validConfigurationVersion(record.configuration_version)) throw new Error("Provider unavailable");
      dispatch({ providers: latest, type: "providersRefreshed" });
      const next: ProviderSetupJournal = {
        ...journal,
        configurationVersion: record.configuration_version,
        model: selectionModel.trim(),
        outcome: "ready",
        stage: "test",
        testBaselineAt: record.last_test_at?.trim() || null,
      };
      if (!storeJournalBeforeEffect(next, setJournal)) throw new Error("Journal unavailable");
      dispatch({ phase: 1, type: "verifyStarted" });
      const tested = await ensureProviderTested(next, "models", generation);
      assertAuthOwnerScopeGenerationCurrent(generation);
      if (tested) {
        dispatch({ phase: 2, type: "verifyPhaseChanged" });
        await ensureDefaultSelection(tested, "models", generation);
      }
    } catch (err) {
      if (!isAuthOwnerScopeSupersededError(err)) failStage("read", "models");
    } finally {
      if (isAuthOwnerScopeGenerationCurrent(generation)) {
        busyRef.current = false;
        dispatch({ type: "busySettled" });
      }
    }
  };

  const markConfigurationEdited = () => {
    if (persistenceLocked) return;
    forgetJournal();
    dispatch({ type: "configurationEdited" });
  };
  const selectPreset = (preset: ProviderSetupPreset) => {
    forgetJournal();
    dispatch({ preset, type: "presetSelected" });
  };
  const handleBack = () => {
    if (persistenceLocked) return;
    forgetJournal();
    dispatch({ type: "returnedToProviders" });
  };
  const startNewIntent = () => setNewIntentConfirmOpen(true);
  const confirmNewIntent = () => {
    setNewIntentConfirmOpen(false);
    forgetJournal();
    dispatch({ customProviderKey: createCustomProviderKey(), type: "newIntentStarted" });
  };
  const handleSubmit = () => {
    if (!selected) return;
    submitConnection({
      apiFormat: selected.format.api_format,
      apiKey: credentials.apiKey,
      baseURL: usesBuiltinEndpoint ? selected.format.base_url : credentials.baseUrl,
      displayName: selected.preset.display_name,
      existingProvider,
      modelID: credentials.modelId,
      modelsPath: selected.format.models_path,
      presetKey: selected.preset.preset_key,
      providerKey: existingProvider?.provider ?? selected.preset.preset_key,
    }, "credentials");
  };
  const handleCustomSubmit = () => {
    const displayName = custom.providerName.trim();
    if (!displayName) {
      dispatch({ message: t("onboarding.provider_setup_custom_name_required"), type: "validationFailed" });
      return;
    }
    if (!customSetup || !custom.apiFormat) {
      dispatch({ message: t("onboarding.provider_setup_custom_format_required"), type: "validationFailed" });
      return;
    }
    submitConnection({
      apiFormat: custom.apiFormat,
      apiKey: custom.apiKey,
      baseURL: custom.baseUrl,
      displayName,
      existingProvider: customExistingProvider,
      modelID: custom.modelId,
      modelsPath: customSetup.format.models_path,
      presetKey: "custom",
      providerKey: customExistingProvider?.provider ?? custom.providerKey,
    }, "custom");
  };
  const handleCCSwitchSynced = async (syncResult: CCSwitchSyncResult) => {
    const selection = syncResult.default_selection;
    if (!selection) throw new Error(t("onboarding.provider_setup_ccswitch_default_failed"));
    await persistDefaultModelSelections({ model: selection.model, provider: selection.provider });
    dispatch({
      result: {
        model: selection.model_display_name || selection.model,
        provider: selection.provider_display_name || selection.provider,
      },
      type: "ccSwitchSynced",
    });
  };
  const close = () => { if (!busy) onClose(); };
  const start = () => { if (busy) return; onClose(); onStart?.(); };
  const submitLabel = t(submitLabelKey);

  return (
    <>
      <UiDialogPortal>
        <UiDialogBackdrop closeOnBackdrop={!busy} labelledBy={DIALOG_TITLE_ID} layer="tourDialog" onClose={close}>
          <UiDialogShell size="lg" viewport="compact">
            <UiDialogHeader appearance="plain" closeLabel={t("common.close")} onClose={close} title={t("onboarding.provider_setup_title")} titleId={DIALOG_TITLE_ID} />
            <UiDialogBody className="!min-h-0 !flex-1 !overflow-hidden !p-0">
              <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden px-5 pt-4 sm:px-6" key={scene}>
                <JourneyProgress scene={scene} />
                <div className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden animate-in fade-in-0 slide-in-from-bottom-1 duration-(--motion-duration-layout)">
                  {scene === "provider" ? (
                    <ProviderScene
                      error={error} errorKind={errorKind} loading={loading}
                      onContinue={() => { if (selected) dispatch({ type: "credentialsOpened" }); }}
                      onCustom={() => { forgetJournal(); dispatch({ customProviderKey: createCustomProviderKey(), type: "customStarted" }); }}
                      onImportCCSwitch={() => dispatch({ open: true, type: "ccSwitchOpenChanged" })}
                      onSelect={selectPreset}
                      onShowAllChange={(showAll) => dispatch({ showAll, type: "showAllProvidersChanged" })}
                      presets={presets} providers={providers} selectedPresetKey={selectedPresetKey}
                      showAll={showAllProviders} supportsCCSwitch={canImportFromCCSwitch} supportsCustom={customSetups.length > 0}
                    />
                  ) : null}
                  {scene === "credentials" && selected ? (
                    <CredentialsScene
                      apiKey={credentials.apiKey} apiKeyRequired={apiKeyRequired} baseUrl={credentials.baseUrl}
                      error={error} errorKind={errorKind} existingProvider={existingProvider} locked={persistenceLocked}
                      onApiKeyChange={(value) => { dispatch({ field: "apiKey", type: "credentialsEdited", value }); markConfigurationEdited(); }}
                      onBack={handleBack}
                      onBaseUrlChange={(value) => { dispatch({ field: "baseUrl", type: "credentialsEdited", value }); markConfigurationEdited(); }}
                      onStartNewIntent={startNewIntent} onSubmit={handleSubmit} setup={selected} submitLabel={submitLabel}
                    />
                  ) : null}
                  {scene === "custom" ? (
                    <CustomProviderScene
                      apiFormat={custom.apiFormat} apiKey={custom.apiKey} baseUrl={custom.baseUrl}
                      error={error} errorKind={errorKind} existingProvider={customExistingProvider}
                      formats={customSetups} locked={persistenceLocked}
                      onApiFormatChange={(value) => {
                        const nextSetup = customSetups.find((item) => item.format.api_format === value);
                        if (nextSetup) {
                          dispatch({ field: "apiFormat", type: "customEdited", value: nextSetup.format.api_format });
                          markConfigurationEdited();
                        }
                      }}
                      onApiKeyChange={(value) => { dispatch({ field: "apiKey", type: "customEdited", value }); markConfigurationEdited(); }}
                      onBack={handleBack}
                      onBaseUrlChange={(value) => { dispatch({ field: "baseUrl", type: "customEdited", value }); markConfigurationEdited(); }}
                      onNameChange={(value) => { dispatch({ field: "providerName", type: "customEdited", value }); markConfigurationEdited(); }}
                      onStartNewIntent={startNewIntent} onSubmit={handleCustomSubmit}
                      providerName={custom.providerName} submitLabel={submitLabel}
                    />
                  ) : null}
                  {scene === "models" ? (
                    <ProviderSetupModelScene
                      busy={busy} failed={modelListFailed} locked={modelSelectionLocked}
                      models={modelChoices} onChange={(model) => dispatch({ model, type: "selectionModelChanged" })}
                      onSubmit={() => { void submitSelectedModel(); }} value={selectionModel}
                    >
                      {error ? <ProviderSetupFailure kind={errorKind} /> : null}
                    </ProviderSetupModelScene>
                  ) : null}
                  {scene === "verify" ? <VerifyScene phase={verifyPhase} /> : null}
                  {scene === "ready" && result ? <ReadyScene onStart={start} result={result} /> : null}
                </div>
              </div>
            </UiDialogBody>
          </UiDialogShell>
        </UiDialogBackdrop>
      </UiDialogPortal>
      {canImportFromCCSwitch ? (
        <ProviderCCSwitchDialog
          isOpen={ccSwitchOpen}
          onClose={() => dispatch({ open: false, type: "ccSwitchOpenChanged" })}
          onSynced={handleCCSwitchSynced}
          requireDefault
        />
      ) : null}
      <ConfirmDialog
        confirmText={t("capability.scheduled_permission_reconnect")}
        isOpen={isOpen && newIntentConfirmOpen}
        message={t("onboarding.provider_setup_new_intent_confirm")}
        onCancel={() => setNewIntentConfirmOpen(false)}
        onConfirm={confirmNewIntent}
        title={t("capability.scheduled_permission_reconnect")}
      />
    </>
  );
}
