/**
 * INPUT: Auth owner scope, exact Provider key/version, non-secret setup stage facts and later authoritative reads.
 * OUTPUT: Owner-scoped durable stage journal plus conservative Provider/test/default reconciliation results.
 * POS: Provider setup recovery boundary; it never stores credentials, request bodies, Base URLs or transport IDs.
 */

import {
  isValidConfigurationVersion,
  SUPPORTED_AGENT_API_FORMATS,
} from "@/entities/provider/provider-core";
import type { ProviderApiFormat, ProviderConfigRecord } from "@/types/capability/provider";
import type { UserPreferences } from "@/types/settings/preferences";

const PROVIDER_SETUP_JOURNAL_PREFIX = "nexus.provider_setup.journal.v1";
const MAX_JOURNAL_STRING_LENGTH = 512;
const VALID_STAGES = new Set(["complete", "default", "model", "persist", "test"]);
const JOURNAL_FIELDS = new Set([
  "apiFormat", "baselineConfigurationVersion", "configurationFingerprint", "configurationVersion",
  "credentialMode", "model", "outcome", "ownerScope", "preferencesBaselineVersion",
  "presetKey", "providerDisplayName", "providerKey", "providerWasExisting",
  "stage", "testBaselineAt", "version",
]);

export type ProviderSetupJournalStage = "complete" | "default" | "model" | "persist" | "test";

export interface ProviderSetupJournal {
  apiFormat: ProviderApiFormat;
  baselineConfigurationVersion: number | null;
  configurationFingerprint: string;
  configurationVersion: number | null;
  credentialMode: "preserve" | "replace";
  model: string;
  outcome: "ready" | "unknown";
  ownerScope: string;
  preferencesBaselineVersion: number | null;
  presetKey: string;
  providerDisplayName: string;
  providerKey: string;
  providerWasExisting: boolean;
  stage: ProviderSetupJournalStage;
  testBaselineAt: string | null;
  version: 1;
}

export interface ProviderSetupFingerprintInput {
  apiFormat: ProviderApiFormat;
  baseURL: string;
  displayName: string;
  enabled: boolean;
  modelsPath: string;
  presetKey: string;
  providerKind: "llm";
}

export type ProviderSetupJournalRead =
  | { journal: ProviderSetupJournal | null; status: "available" }
  | { journal: null; status: "unavailable" };

export type ProviderPersistReconciliation =
  | { kind: "applied"; record: ProviderConfigRecord }
  | { kind: "unproven"; record: ProviderConfigRecord | null };

export type ProviderTestReconciliation =
  | { kind: "failed"; record: ProviderConfigRecord }
  | { kind: "passed"; record: ProviderConfigRecord }
  | { kind: "unproven"; record: ProviderConfigRecord | null };

function getJournalSlot(ownerScope: string): { key: string; storage: Storage } | null {
  const normalized = ownerScope.trim();
  if (typeof window === "undefined" || !normalized || normalized.length > MAX_JOURNAL_STRING_LENGTH) {
    return null;
  }
  try {
    return {
      key: `${PROVIDER_SETUP_JOURNAL_PREFIX}:${normalized.length}:${normalized}`,
      storage: window.localStorage,
    };
  } catch {
    return null;
  }
}

export function readProviderSetupJournal(ownerScope: string): ProviderSetupJournalRead {
  const slot = getJournalSlot(ownerScope);
  if (!slot) return { journal: null, status: "unavailable" };
  try {
    const raw = slot.storage.getItem(slot.key);
    if (!raw) return { journal: null, status: "available" };
    const journal = sanitizeJournal(JSON.parse(raw), ownerScope);
    if (!journal || journal.stage === "complete") {
      slot.storage.removeItem(slot.key);
      return { journal: null, status: "available" };
    }
    return { journal, status: "available" };
  } catch {
    try {
      slot.storage.removeItem(slot.key);
      return { journal: null, status: "available" };
    } catch {
      return { journal: null, status: "unavailable" };
    }
  }
}

/** The write is verified before any next-stage side effect is allowed. */
export function writeProviderSetupJournal(journal: ProviderSetupJournal): boolean {
  const slot = getJournalSlot(journal.ownerScope);
  const sanitized = sanitizeJournal(journal, journal.ownerScope);
  if (!slot || !sanitized) return false;
  try {
    const serialized = JSON.stringify(sanitized);
    slot.storage.setItem(slot.key, serialized);
    return slot.storage.getItem(slot.key) === serialized;
  } catch {
    return false;
  }
}

export function removeProviderSetupJournal(ownerScope: string): boolean {
  const slot = getJournalSlot(ownerScope);
  if (!slot) return false;
  try {
    slot.storage.removeItem(slot.key);
    return slot.storage.getItem(slot.key) === null;
  } catch {
    return false;
  }
}

export async function fingerprintProviderSetup(input: ProviderSetupFingerprintInput): Promise<string> {
  if (typeof crypto === "undefined" || !crypto.subtle || typeof TextEncoder === "undefined") {
    throw new Error("Provider setup fingerprint is unavailable");
  }
  const canonical = JSON.stringify({
    api_format: input.apiFormat.trim(),
    base_url: input.baseURL.trim(),
    display_name: input.displayName.trim(),
    enabled: input.enabled,
    models_path: input.modelsPath.trim(),
    preset_key: input.presetKey.trim(),
    provider_kind: input.providerKind,
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

function findExactProvider(providers: readonly ProviderConfigRecord[], providerKey: string): ProviderConfigRecord | null {
  return providers.find((record) => record.can_manage && record.provider === providerKey) ?? null;
}

export async function reconcileProviderPersist(
  journal: ProviderSetupJournal,
  providers: readonly ProviderConfigRecord[],
  commitConfirmed = false,
): Promise<ProviderPersistReconciliation> {
  const record = findExactProvider(providers, journal.providerKey);
  if (!record) return { kind: "unproven", record: null };
  const expectedVersion = journal.providerWasExisting
    ? journal.baselineConfigurationVersion === null ? null : journal.baselineConfigurationVersion + 1
    : 1;
  if (expectedVersion === null || record.configuration_version !== expectedVersion) {
    return { kind: "unproven", record };
  }
  const fingerprint = await fingerprintProviderSetup({
    apiFormat: record.api_format,
    baseURL: record.base_url,
    displayName: record.display_name,
    enabled: record.enabled,
    modelsPath: record.models_path,
    presetKey: record.preset_key,
    providerKind: "llm",
  });
  const credentialCanBeProven = !journal.providerWasExisting
    || journal.credentialMode === "preserve"
    || commitConfirmed;
  return credentialCanBeProven && fingerprint === journal.configurationFingerprint
    ? { kind: "applied", record }
    : { kind: "unproven", record };
}

export function reconcileProviderTest(
  journal: ProviderSetupJournal,
  providers: readonly ProviderConfigRecord[],
): ProviderTestReconciliation {
  const record = findExactProvider(providers, journal.providerKey);
  const testedVersion = journal.configurationVersion;
  const currentTestAt = record?.last_test_at?.trim() ?? "";
  if (
    !record
    || testedVersion === null
    || record.configuration_version !== testedVersion + 1
    || !currentTestAt
    || currentTestAt === (journal.testBaselineAt?.trim() ?? "")
  ) {
    return { kind: "unproven", record };
  }
  if (record.last_test_status === "success") {
    const model = journal.model.trim();
    const modelReady = model
      ? record.models.some((item) => item.model_id === model && item.enabled)
      : record.models.some((item) => item.enabled);
    return modelReady ? { kind: "passed", record } : { kind: "unproven", record };
  }
  return record.last_test_status === "failed"
    ? { kind: "failed", record }
    : { kind: "unproven", record };
}

export function preferencesUseProviderSelection(
  preferences: UserPreferences,
  provider: string,
  model: string,
): boolean {
  const matches = (selection: { provider?: string; model?: string } | undefined) => (
    selection?.provider?.trim() === provider.trim() && selection?.model?.trim() === model.trim()
  );
  return matches(preferences.default_agent_options) && matches(preferences.default_background_model_selection);
}

function validString(value: unknown, allowEmpty = false): value is string {
  return typeof value === "string" && value.length <= MAX_JOURNAL_STRING_LENGTH && (allowEmpty || value.trim().length > 0);
}

function validOptionalVersion(value: unknown): value is number | null {
  return value === null || isValidConfigurationVersion(value);
}

function sanitizeJournal(value: unknown, ownerScope: string): ProviderSetupJournal | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const j = value as Partial<ProviderSetupJournal>;
  const valid = Object.keys(value).every((key) => JOURNAL_FIELDS.has(key))
    && j.version === 1
    && j.ownerScope === ownerScope
    && validString(j.ownerScope)
    && validString(j.providerKey)
    && validString(j.presetKey)
    && validString(j.providerDisplayName)
    && validString(j.model, true)
    && typeof j.configurationFingerprint === "string" && /^[a-f0-9]{64}$/.test(j.configurationFingerprint)
    && typeof j.apiFormat === "string" && SUPPORTED_AGENT_API_FORMATS.has(j.apiFormat as ProviderApiFormat)
    && typeof j.providerWasExisting === "boolean"
    && (j.credentialMode === "preserve" || j.credentialMode === "replace")
    && (j.outcome === "ready" || j.outcome === "unknown")
    && typeof j.stage === "string" && VALID_STAGES.has(j.stage)
    && (j.testBaselineAt === null || (typeof j.testBaselineAt === "string" && j.testBaselineAt.length > 0 && j.testBaselineAt.length <= MAX_JOURNAL_STRING_LENGTH))
    && validOptionalVersion(j.baselineConfigurationVersion)
    && validOptionalVersion(j.configurationVersion)
    && validOptionalVersion(j.preferencesBaselineVersion)
    && validJournalStageState(j);
  return valid ? { ...(j as ProviderSetupJournal), version: 1 } : null;
}

function validJournalStageState(j: Partial<ProviderSetupJournal>): boolean {
  if (j.providerWasExisting) {
    if (!isValidConfigurationVersion(j.baselineConfigurationVersion)) return false;
  } else if (j.baselineConfigurationVersion !== null || j.credentialMode !== "replace") {
    return false;
  }
  if (j.stage === "persist") {
    return j.configurationVersion === null && j.preferencesBaselineVersion === null;
  }
  if (j.configurationVersion === null) return false;
  if (j.stage === "test" && j.preferencesBaselineVersion !== null) return false;
  if (j.stage === "default" && j.outcome === "unknown" && j.preferencesBaselineVersion === null) return false;
  return j.stage === "model" || j.stage === "test" || Boolean(j.model?.trim());
}
