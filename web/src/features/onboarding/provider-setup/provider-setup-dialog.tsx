/**
 * INPUT: Owner 作用域、Provider 精确 key/version、连接测试与默认偏好命令。
 * OUTPUT: 可恢复的保存、模型选择、测试、默认选择四阶段单栏连接向导及精简失败提示。
 * POS: 首次 Provider 配置编排边界，场景视图归 provider-setup-scenes、纯流程与 journal 辅助归 provider-setup-flow；owner 标识只消费无副作用共享投影，写前 journal 不保存密钥、Base URL、请求正文或 HTTP 身份。
 */
"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { isDesktopRuntime } from "@/config/desktop-runtime";
import { getDefaultAgentRuntimeKind, setUserPreferences } from "@/config/runtime-options";
import { resolveAuthOwnerScope } from "@/shared/auth/auth-owner-identity";
import { ProviderCCSwitchDialog } from "@/features/provider-imports/cc-switch/provider-ccswitch-dialog";
import { invalidateProviderAvailability } from "@/hooks/capability/use-provider-availability";
import {
  createProviderConfigApi,
  fetchProviderModelsApi,
  listProviderConfigsApi,
  listProviderPresetsApi,
  testProviderConfigApi,
  testProviderModelApi,
  updateProviderConfigApi,
} from "@/lib/api/settings/provider-api";
import { getUserPreferencesApi } from "@/lib/api/settings/preferences-api";
import { projectMutationFailure } from "@/lib/error-message";
import { useAuth } from "@/shared/auth/auth-context";
import {
  assertAuthOwnerScopeGenerationCurrent,
  captureAuthOwnerScopeGeneration,
  isAuthOwnerScopeGenerationCurrent,
  isAuthOwnerScopeSupersededError,
  subscribeAuthOwnerScopeGeneration,
} from "@/shared/auth/auth-owner-generation";
import { useI18n } from "@/shared/i18n/i18n-context";
import {
  UiDialogBackdrop,
  UiDialogBody,
  UiDialogHeader,
  UiDialogPortal,
  UiDialogShell,
} from "@/shared/ui/dialog/dialog";
import type {
  CCSwitchSyncResult,
  ProviderApiFormat,
  ProviderConfigRecord,
} from "@/types/capability/provider";

import {
  findManageablePresetProvider,
  listCustomProviderSetupFormats,
  listProviderSetupPresets,
  selectInitialProviderSetupPreset,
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
  FEATURED_PROVIDER_COUNT,
  type ProviderConnectionDraft,
  type SetupFailureKind,
  type SetupResult,
  type SetupScene,
  abandonProviderSetupJournal,
  createCustomProviderKey,
  createProviderSetupJournal,
  defaultModelID,
  failureKindForUnknownStage,
  failureMessageKeyForUnknownStage,
  persistDefaultModelSelections,
  providerSetupPayload,
  restoreProviderSetupJournal,
  selectInitialCustomAPIFormat,
  storeJournalBeforeEffect,
  updateDefaultModelSelections,
  validConfigurationVersion,
} from "./provider-setup-flow";
import {
  CredentialsScene,
  CustomProviderScene,
  JourneyProgress,
  ProviderScene,
  ProviderSetupFailure,
  ReadyScene,
  VerifyScene,
} from "./provider-setup-scenes";

interface ProviderSetupDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onStart?: () => void;
}

const DIALOG_TITLE_ID = "provider-setup-dialog-title";

export function ProviderSetupDialog({
  isOpen,
  onClose,
  onStart,
}: ProviderSetupDialogProps) {
  const { t } = useI18n();
  const { status: authStatus } = useAuth();
  const ownerScope = authStatus ? resolveAuthOwnerScope(authStatus) : null;
  const runtimeKind = getDefaultAgentRuntimeKind();
  const canImportFromCCSwitch = isDesktopRuntime();
  const [scene, setScene] = useState<SetupScene>("provider");
  const [ccSwitchOpen, setCCSwitchOpen] = useState(false);
  const [presets, setPresets] = useState<ProviderSetupPreset[]>([]);
  const [customSetups, setCustomSetups] = useState<ProviderSetupPreset[]>([]);
  const [providers, setProviders] = useState<ProviderConfigRecord[]>([]);
  const [selectedPresetKey, setSelectedPresetKey] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [modelId, setModelId] = useState("");
  const [customProviderKey, setCustomProviderKey] = useState("");
  const [customProviderName, setCustomProviderName] = useState("");
  const [customApiFormat, setCustomApiFormat] = useState<ProviderApiFormat | "">("");
  const [customApiKey, setCustomApiKey] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [customModelId, setCustomModelId] = useState("");
  const [showAllProviders, setShowAllProviders] = useState(false);
  const [verifyPhase, setVerifyPhase] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const translationRef = useRef(t);
  translationRef.current = t;
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<SetupFailureKind>("read");
  const [result, setResult] = useState<SetupResult | null>(null);
  const [selectionModel, setSelectionModel] = useState("");
  const [modelChoices, setModelChoices] = useState<ProviderConfigRecord["models"]>([]);
  const [modelListFailed, setModelListFailed] = useState(false);
  const [journal, setJournal] = useState<ProviderSetupJournal | null>(null);

  useEffect(() => {
    if (!ownerScope) {
      return undefined;
    }
    return subscribeAuthOwnerScopeGeneration(() => {
      removeProviderSetupJournal(ownerScope);
      setJournal(null);
    });
  }, [ownerScope]);

  const selected = useMemo(
    () => presets.find((item) => item.preset.preset_key === selectedPresetKey) ?? null,
    [presets, selectedPresetKey],
  );
  const existingProvider = useMemo(
    () => selected
      ? findManageablePresetProvider(providers, selected.preset.preset_key)
      : null,
    [providers, selected],
  );
  const customSetup = useMemo(
    () => customSetups.find(
      (item) => item.format.api_format === customApiFormat,
    ) ?? null,
    [customApiFormat, customSetups],
  );
  const customExistingProvider = useMemo(
    () => providers.find((provider) => (
      provider.can_manage
      && provider.provider === customProviderKey
      && provider.preset_key === "custom"
    )) ?? null,
    [customProviderKey, providers],
  );
  const apiKeyRequired = !existingProvider?.auth_token_masked?.trim();
  const usesBuiltinEndpoint = selected?.preset.endpoint_mode === "fixed";

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    let cancelled = false;
    const ownerGeneration = captureAuthOwnerScopeGeneration();
    const journalRead = ownerScope
      ? readProviderSetupJournal(ownerScope)
      : { journal: null, status: "unavailable" as const };
    const recoveredJournal = journalRead.journal;
    setScene("provider");
    setLoading(true);
    busyRef.current = false;
    setBusy(false);
    setCCSwitchOpen(false);
    setError(null);
    setResult(null);
    setModelChoices([]);
    setSelectionModel(recoveredJournal?.model ?? "");
    setModelListFailed(false);
    setJournal(recoveredJournal);
    setApiKey("");
    setBaseUrl("");
    setModelId("");
    setCustomProviderKey(recoveredJournal?.providerKey ?? createCustomProviderKey());
    setCustomProviderName("");
    setCustomApiFormat("");
    setCustomApiKey("");
    setCustomBaseUrl("");
    setCustomModelId("");
    setShowAllProviders(false);
    void Promise.all([
      listProviderPresetsApi(),
      listProviderConfigsApi(),
    ]).then(([nextPresets, nextProviders]) => {
      if (cancelled || !isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
        return;
      }
      const setupPresets = listProviderSetupPresets(
        nextPresets,
        runtimeKind,
        nextProviders,
      );
      const nextCustomSetups = listCustomProviderSetupFormats(
        nextPresets,
        runtimeKind,
      );
      setPresets(setupPresets);
      setCustomSetups(nextCustomSetups);
      setProviders(nextProviders);
      setCustomApiFormat(
        recoveredJournal?.apiFormat
        ?? selectInitialCustomAPIFormat(nextCustomSetups),
      );
      if (recoveredJournal && recoveredJournal.stage !== "persist") {
        setModelChoices(nextProviders.find((item) => item.can_manage && item.provider === recoveredJournal.providerKey)?.models ?? []);
        setScene("models");
        return;
      }
      if (recoveredJournal) {
        restoreProviderSetupJournal({
          journal: recoveredJournal,
          providers: nextProviders,
          setBaseUrl,
          setCustomBaseUrl,
          setCustomModelId,
          setCustomProviderName,
          setModelId,
          setScene,
          setSelectedPresetKey,
        });
        if (recoveredJournal.outcome === "unknown") {
          setErrorKind(failureKindForUnknownStage(recoveredJournal.stage));
          setError(translationRef.current(failureMessageKeyForUnknownStage(recoveredJournal.stage)));
        }
        return;
      }
      // 优先接续用户已经开始配置的供应商，避免每次都退回目录第一项。
      const first = selectInitialProviderSetupPreset(
        setupPresets,
        nextProviders,
      );
      if (first) {
        const firstIndex = setupPresets.findIndex(
          (item) => item.preset.preset_key === first.preset.preset_key,
        );
        setSelectedPresetKey(first.preset.preset_key);
        setShowAllProviders(firstIndex >= FEATURED_PROVIDER_COUNT);
        setBaseUrl(first.format.base_url);
        const configured = findManageablePresetProvider(
          nextProviders,
          first.preset.preset_key,
        );
        setModelId(defaultModelID(configured));
        if (configured?.base_url && first.preset.endpoint_mode !== "fixed") {
          setBaseUrl(configured.base_url);
        }
      } else {
        setSelectedPresetKey("");
      }
    }).catch((loadError: unknown) => {
      if (!cancelled && isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
        void loadError;
        setErrorKind("read");
        setError(translationRef.current("onboarding.provider_setup_load_failed"));
      }
    }).finally(() => {
      if (!cancelled && isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, ownerScope, runtimeKind]);

  if (!isOpen) {
    return null;
  }

  const selectPreset = (preset: ProviderSetupPreset) => {
    abandonProviderSetupJournal(ownerScope, setJournal);
    setSelectedPresetKey(preset.preset.preset_key);
    setError(null);
    setResult(null);
    setApiKey("");
    const configured = findManageablePresetProvider(
      providers,
      preset.preset.preset_key,
    );
    setBaseUrl(
      configured?.base_url && preset.preset.endpoint_mode !== "fixed"
        ? configured.base_url
        : preset.format.base_url,
    );
    setModelId(defaultModelID(configured));
  };

  const handleBack = () => {
    if (journal?.stage === "persist" && journal.outcome === "unknown") {
      return;
    }
    abandonProviderSetupJournal(ownerScope, setJournal);
    setError(null);
    setScene("provider");
  };

  const markConfigurationEdited = () => {
    if (journal?.stage === "persist" && journal.outcome === "unknown") {
      return;
    }
    abandonProviderSetupJournal(ownerScope, setJournal);
    setError(null);
  };

  const startNewIntent = () => {
    if (!window.confirm(t("onboarding.provider_setup_new_intent_confirm"))) {
      return;
    }
    abandonProviderSetupJournal(ownerScope, setJournal);
    setCustomProviderKey(createCustomProviderKey());
    setError(null);
    setScene("provider");
  };

  const submitConnection = (
    draft: ProviderConnectionDraft,
    failureScene: "credentials" | "custom" | "models",
  ) => {
    if (busyRef.current) {
      return;
    }
    const normalizedApiKey = draft.apiKey.trim();
    const normalizedBaseURL = draft.baseURL.trim();
    const normalizedModelID = draft.modelID.trim();
    const requiresAPIKey = !draft.existingProvider?.auth_token_masked?.trim();
    const resumesWithoutDraft = journal?.providerKey === draft.providerKey
      && (journal.stage !== "persist" || journal.outcome === "unknown");
    if (!resumesWithoutDraft && requiresAPIKey && !normalizedApiKey) {
      setErrorKind("validation");
      setError(t("onboarding.provider_setup_api_key_required"));
      return;
    }
    if (!resumesWithoutDraft && !normalizedBaseURL) {
      setErrorKind("validation");
      setError(t("onboarding.provider_setup_base_url_required"));
      return;
    }


    const normalizedDraft: ProviderConnectionDraft = {
      ...draft,
      apiKey: normalizedApiKey,
      baseURL: normalizedBaseURL,
      displayName: draft.displayName.trim(),
      modelID: normalizedModelID,
    };
    busyRef.current = true;
    setBusy(true);
    setScene("verify");
    setError(null);
    setResult(null);
    const ownerGeneration = captureAuthOwnerScopeGeneration();
    void runProviderSetup(normalizedDraft, failureScene, ownerGeneration)
      .catch((setupError: unknown) => {
        if (!isAuthOwnerScopeSupersededError(setupError)) {
          setSetupFailure(
            "persist_unknown",
            t("onboarding.provider_setup_persist_unknown_problem"),
            failureScene,
          );
        }
      })
      .finally(() => {
        if (isAuthOwnerScopeGenerationCurrent(ownerGeneration)) {
          busyRef.current = false;
          setBusy(false);
        }
      });
  };

  const runProviderSetup = async (
    draft: ProviderConnectionDraft,
    failureScene: "credentials" | "custom" | "models",
    ownerGeneration: number,
  ) => {
    assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
    let activeJournal = journal;
    if (activeJournal && activeJournal.providerKey !== draft.providerKey) {
      setSetupFailure(
        "persist_unknown",
        t("onboarding.provider_setup_persist_unknown_problem"),
        failureScene,
      );
      return;
    }
    if (!activeJournal) {
      try {
        activeJournal = await createProviderSetupJournal(ownerScope, draft);
      } catch (setupError) {
        if (isAuthOwnerScopeSupersededError(setupError)) {
          throw setupError;
        }
        setSetupFailure(
          "journal_before_submit",
          t("onboarding.provider_setup_journal_before_problem"),
          failureScene,
        );
        return;
      }
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      if (!activeJournal || !storeJournalBeforeEffect(activeJournal, setJournal)) {
        setSetupFailure(
          "journal_before_submit",
          t("onboarding.provider_setup_journal_before_problem"),
          failureScene,
        );
        return;
      }
    }

    if (activeJournal.stage === "persist") {
      setVerifyPhase(0);
      const persisted = await ensureProviderPersisted(
        activeJournal,
        draft,
        failureScene,
        ownerGeneration,
      );
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      if (!persisted) {
        return;
      }
      activeJournal = persisted;
    }
    if (activeJournal.stage === "model") {
      await loadModelSelection(activeJournal, draft.modelsPath, ownerGeneration);
      return;
    }
    if (activeJournal.stage === "test") {
      setVerifyPhase(1);
      const tested = await ensureProviderTested(
        activeJournal,
        failureScene,
        ownerGeneration,
      );
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      if (!tested) {
        return;
      }
      activeJournal = tested;
    }
    if (activeJournal.stage === "default") {
      setVerifyPhase(2);
      await ensureDefaultSelection(activeJournal, failureScene, ownerGeneration);
    }
  };

  const ensureProviderPersisted = async (
    activeJournal: ProviderSetupJournal,
    draft: ProviderConnectionDraft,
    failureScene: "credentials" | "custom" | "models",
    ownerGeneration: number,
  ): Promise<ProviderSetupJournal | null> => {
    if (activeJournal.outcome === "unknown") {
      return reconcilePersistStage(activeJournal, failureScene, ownerGeneration);
    }
    const inFlight = { ...activeJournal, outcome: "unknown" as const };
    if (!storeJournalBeforeEffect(inFlight, setJournal)) {
      setSetupFailure(
        "journal_before_submit",
        t("onboarding.provider_setup_journal_before_problem"),
        failureScene,
      );
      return null;
    }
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
      if (isAuthOwnerScopeSupersededError(setupError)) {
        throw setupError;
      }
      const failure = projectMutationFailure(
        setupError,
        t("onboarding.provider_setup_persist_unknown_problem"),
      );
      if (failure.effect === "not_applied") {
        const ready = { ...inFlight, outcome: "ready" as const };
        writeProviderSetupJournal(ready);
        setJournal(ready);
        setSetupFailure(
          "persist_not_applied",
          t("onboarding.provider_setup_persist_not_applied_problem"),
          failureScene,
        );
        return null;
      }
      if (failure.effect === "committed") {
        return reconcilePersistStage(
          inFlight,
          failureScene,
          ownerGeneration,
          true,
        );
      }
      return reconcilePersistStage(inFlight, failureScene, ownerGeneration);
    }
    return advanceJournalAfterPersist(inFlight, record, failureScene);
  };

  const reconcilePersistStage = async (
    activeJournal: ProviderSetupJournal,
    failureScene: "credentials" | "custom" | "models",
    ownerGeneration: number,
    commitConfirmed = false,
  ): Promise<ProviderSetupJournal | null> => {
    try {
      const latestProviders = await listProviderConfigsApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      setProviders(latestProviders);
      const outcome = await reconcileProviderPersist(
        activeJournal,
        latestProviders,
        commitConfirmed,
      );
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      if (outcome.kind === "applied") {
        return advanceJournalAfterPersist(activeJournal, outcome.record, failureScene);
      }
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) {
        throw setupError;
      }
      // The exact read is the only recovery evidence; keep the write lock if it is unavailable.
    }
    setJournal(activeJournal);
    setSetupFailure(
      "persist_unknown",
      t("onboarding.provider_setup_persist_unknown_problem"),
      failureScene,
    );
    return null;
  };

  const advanceJournalAfterPersist = (
    activeJournal: ProviderSetupJournal,
    record: ProviderConfigRecord,
    failureScene: "credentials" | "custom" | "models",
  ): ProviderSetupJournal | null => {
    if (!validConfigurationVersion(record.configuration_version)) {
      setSetupFailure(
        "journal_after_save",
        t("onboarding.provider_setup_journal_after_problem"),
        failureScene,
      );
      return null;
    }
    const next: ProviderSetupJournal = {
      ...activeJournal,
      configurationVersion: record.configuration_version,
      outcome: "ready",
      providerDisplayName: record.display_name || activeJournal.providerDisplayName,
      stage: "model",
      testBaselineAt: record.last_test_at?.trim() || null,
    };
    if (!storeJournalBeforeEffect(next, setJournal)) {
      setSetupFailure(
        "journal_after_save",
        t("onboarding.provider_setup_journal_after_problem"),
        failureScene,
      );
      return null;
    }
    return next;
  };

  const loadModelSelection = async (
    activeJournal: ProviderSetupJournal,
    modelsPath: string,
    ownerGeneration: number,
  ) => {
    let failed = false;
    if (modelsPath.trim() && activeJournal.outcome === "ready") {
      const discovering = { ...activeJournal, outcome: "unknown" as const };
      if (!storeJournalBeforeEffect(discovering, setJournal)) {
        setSetupFailure("journal_after_save", t("onboarding.provider_setup_journal_after_problem"), activeJournal.presetKey === "custom" ? "custom" : "credentials");
        return;
      }
      try {
        await fetchProviderModelsApi(activeJournal.providerKey, { expectedVersion: activeJournal.configurationVersion ?? undefined });
      } catch (error) {
        if (isAuthOwnerScopeSupersededError(error)) throw error;
        failed = true;
      }
    }
    assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
    try {
      const latest = await listProviderConfigsApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      setProviders(latest);
      const record = latest.find((item) => item.can_manage && item.provider === activeJournal.providerKey);
      setModelChoices(record?.models ?? []);
    } catch (error) {
      if (isAuthOwnerScopeSupersededError(error)) throw error;
      failed = true;
      setModelChoices([]);
    }
    setSelectionModel(activeJournal.model);
    setModelListFailed(failed);
    setScene("models");
  };

  const submitSelectedModel = async () => {
    if (busyRef.current || !journal || !selectionModel.trim()) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    const generation = captureAuthOwnerScopeGeneration();
    try {
      if (journal.stage === "default" || journal.stage === "test" && journal.outcome === "unknown") {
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
      setProviders(latest);
      const next: ProviderSetupJournal = {
        ...journal, stage: "test", outcome: "ready", model: selectionModel.trim(),
        configurationVersion: record.configuration_version,
        testBaselineAt: record.last_test_at?.trim() || null,
      };
      if (!storeJournalBeforeEffect(next, setJournal)) throw new Error("Journal unavailable");
      setScene("verify");
      setVerifyPhase(1);
      const failureScene = "models";
      const tested = await ensureProviderTested(next, failureScene, generation);
      assertAuthOwnerScopeGenerationCurrent(generation);
      if (tested) {
        setVerifyPhase(2);
        await ensureDefaultSelection(tested, failureScene, generation);
      }
    } catch (error) {
      if (!isAuthOwnerScopeSupersededError(error)) {
        setErrorKind("read");
        setError(t("onboarding.provider_setup_load_failed"));
        setScene("models");
      }
    } finally {
      if (isAuthOwnerScopeGenerationCurrent(generation)) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  const ensureProviderTested = async (
    activeJournal: ProviderSetupJournal,
    failureScene: "credentials" | "custom" | "models",
    ownerGeneration: number,
  ): Promise<ProviderSetupJournal | null> => {
    if (activeJournal.outcome === "unknown") {
      return reconcileTestStage(activeJournal, failureScene, ownerGeneration);
    }
    const inFlight = { ...activeJournal, outcome: "unknown" as const };
    if (!storeJournalBeforeEffect(inFlight, setJournal)) {
      setSetupFailure(
        "journal_after_save",
        t("onboarding.provider_setup_journal_after_problem"),
        failureScene,
      );
      return null;
    }
    try {
      const options = { expectedVersion: activeJournal.configurationVersion ?? undefined };
      const testResult = activeJournal.model
        ? await testProviderModelApi(activeJournal.providerKey, activeJournal.model, options)
        : await testProviderConfigApi(activeJournal.providerKey, options);
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      const testedJournal = {
        ...inFlight,
        configurationVersion: testResult.configuration_version,
        model: testResult.model?.trim() || activeJournal.model,
        testBaselineAt: testResult.tested_at?.trim() || activeJournal.testBaselineAt,
      };
      if (!testResult.success) {
        const ready = { ...testedJournal, outcome: "ready" as const };
        writeProviderSetupJournal(ready);
        setJournal(ready);
        await refreshProvidersWithoutReplacingFailure(ownerGeneration);
        setSetupFailure(
          "test_failed",
          t("onboarding.provider_setup_test_failed_problem"),
          failureScene,
        );
        return null;
      }
      return advanceJournalAfterTest(testedJournal, failureScene);
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) {
        throw setupError;
      }
      const failure = projectMutationFailure(
        setupError,
        t("onboarding.provider_setup_test_unknown_problem"),
      );
      if (failure.effect === "not_applied") {
        await refreshProvidersWithoutReplacingFailure(ownerGeneration);
        const ready = {
          ...inFlight,
          outcome: "ready" as const,
        };
        writeProviderSetupJournal(ready);
        setJournal(ready);
        setSetupFailure(
          "test_not_applied",
          t("onboarding.provider_setup_test_not_applied_problem"),
          failureScene,
        );
        return null;
      }
      return reconcileTestStage(inFlight, failureScene, ownerGeneration);
    }
  };

  const reconcileTestStage = async (
    activeJournal: ProviderSetupJournal,
    failureScene: "credentials" | "custom" | "models",
    ownerGeneration: number,
  ): Promise<ProviderSetupJournal | null> => {
    try {
      const latestProviders = await listProviderConfigsApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      setProviders(latestProviders);
      const outcome = reconcileProviderTest(activeJournal, latestProviders);
      if (outcome.kind === "passed") {
        return advanceJournalAfterTest({
          ...activeJournal,
          configurationVersion: outcome.record.configuration_version,
          testBaselineAt: outcome.record.last_test_at?.trim() || activeJournal.testBaselineAt,
        }, failureScene);
      }
      if (outcome.kind === "failed") {
        const ready = {
          ...activeJournal,
          configurationVersion: outcome.record.configuration_version,
          outcome: "ready" as const,
          testBaselineAt: outcome.record.last_test_at?.trim() || activeJournal.testBaselineAt,
        };
        writeProviderSetupJournal(ready);
        setJournal(ready);
        setSetupFailure(
          "test_failed",
          t("onboarding.provider_setup_test_failed_problem"),
          failureScene,
        );
        return null;
      }
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) {
        throw setupError;
      }
      // Keep the exact test stage locked until a later Provider read can prove it.
    }
    setJournal(activeJournal);
    setSetupFailure(
      "test_unknown",
      t("onboarding.provider_setup_test_unknown_problem"),
      failureScene,
    );
    return null;
  };

  const advanceJournalAfterTest = (
    activeJournal: ProviderSetupJournal,
    failureScene: "credentials" | "custom" | "models",
  ): ProviderSetupJournal | null => {
    if (!activeJournal.model || !validConfigurationVersion(activeJournal.configurationVersion)) {
      setSetupFailure(
        "test_unknown",
        t("onboarding.provider_setup_test_unknown_problem"),
        failureScene,
      );
      return null;
    }
    const next: ProviderSetupJournal = {
      ...activeJournal,
      outcome: "ready",
      stage: "default",
    };
    if (!storeJournalBeforeEffect(next, setJournal)) {
      setSetupFailure(
        "journal_after_save",
        t("onboarding.provider_setup_journal_after_problem"),
        failureScene,
      );
      return null;
    }
    return next;
  };

  const ensureDefaultSelection = async (
    activeJournal: ProviderSetupJournal,
    failureScene: "credentials" | "custom" | "models",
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
      if (isAuthOwnerScopeSupersededError(setupError)) {
        throw setupError;
      }
      setSetupFailure(
        "default_not_applied",
        t("onboarding.provider_setup_default_not_applied_problem"),
        failureScene,
      );
      return;
    }
    if (!validConfigurationVersion(currentPreferences.version)) {
      setSetupFailure(
        "default_not_applied",
        t("onboarding.provider_setup_default_not_applied_problem"),
        failureScene,
      );
      return;
    }
    // 默认选择阶段的 unknown journal 必须携带偏好基线版本，否则恢复层不变量拒绝落盘。
    const inFlight: ProviderSetupJournal = {
      ...activeJournal,
      outcome: "unknown" as const,
      preferencesBaselineVersion: currentPreferences.version,
    };
    if (!storeJournalBeforeEffect(inFlight, setJournal)) {
      setSetupFailure(
        "journal_after_save",
        t("onboarding.provider_setup_journal_after_problem"),
        failureScene,
      );
      return;
    }
    try {
      const savedPreferences = await updateDefaultModelSelections(
        currentPreferences,
        activeJournal.providerKey,
        activeJournal.model,
      );
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      finishProviderSetup(inFlight, savedPreferences);
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) {
        throw setupError;
      }
      const failure = projectMutationFailure(
        setupError,
        t("onboarding.provider_setup_default_unknown_problem"),
      );
      if (failure.effect === "not_applied") {
        const ready = { ...inFlight, outcome: "ready" as const };
        writeProviderSetupJournal(ready);
        setJournal(ready);
        setSetupFailure(
          "default_not_applied",
          t("onboarding.provider_setup_default_not_applied_problem"),
          failureScene,
        );
        return;
      }
      await reconcileDefaultStage(inFlight, failureScene, ownerGeneration);
    }
  };

  const reconcileDefaultStage = async (
    activeJournal: ProviderSetupJournal,
    failureScene: "credentials" | "custom" | "models",
    ownerGeneration: number,
  ) => {
    try {
      const currentPreferences = await getUserPreferencesApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      if (preferencesUseProviderSelection(
        currentPreferences,
        activeJournal.providerKey,
        activeJournal.model,
      )) {
        finishProviderSetup(activeJournal, currentPreferences);
        return;
      }
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) {
        throw setupError;
      }
      // A failed exact preference read cannot release an unknown default-selection stage.
    }
    setJournal(activeJournal);
    setSetupFailure(
      "default_unknown",
      t("onboarding.provider_setup_default_unknown_problem"),
      failureScene,
    );
  };

  const finishProviderSetup = (
    activeJournal: ProviderSetupJournal,
    savedPreferences: Awaited<ReturnType<typeof getUserPreferencesApi>>,
  ) => {
    setUserPreferences(savedPreferences);
    invalidateProviderAvailability();
    const complete = { ...activeJournal, outcome: "ready" as const, stage: "complete" as const };
    writeProviderSetupJournal(complete);
    removeProviderSetupJournal(activeJournal.ownerScope);
    setJournal(null);
    setError(null);
    setResult({
      model: activeJournal.model,
      provider: activeJournal.providerDisplayName,
    });
    setScene("ready");
  };

  const refreshProvidersWithoutReplacingFailure = async (ownerGeneration: number) => {
    try {
      const latest = await listProviderConfigsApi();
      assertAuthOwnerScopeGenerationCurrent(ownerGeneration);
      setProviders(latest);
      return latest;
    } catch (setupError) {
      if (isAuthOwnerScopeSupersededError(setupError)) {
        throw setupError;
      }
      return providers;
    }
  };

  const setSetupFailure = (
    kind: SetupFailureKind,
    message: string,
    failureScene: "credentials" | "custom" | "models",
  ) => {
    setErrorKind(kind);
    setError(message);
    setScene(failureScene);
  };

  const handleSubmit = () => {
    if (!selected) {
      return;
    }
    submitConnection({
      apiFormat: selected.format.api_format,
      apiKey,
      baseURL: usesBuiltinEndpoint ? selected.format.base_url : baseUrl,
      displayName: selected.preset.display_name,
      existingProvider,
      modelID: modelId,
      modelsPath: selected.format.models_path,
      presetKey: selected.preset.preset_key,
      providerKey: existingProvider?.provider ?? selected.preset.preset_key,
    }, "credentials");
  };

  const handleCustomSubmit = () => {
    const displayName = customProviderName.trim();
    if (!displayName) {
      setErrorKind("validation");
      setError(t("onboarding.provider_setup_custom_name_required"));
      return;
    }
    if (!customSetup || !customApiFormat) {
      setErrorKind("validation");
      setError(t("onboarding.provider_setup_custom_format_required"));
      return;
    }
    submitConnection({
      apiFormat: customApiFormat,
      apiKey: customApiKey,
      baseURL: customBaseUrl,
      displayName,
      existingProvider: customExistingProvider,
      modelID: customModelId,
      modelsPath: customSetup.format.models_path,
      presetKey: "custom",
      providerKey: customExistingProvider?.provider ?? customProviderKey,
    }, "custom");
  };

  const handleCCSwitchSynced = async (syncResult: CCSwitchSyncResult) => {
    const selection = syncResult.default_selection;
    if (!selection) {
      throw new Error(t("onboarding.provider_setup_ccswitch_default_failed"));
    }
    await persistDefaultModelSelections({
      model: selection.model,
      provider: selection.provider,
    });
    setResult({
      model: selection.model_display_name || selection.model,
      provider: selection.provider_display_name || selection.provider,
    });
    setScene("ready");
  };

  const close = () => {
    if (!busy) {
      onClose();
    }
  };

  const start = () => {
    if (busy) {
      return;
    }
    onClose();
    onStart?.();
  };

  const persistenceLocked = journal?.stage === "persist"
    && journal.outcome === "unknown";
  const submitLabel = journal?.stage === "default"
    ? t("onboarding.provider_setup_retry_default")
    : journal?.stage === "test"
      ? t("onboarding.provider_setup_retry_test")
      : persistenceLocked
        ? t("onboarding.provider_setup_reconcile_action")
        : t("onboarding.provider_setup_provider_continue");

  return (
    <>
      <UiDialogPortal>
        <UiDialogBackdrop
          layer="tourDialog"
          closeOnBackdrop={!busy}
          labelledBy={DIALOG_TITLE_ID}
          onClose={close}
        >
          <UiDialogShell
            size="lg"
            viewport="compact"
          >
            <UiDialogHeader
              appearance="plain"
              closeLabel={t("common.close")}
              onClose={close}
              title={t("onboarding.provider_setup_title")}
              titleId={DIALOG_TITLE_ID}
            />

            <UiDialogBody className="!min-h-0 !flex-1 !overflow-hidden !p-0">
              <div
                className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden px-5 pt-4 sm:px-6"
                key={scene}
              >
                <JourneyProgress scene={scene} />
                <div
                  className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden animate-in fade-in-0 slide-in-from-bottom-1 duration-(--motion-duration-layout)"
                >
                  {scene === "provider" ? (
                    <ProviderScene
                        error={error}
                        errorKind={errorKind}
                        loading={loading}
                        onContinue={() => {
                          if (selected) {
                            setError(null);
                            setScene("credentials");
                          }
                        }}
                        onCustom={() => {
                          abandonProviderSetupJournal(ownerScope, setJournal);
                          setCustomProviderKey(createCustomProviderKey());
                          setError(null);
                          setScene("custom");
                        }}
                        onImportCCSwitch={() => setCCSwitchOpen(true)}
                        onSelect={selectPreset}
                        onShowAllChange={setShowAllProviders}
                        presets={presets}
                        providers={providers}
                        selectedPresetKey={selectedPresetKey}
                        showAll={showAllProviders}
                        supportsCCSwitch={canImportFromCCSwitch}
                        supportsCustom={customSetups.length > 0}
                    />
                  ) : null}
                  {scene === "credentials" && selected ? (
                    <CredentialsScene
                        apiKey={apiKey}
                        apiKeyRequired={apiKeyRequired}
                        baseUrl={baseUrl}
                        error={error}
                        errorKind={errorKind}
                        existingProvider={existingProvider}
                        locked={persistenceLocked}
                        onApiKeyChange={(value) => {
                          setApiKey(value);
                          markConfigurationEdited();
                        }}
                        onBack={handleBack}
                        onBaseUrlChange={(value) => {
                          setBaseUrl(value);
                          markConfigurationEdited();
                        }}
                        onStartNewIntent={startNewIntent}
                        onSubmit={handleSubmit}
                        setup={selected}
                        submitLabel={submitLabel}
                    />
                  ) : null}
                  {scene === "custom" ? (
                    <CustomProviderScene
                        apiFormat={customApiFormat}
                        apiKey={customApiKey}
                        baseUrl={customBaseUrl}
                        error={error}
                        errorKind={errorKind}
                        existingProvider={customExistingProvider}
                        formats={customSetups}
                        locked={persistenceLocked}
                        onApiFormatChange={(value) => {
                          const nextSetup = customSetups.find(
                            (item) => item.format.api_format === value,
                          );
                          if (nextSetup) {
                            setCustomApiFormat(nextSetup.format.api_format);
                            markConfigurationEdited();
                          }
                        }}
                        onApiKeyChange={(value) => {
                          setCustomApiKey(value);
                          markConfigurationEdited();
                        }}
                        onBack={handleBack}
                        onBaseUrlChange={(value) => {
                          setCustomBaseUrl(value);
                          markConfigurationEdited();
                        }}
                        onNameChange={(value) => {
                          setCustomProviderName(value);
                          markConfigurationEdited();
                        }}
                        onStartNewIntent={startNewIntent}
                        onSubmit={handleCustomSubmit}
                        providerName={customProviderName}
                        submitLabel={submitLabel}
                    />
                  ) : null}
                  {scene === "models" ? (
                    <ProviderSetupModelScene
                      models={modelChoices} value={selectionModel} onChange={setSelectionModel}
                      busy={busy} failed={modelListFailed}
                      locked={journal?.stage === "default" || journal?.stage === "test" && journal.outcome === "unknown"}
                      onSubmit={() => { void submitSelectedModel(); }}
                    >
                      {error ? <ProviderSetupFailure kind={errorKind} /> : null}
                    </ProviderSetupModelScene>
                  ) : null}
                  {scene === "verify" ? <VerifyScene phase={verifyPhase} /> : null}
                  {scene === "ready" && result ? (
                    <ReadyScene
                      onStart={start}
                      result={result}
                    />
                  ) : null}
                </div>
              </div>
            </UiDialogBody>
          </UiDialogShell>
        </UiDialogBackdrop>
      </UiDialogPortal>
      {canImportFromCCSwitch ? (
        <ProviderCCSwitchDialog
          isOpen={ccSwitchOpen}
          onClose={() => setCCSwitchOpen(false)}
          onSynced={handleCCSwitchSynced}
          requireDefault
        />
      ) : null}
    </>
  );
}
