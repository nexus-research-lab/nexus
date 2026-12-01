/**
 * INPUT: 向导阶段、Provider 预设/配置、owner 作用域、写前 journal 与默认偏好。
 * OUTPUT: 向导阶段/失败类型契约、可见预设与阶段投影、写前 journal 的创建/恢复/放弃、默认模型选择与偏好持久化。
 * POS: Provider 初始化向导的纯流程与持久化辅助；不持有 React 状态，journal 不保存密钥、Base URL、请求正文或 HTTP 身份。
 */

import type { Dispatch, SetStateAction } from "react";

import { setUserPreferences } from "@/config/runtime-options";
import { invalidateProviderAvailability } from "@/hooks/capability/use-provider-availability";
import { getUserPreferencesApi, updateUserPreferencesApi } from "@/lib/api/settings/preferences-api";
import type {
  ProviderApiFormat,
  ProviderConfigRecord,
  UpdateProviderConfigPayload,
} from "@/types/capability/provider";
import type { UserPreferences } from "@/types/settings/preferences";

import type { ProviderSetupPreset } from "./provider-setup-model";
import {
  fingerprintProviderSetup,
  removeProviderSetupJournal,
  writeProviderSetupJournal,
  type ProviderSetupJournal,
} from "./provider-setup-recovery";

export type SetupScene = "provider" | "credentials" | "custom" | "models" | "verify" | "ready";

export type JourneyPhase = "connect" | "discover" | "models" | "start";

export type SetupFailureKind =
  | "default_not_applied"
  | "default_unknown"
  | "journal_after_save"
  | "journal_before_submit"
  | "persist_not_applied"
  | "persist_unknown"
  | "read"
  | "test_failed"
  | "test_not_applied"
  | "test_unknown"
  | "validation";

export interface SetupResult {
  model: string;
  provider: string;
}

export interface ProviderConnectionDraft {
  apiFormat: ProviderApiFormat;
  apiKey: string;
  baseURL: string;
  displayName: string;
  existingProvider: ProviderConfigRecord | null;
  modelID: string;
  modelsPath: string;
  presetKey: string;
  providerKey: string;
}

export const FEATURED_PROVIDER_COUNT = 4;

export function resolveJourneyPhase(scene: SetupScene): JourneyPhase {
  if (scene === "models" || scene === "verify") return "models";
  if (scene === "ready") {
    return "start";
  }
  if (scene === "credentials" || scene === "custom") {
    return "discover";
  }
  return "connect";
}

export function resolveVisiblePresets(
  presets: ProviderSetupPreset[],
  selectedPresetKey: string,
  showAll: boolean,
): ProviderSetupPreset[] {
  if (showAll || presets.length <= FEATURED_PROVIDER_COUNT) {
    return presets;
  }
  const featured = presets.slice(0, FEATURED_PROVIDER_COUNT);
  const selected = presets.find((item) => item.preset.preset_key === selectedPresetKey);
  if (!selected || featured.some((item) => item.preset.preset_key === selectedPresetKey)) {
    return featured;
  }
  return [...featured.slice(0, FEATURED_PROVIDER_COUNT - 1), selected];
}

export async function createProviderSetupJournal(
  ownerScope: string | null,
  draft: ProviderConnectionDraft,
): Promise<ProviderSetupJournal | null> {
  const normalizedOwnerScope = ownerScope?.trim() ?? "";
  const baselineConfigurationVersion = draft.existingProvider?.configuration_version ?? null;
  if (
    !normalizedOwnerScope
    || draft.existingProvider && !validConfigurationVersion(baselineConfigurationVersion)
  ) {
    return null;
  }
  const configurationFingerprint = await fingerprintProviderSetup({
    apiFormat: draft.apiFormat,
    baseURL: draft.baseURL,
    displayName: draft.displayName,
    enabled: true,
    modelsPath: draft.modelsPath,
    presetKey: draft.presetKey,
    providerKind: "llm",
  });
  return {
    apiFormat: draft.apiFormat,
    baselineConfigurationVersion,
    configurationFingerprint,
    configurationVersion: null,
    credentialMode: draft.apiKey ? "replace" : "preserve",
    model: draft.modelID,
    outcome: "ready",
    ownerScope: normalizedOwnerScope,
    preferencesBaselineVersion: null,
    presetKey: draft.presetKey,
    providerDisplayName: draft.displayName,
    providerKey: draft.providerKey,
    providerWasExisting: Boolean(draft.existingProvider),
    stage: "persist",
    testBaselineAt: draft.existingProvider?.last_test_at?.trim() || null,
    version: 1,
  };
}

export function providerSetupPayload(
  draft: ProviderConnectionDraft,
): UpdateProviderConfigPayload {
  return {
    api_format: draft.apiFormat,
    base_url: draft.baseURL,
    display_name: draft.displayName,
    enabled: true,
    models_path: draft.modelsPath,
    preset_key: draft.presetKey,
    provider_kind: "llm",
    ...(draft.apiKey ? { auth_token: draft.apiKey } : {}),
  };
}

export function storeJournalBeforeEffect(
  next: ProviderSetupJournal,
  setJournal: Dispatch<SetStateAction<ProviderSetupJournal | null>>,
): boolean {
  if (!writeProviderSetupJournal(next)) {
    return false;
  }
  setJournal(next);
  return true;
}

export function abandonProviderSetupJournal(
  ownerScope: string | null,
  setJournal: Dispatch<SetStateAction<ProviderSetupJournal | null>>,
): void {
  if (ownerScope) {
    removeProviderSetupJournal(ownerScope);
  }
  setJournal(null);
}

export function validConfigurationVersion(value: unknown): value is number {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value > 0;
}

export function restoreProviderSetupJournal({
  journal,
  providers,
  setBaseUrl,
  setCustomBaseUrl,
  setCustomModelId,
  setCustomProviderName,
  setModelId,
  setScene,
  setSelectedPresetKey,
}: {
  journal: ProviderSetupJournal;
  providers: readonly ProviderConfigRecord[];
  setBaseUrl: Dispatch<SetStateAction<string>>;
  setCustomBaseUrl: Dispatch<SetStateAction<string>>;
  setCustomModelId: Dispatch<SetStateAction<string>>;
  setCustomProviderName: Dispatch<SetStateAction<string>>;
  setModelId: Dispatch<SetStateAction<string>>;
  setScene: Dispatch<SetStateAction<SetupScene>>;
  setSelectedPresetKey: Dispatch<SetStateAction<string>>;
}): void {
  const record = providers.find((item) => (
    item.can_manage && item.provider === journal.providerKey
  )) ?? null;
  const model = journal.model || defaultModelID(record);
  if (journal.presetKey === "custom") {
    setCustomProviderName(record?.display_name || journal.providerDisplayName);
    setCustomBaseUrl(record?.base_url || "");
    setCustomModelId(model);
    setScene("custom");
    return;
  }
  setSelectedPresetKey(journal.presetKey);
  setBaseUrl(record?.base_url || "");
  setModelId(model);
  setScene("credentials");
}

export function failureKindForUnknownStage(
  stage: ProviderSetupJournal["stage"],
): SetupFailureKind {
  if (stage === "persist") {
    return "persist_unknown";
  }
  if (stage === "test") {
    return "test_unknown";
  }
  return "default_unknown";
}

export function failureMessageKeyForUnknownStage(
  stage: ProviderSetupJournal["stage"],
): "onboarding.provider_setup_default_unknown_problem"
  | "onboarding.provider_setup_persist_unknown_problem"
  | "onboarding.provider_setup_test_unknown_problem" {
  if (stage === "persist") {
    return "onboarding.provider_setup_persist_unknown_problem";
  }
  if (stage === "test") {
    return "onboarding.provider_setup_test_unknown_problem";
  }
  return "onboarding.provider_setup_default_unknown_problem";
}

export function defaultModelID(provider: ProviderConfigRecord | null): string {
  return provider?.models.find((model) => model.is_default)?.model_id
    ?? provider?.models.find((model) => model.enabled)?.model_id
    ?? "";
}

export function selectInitialCustomAPIFormat(
  setups: readonly ProviderSetupPreset[],
): ProviderApiFormat | "" {
  return setups.find(
    (setup) => setup.format.api_format === "chat_completions",
  )?.format.api_format
    ?? setups[0]?.format.api_format
    ?? "";
}

export function customAPIFormatLabel(apiFormat: ProviderApiFormat): string {
  switch (apiFormat) {
    case "chat_completions":
      return "OpenAI Chat";
    case "responses":
      return "OpenAI Responses";
    case "anthropic_messages":
      return "Anthropic Messages";
    default:
      return apiFormat;
  }
}

export function createCustomProviderKey(): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `custom-${timestamp}-${random}`;
}

export async function persistDefaultModelSelections({
  model,
  provider,
}: {
  model: string;
  provider: string;
}): Promise<void> {
  const currentPreferences = await getUserPreferencesApi();
  const savedPreferences = await updateDefaultModelSelections(
    currentPreferences,
    provider,
    model,
  );
  setUserPreferences(savedPreferences);
  invalidateProviderAvailability();
}

export async function updateDefaultModelSelections(
  currentPreferences: UserPreferences,
  provider: string,
  model: string,
): Promise<UserPreferences> {
  if (!validConfigurationVersion(currentPreferences.version)) {
    throw new Error("Preferences version is unavailable");
  }
  return updateUserPreferencesApi({
    default_agent_options: {
      ...currentPreferences.default_agent_options,
      model,
      provider,
    },
    default_background_model_selection: { model, provider },
  }, { expectedVersion: currentPreferences.version });
}
