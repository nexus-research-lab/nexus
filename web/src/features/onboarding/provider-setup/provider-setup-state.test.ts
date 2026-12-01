// INPUT: Provider 预设/配置 fixture、写前 journal 与向导事件序列。
// OUTPUT: reducer 转移与派生选择器的行为证据。
// POS: Provider 初始化向导状态机的纯单元回归；不渲染视图、不发请求。
import { describe, expect, it } from "vitest";

import type { ProviderConfigRecord } from "@/types/capability/provider";

import type { ProviderSetupPreset } from "./provider-setup-model";
import type { ProviderSetupJournal } from "./provider-setup-recovery";
import {
  createProviderSetupState,
  providerSetupReducer,
  selectProviderSetup,
  type ProviderSetupAction,
  type ProviderSetupState,
} from "./provider-setup-state";

function preset(key: string, endpointMode: "fixed" | "custom" = "fixed"): ProviderSetupPreset {
  return {
    format: { api_format: "anthropic_messages", base_url: `https://${key}.example`, models_path: "/models" },
    preset: { display_name: key, endpoint_mode: endpointMode, preset_key: key },
  } as unknown as ProviderSetupPreset;
}

function customFormat(): ProviderSetupPreset {
  return {
    format: { api_format: "chat_completions", base_url: "", models_path: "/v1/models" },
    preset: { display_name: "Custom", endpoint_mode: "custom", preset_key: "custom" },
  } as unknown as ProviderSetupPreset;
}

function provider(overrides: Partial<ProviderConfigRecord>): ProviderConfigRecord {
  return {
    can_manage: true,
    enabled: true,
    models: [],
    preset_key: "alpha",
    provider: "alpha",
    ...overrides,
  } as ProviderConfigRecord;
}

function journal(overrides: Partial<ProviderSetupJournal> = {}): ProviderSetupJournal {
  return {
    apiFormat: "chat_completions",
    baselineConfigurationVersion: null,
    configurationFingerprint: "f".repeat(64),
    configurationVersion: null,
    credentialMode: "replace",
    model: "",
    outcome: "ready",
    ownerScope: "owner",
    preferencesBaselineVersion: null,
    presetKey: "custom",
    providerDisplayName: "My Gateway",
    providerKey: "custom-1",
    providerWasExisting: false,
    stage: "persist",
    testBaselineAt: null,
    version: 1,
    ...overrides,
  };
}

function run(...actions: ProviderSetupAction[]): ProviderSetupState {
  return actions.reduce(providerSetupReducer, createProviderSetupState());
}

/** 恢复记录在打开时进入状态；目录读取只据此决定场景和草稿。 */
function opened(recovered: ProviderSetupJournal | null): ProviderSetupAction {
  return { customProviderKey: "custom-new", journal: recovered, type: "opened" };
}

function catalog(
  overrides: Partial<Extract<ProviderSetupAction, { type: "catalogLoaded" }>> = {},
): ProviderSetupAction {
  return {
    customSetups: [customFormat()],
    journal: null,
    presets: [preset("alpha"), preset("beta", "custom")],
    providers: [],
    type: "catalogLoaded",
    unknownStageMessage: "",
    ...overrides,
  };
}

describe("providerSetupReducer", () => {
  it("opening resets drafts and failures but keeps the last catalog until a new read lands", () => {
    const before = run(
      catalog(),
      { field: "apiKey", type: "credentialsEdited", value: "secret" },
      { kind: "test_failed", message: "boom", scene: "credentials", type: "failed" },
    );
    const opened = providerSetupReducer(before, {
      customProviderKey: "custom-new",
      journal: null,
      type: "opened",
    });

    expect(opened).toMatchObject({
      busy: false,
      failure: null,
      loading: true,
      scene: "provider",
      selectedPresetKey: "alpha",
    });
    expect(opened.credentials.apiKey).toBe("");
    expect(opened.custom.providerKey).toBe("custom-new");
    expect(opened.presets).toBe(before.presets);
  });

  it("a recovered journal keeps its provider key and model across reopening", () => {
    const opened = run({
      customProviderKey: "custom-new",
      journal: journal({ model: "m-1", providerKey: "custom-9" }),
      type: "opened",
    });
    expect(opened.custom.providerKey).toBe("custom-9");
    expect(opened.selectionModel).toBe("m-1");
  });

  it("without a journal, continues the configured provider and its saved endpoint", () => {
    const presets = [
      preset("a"), preset("b"), preset("c"), preset("d"), preset("beta", "custom"),
    ];
    const state = run(catalog({
      presets,
      providers: [provider({
        base_url: "https://saved.example",
        models: [{ enabled: true, is_default: true, model_id: "saved-model" }] as ProviderConfigRecord["models"],
        preset_key: "beta",
        provider: "beta",
      })],
    }));

    expect(state.selectedPresetKey).toBe("beta");
    expect(state.showAllProviders).toBe(true);
    expect(state.credentials).toEqual({
      apiKey: "",
      baseUrl: "https://saved.example",
      modelId: "saved-model",
    });
    expect(state.custom.apiFormat).toBe("chat_completions");
  });

  it("restores a persist-stage custom draft without secrets and surfaces an unknown outcome", () => {
    const recovered = journal({ outcome: "unknown" });
    const state = run(opened(recovered), catalog({
      journal: recovered,
      providers: [provider({
        base_url: "https://gw.example",
        display_name: "Gateway",
        preset_key: "custom",
        provider: "custom-1",
      })],
      unknownStageMessage: "persist result unknown",
    }));

    expect(state.scene).toBe("custom");
    expect(state.custom).toMatchObject({
      apiKey: "",
      baseUrl: "https://gw.example",
      providerName: "Gateway",
    });
    expect(state.failure).toEqual({ kind: "persist_unknown", message: "persist result unknown" });
    expect(selectProviderSetup(state)).toMatchObject({
      persistenceLocked: true,
      submitLabelKey: "onboarding.provider_setup_reconcile_action",
    });
  });

  it("a journal past the save stage resumes at model selection with the stored models", () => {
    const models = [{ model_id: "m-1" }] as ProviderConfigRecord["models"];
    const recovered = journal({ stage: "test", outcome: "unknown" });
    const state = run(opened(recovered), catalog({
      journal: recovered,
      providers: [provider({ models, preset_key: "custom", provider: "custom-1" })],
    }));

    expect(state.scene).toBe("models");
    expect(state.modelChoices).toBe(models);
    expect(selectProviderSetup(state)).toMatchObject({
      modelSelectionLocked: true,
      submitLabelKey: "onboarding.provider_setup_retry_test",
    });
  });

  it("selecting a preset drops the old journal, failure and typed secret", () => {
    const state = run(
      catalog(),
      { journal: journal(), type: "journalChanged" },
      { field: "apiKey", type: "credentialsEdited", value: "secret" },
      { message: "missing", type: "validationFailed" },
      { preset: preset("alpha"), type: "presetSelected" },
    );

    expect(state.journal).toBeNull();
    expect(state.failure).toBeNull();
    expect(state.credentials).toEqual({ apiKey: "", baseUrl: "https://alpha.example", modelId: "" });
  });

  it("a connection attempt enters verify busy, and a stage failure returns to its scene", () => {
    const started = run(
      catalog(),
      { type: "credentialsOpened" },
      { type: "connectionStarted" },
    );
    expect(started).toMatchObject({ busy: true, failure: null, scene: "verify" });

    const failed = providerSetupReducer(started, {
      kind: "test_failed",
      message: "rejected",
      scene: "credentials",
      type: "failed",
    });
    expect(failed).toMatchObject({
      busy: true,
      failure: { kind: "test_failed", message: "rejected" },
      scene: "credentials",
    });
    expect(providerSetupReducer(failed, { type: "busySettled" }).busy).toBe(false);
  });

  it("completion clears the journal; a CC Switch import only shows the result", () => {
    const withJournal = run(catalog(), { journal: journal(), type: "journalChanged" });
    const result = { model: "m", provider: "p" };

    expect(providerSetupReducer(withJournal, { result, type: "completed" }))
      .toMatchObject({ journal: null, result, scene: "ready" });
    expect(providerSetupReducer(withJournal, { result, type: "ccSwitchSynced" }).journal)
      .not.toBeNull();
  });

  it("editing the configuration releases the old journal and clears the failure", () => {
    const state = run(
      catalog(),
      { journal: journal(), type: "journalChanged" },
      { message: "missing", type: "validationFailed" },
      { type: "configurationEdited" },
    );
    expect(state.journal).toBeNull();
    expect(state.failure).toBeNull();
  });
});

describe("selectProviderSetup", () => {
  it("requires an API key only when the existing provider holds no masked token", () => {
    const fresh = run(catalog());
    expect(selectProviderSetup(fresh).apiKeyRequired).toBe(true);

    const configured = run(catalog({
      providers: [provider({ auth_token_masked: "sk-****" })],
    }));
    expect(selectProviderSetup(configured)).toMatchObject({
      apiKeyRequired: false,
      submitLabelKey: "onboarding.provider_setup_provider_continue",
      usesBuiltinEndpoint: true,
    });
  });

  it("labels the retry action by the journal stage", () => {
    const atDefault = run(catalog(), {
      journal: journal({ stage: "default" }),
      type: "journalChanged",
    });
    expect(selectProviderSetup(atDefault)).toMatchObject({
      modelSelectionLocked: true,
      submitLabelKey: "onboarding.provider_setup_retry_default",
    });
  });
});
