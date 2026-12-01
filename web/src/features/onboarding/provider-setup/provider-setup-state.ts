/**
 * INPUT: 向导打开/目录读取结果、用户编辑、阶段事务的进度与失败事件。
 * OUTPUT: Provider 初始化向导的单一状态、合法转移（reducer）与只读派生选择器。
 * POS: 向导状态机的唯一所有者；纯函数，不发请求、不读写 journal 存储，副作用与阶段事务留在 provider-setup-dialog。
 */
import type { ProviderApiFormat, ProviderConfigRecord } from "@/types/capability/provider";

import {
  FEATURED_PROVIDER_COUNT,
  defaultModelID,
  failureKindForUnknownStage,
  selectInitialCustomAPIFormat,
  type SetupFailureKind,
  type SetupResult,
  type SetupScene,
} from "./provider-setup-flow";
import {
  findManageablePresetProvider,
  selectInitialProviderSetupPreset,
  type ProviderSetupPreset,
} from "./provider-setup-model";
import type { ProviderSetupJournal } from "./provider-setup-recovery";

export type ProviderSetupFailureScene = "credentials" | "custom" | "models";

export interface ProviderSetupFailureState {
  kind: SetupFailureKind;
  message: string;
}

export interface ProviderSetupCredentialsDraft {
  apiKey: string;
  baseUrl: string;
  modelId: string;
}

export interface ProviderSetupCustomDraft {
  apiFormat: ProviderApiFormat | "";
  apiKey: string;
  baseUrl: string;
  modelId: string;
  providerKey: string;
  providerName: string;
}

export interface ProviderSetupState {
  busy: boolean;
  ccSwitchOpen: boolean;
  credentials: ProviderSetupCredentialsDraft;
  custom: ProviderSetupCustomDraft;
  customSetups: ProviderSetupPreset[];
  failure: ProviderSetupFailureState | null;
  journal: ProviderSetupJournal | null;
  loading: boolean;
  modelChoices: ProviderConfigRecord["models"];
  modelListFailed: boolean;
  presets: ProviderSetupPreset[];
  providers: ProviderConfigRecord[];
  result: SetupResult | null;
  scene: SetupScene;
  selectedPresetKey: string;
  selectionModel: string;
  showAllProviders: boolean;
  verifyPhase: number;
}

export type ProviderSetupAction =
  | { type: "opened"; customProviderKey: string; journal: ProviderSetupJournal | null }
  | {
      type: "catalogLoaded";
      customSetups: ProviderSetupPreset[];
      journal: ProviderSetupJournal | null;
      presets: ProviderSetupPreset[];
      providers: ProviderConfigRecord[];
      /** 已本地化的 unknown 阶段提示；只在恢复 persist 阶段且结果未知时使用。 */
      unknownStageMessage: string;
    }
  | { type: "catalogFailed"; message: string }
  | { type: "catalogSettled" }
  | { type: "presetSelected"; preset: ProviderSetupPreset }
  | { type: "credentialsEdited"; field: keyof ProviderSetupCredentialsDraft; value: string }
  | { type: "customEdited"; field: Exclude<keyof ProviderSetupCustomDraft, "providerKey">; value: string }
  | { type: "customStarted"; customProviderKey: string }
  | { type: "newIntentStarted"; customProviderKey: string }
  | { type: "configurationEdited" }
  | { type: "credentialsOpened" }
  | { type: "returnedToProviders" }
  | { type: "failureCleared" }
  | { type: "validationFailed"; message: string }
  | { type: "failed"; kind: SetupFailureKind; message: string; scene: ProviderSetupFailureScene }
  | { type: "connectionStarted" }
  | { type: "selectionStarted" }
  | { type: "busySettled" }
  | { type: "verifyPhaseChanged"; phase: number }
  | { type: "verifyStarted"; phase: number }
  | { type: "providersRefreshed"; providers: ProviderConfigRecord[] }
  | { type: "journalChanged"; journal: ProviderSetupJournal | null }
  | {
      type: "modelsLoaded";
      choices: ProviderConfigRecord["models"];
      failed: boolean;
      selectionModel: string;
    }
  | { type: "selectionModelChanged"; model: string }
  | { type: "completed"; result: SetupResult }
  | { type: "ccSwitchSynced"; result: SetupResult }
  | { type: "ccSwitchOpenChanged"; open: boolean }
  | { type: "showAllProvidersChanged"; showAll: boolean };

const EMPTY_CREDENTIALS: ProviderSetupCredentialsDraft = {
  apiKey: "",
  baseUrl: "",
  modelId: "",
};

export function createProviderSetupState(): ProviderSetupState {
  return {
    busy: false,
    ccSwitchOpen: false,
    credentials: EMPTY_CREDENTIALS,
    custom: {
      apiFormat: "",
      apiKey: "",
      baseUrl: "",
      modelId: "",
      providerKey: "",
      providerName: "",
    },
    customSetups: [],
    failure: null,
    journal: null,
    loading: false,
    modelChoices: [],
    modelListFailed: false,
    presets: [],
    providers: [],
    result: null,
    scene: "provider",
    selectedPresetKey: "",
    selectionModel: "",
    showAllProviders: false,
    verifyPhase: 0,
  };
}

export function providerSetupReducer(
  state: ProviderSetupState,
  action: ProviderSetupAction,
): ProviderSetupState {
  switch (action.type) {
    case "opened": {
      // 每次打开都从目录场景重新开始；目录、预设、Provider 列表与上次选择保留到新读取落地。
      const base = createProviderSetupState();
      return {
        ...base,
        custom: {
          ...base.custom,
          providerKey: action.journal?.providerKey ?? action.customProviderKey,
        },
        customSetups: state.customSetups,
        journal: action.journal,
        loading: true,
        presets: state.presets,
        providers: state.providers,
        selectedPresetKey: state.selectedPresetKey,
        selectionModel: action.journal?.model ?? "",
        verifyPhase: state.verifyPhase,
      };
    }
    case "catalogLoaded":
      return applyCatalog(state, action);
    case "catalogFailed":
      return { ...state, failure: { kind: "read", message: action.message } };
    case "catalogSettled":
      return { ...state, loading: false };
    case "presetSelected": {
      const configured = findManageablePresetProvider(
        state.providers,
        action.preset.preset.preset_key,
      );
      return {
        ...state,
        credentials: {
          apiKey: "",
          baseUrl: configured?.base_url && action.preset.preset.endpoint_mode !== "fixed"
            ? configured.base_url
            : action.preset.format.base_url,
          modelId: defaultModelID(configured),
        },
        failure: null,
        journal: null,
        result: null,
        selectedPresetKey: action.preset.preset.preset_key,
      };
    }
    case "credentialsEdited":
      return {
        ...state,
        credentials: { ...state.credentials, [action.field]: action.value },
      };
    case "customEdited":
      return {
        ...state,
        custom: { ...state.custom, [action.field]: action.value },
      };
    case "customStarted":
    case "newIntentStarted":
      return {
        ...state,
        custom: { ...state.custom, providerKey: action.customProviderKey },
        failure: null,
        journal: null,
        scene: action.type === "customStarted" ? "custom" : "provider",
      };
    case "configurationEdited":
      // 已编辑的草稿不再对应旧恢复记录；调用方负责在 persist 结果未知时拒绝该事件。
      return { ...state, failure: null, journal: null };
    case "credentialsOpened":
      return { ...state, failure: null, scene: "credentials" };
    case "returnedToProviders":
      return { ...state, failure: null, journal: null, scene: "provider" };
    case "failureCleared":
      return { ...state, failure: null };
    case "validationFailed":
      return { ...state, failure: { kind: "validation", message: action.message } };
    case "failed":
      return {
        ...state,
        failure: { kind: action.kind, message: action.message },
        scene: action.scene,
      };
    case "connectionStarted":
      return { ...state, busy: true, failure: null, result: null, scene: "verify" };
    case "selectionStarted":
      return { ...state, busy: true, failure: null };
    case "busySettled":
      return { ...state, busy: false };
    case "verifyPhaseChanged":
      return { ...state, verifyPhase: action.phase };
    case "verifyStarted":
      return { ...state, scene: "verify", verifyPhase: action.phase };
    case "providersRefreshed":
      return { ...state, providers: action.providers };
    case "journalChanged":
      return { ...state, journal: action.journal };
    case "modelsLoaded":
      return {
        ...state,
        modelChoices: action.choices,
        modelListFailed: action.failed,
        scene: "models",
        selectionModel: action.selectionModel,
      };
    case "selectionModelChanged":
      return { ...state, selectionModel: action.model };
    case "completed":
      return {
        ...state,
        failure: null,
        journal: null,
        result: action.result,
        scene: "ready",
      };
    case "ccSwitchSynced":
      return { ...state, result: action.result, scene: "ready" };
    case "ccSwitchOpenChanged":
      return { ...state, ccSwitchOpen: action.open };
    case "showAllProvidersChanged":
      return { ...state, showAllProviders: action.showAll };
  }
}

function applyCatalog(
  state: ProviderSetupState,
  action: Extract<ProviderSetupAction, { type: "catalogLoaded" }>,
): ProviderSetupState {
  const { customSetups, journal, presets, providers } = action;
  const loaded: ProviderSetupState = {
    ...state,
    custom: {
      ...state.custom,
      apiFormat: journal?.apiFormat ?? selectInitialCustomAPIFormat(customSetups),
    },
    customSetups,
    presets,
    providers,
  };
  if (journal && journal.stage !== "persist") {
    // 已越过保存阶段：直接回到模型选择，由用户确认后再继续测试/默认选择。
    return {
      ...loaded,
      modelChoices: providers.find((item) => (
        item.can_manage && item.provider === journal.providerKey
      ))?.models ?? [],
      scene: "models",
    };
  }
  if (journal) {
    const restored = restoreJournalDraft(loaded, journal);
    return journal.outcome === "unknown"
      ? {
          ...restored,
          failure: {
            kind: failureKindForUnknownStage(journal.stage),
            message: action.unknownStageMessage,
          },
        }
      : restored;
  }
  // 优先接续用户已经开始配置的供应商，避免每次都退回目录第一项。
  const first = selectInitialProviderSetupPreset(presets, providers);
  if (!first) {
    return { ...loaded, selectedPresetKey: "" };
  }
  const firstIndex = presets.findIndex(
    (item) => item.preset.preset_key === first.preset.preset_key,
  );
  const configured = findManageablePresetProvider(providers, first.preset.preset_key);
  return {
    ...loaded,
    credentials: {
      ...loaded.credentials,
      baseUrl: configured?.base_url && first.preset.endpoint_mode !== "fixed"
        ? configured.base_url
        : first.format.base_url,
      modelId: defaultModelID(configured),
    },
    selectedPresetKey: first.preset.preset_key,
    showAllProviders: firstIndex >= FEATURED_PROVIDER_COUNT,
  };
}

/** persist 阶段的恢复记录只还原非敏感草稿；密钥永远需要用户重新输入。 */
function restoreJournalDraft(
  state: ProviderSetupState,
  journal: ProviderSetupJournal,
): ProviderSetupState {
  const record = state.providers.find((item) => (
    item.can_manage && item.provider === journal.providerKey
  )) ?? null;
  const model = journal.model || defaultModelID(record);
  if (journal.presetKey === "custom") {
    return {
      ...state,
      custom: {
        ...state.custom,
        baseUrl: record?.base_url || "",
        modelId: model,
        providerName: record?.display_name || journal.providerDisplayName,
      },
      scene: "custom",
    };
  }
  return {
    ...state,
    credentials: {
      ...state.credentials,
      baseUrl: record?.base_url || "",
      modelId: model,
    },
    scene: "credentials",
    selectedPresetKey: journal.presetKey,
  };
}

export interface ProviderSetupSelection {
  apiKeyRequired: boolean;
  customExistingProvider: ProviderConfigRecord | null;
  customSetup: ProviderSetupPreset | null;
  existingProvider: ProviderConfigRecord | null;
  modelSelectionLocked: boolean;
  persistenceLocked: boolean;
  selected: ProviderSetupPreset | null;
  submitLabelKey:
    | "onboarding.provider_setup_provider_continue"
    | "onboarding.provider_setup_reconcile_action"
    | "onboarding.provider_setup_retry_default"
    | "onboarding.provider_setup_retry_test";
  usesBuiltinEndpoint: boolean;
}

export function selectProviderSetup(state: ProviderSetupState): ProviderSetupSelection {
  const selected = state.presets.find(
    (item) => item.preset.preset_key === state.selectedPresetKey,
  ) ?? null;
  const existingProvider = selected
    ? findManageablePresetProvider(state.providers, selected.preset.preset_key)
    : null;
  const { journal } = state;
  const persistenceLocked = journal?.stage === "persist" && journal.outcome === "unknown";
  return {
    apiKeyRequired: !existingProvider?.auth_token_masked?.trim(),
    customExistingProvider: state.providers.find((provider) => (
      provider.can_manage
      && provider.provider === state.custom.providerKey
      && provider.preset_key === "custom"
    )) ?? null,
    customSetup: state.customSetups.find(
      (item) => item.format.api_format === state.custom.apiFormat,
    ) ?? null,
    existingProvider,
    modelSelectionLocked: journal?.stage === "default"
      || (journal?.stage === "test" && journal.outcome === "unknown"),
    persistenceLocked,
    selected,
    submitLabelKey: journal?.stage === "default"
      ? "onboarding.provider_setup_retry_default"
      : journal?.stage === "test"
        ? "onboarding.provider_setup_retry_test"
        : persistenceLocked
          ? "onboarding.provider_setup_reconcile_action"
          : "onboarding.provider_setup_provider_continue",
    usesBuiltinEndpoint: selected?.preset.endpoint_mode === "fixed",
  };
}
