/**
 * INPUT: 向导当前阶段、Provider 预设与草稿、验证/默认选择结果及失败类别。
 * OUTPUT: 进度条、Provider 选择、凭据、自定义 Provider、验证、完成场景与精简失败提示。
 * POS: Provider 初始化向导的场景视图层；只渲染受控状态并回调命令，阶段判断与写入事务归 provider-setup-dialog。
 */
"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import {
  ArrowDownToLine,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  Loader2,
  Settings2,
} from "lucide-react";

import { ProviderIcon } from "@/features/settings/provider-settings/components/provider-settings-icon";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiBadge } from "@/shared/ui/display/badge";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { RecoverySummary } from "@/shared/ui/feedback/recovery-summary";
import { UiField, UiInput } from "@/shared/ui/form/form-control";
import { UiListRow } from "@/shared/ui/list/list-row";
import { UiSelectMenu } from "@/shared/ui/menu/select-menu";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import type { ProviderApiFormat, ProviderConfigRecord } from "@/types/capability/provider";

import {
  FEATURED_PROVIDER_COUNT,
  customAPIFormatLabel,
  resolveJourneyPhase,
  resolveVisiblePresets,
  type JourneyPhase,
  type SetupFailureKind,
  type SetupResult,
  type SetupScene,
} from "./provider-setup-flow";
import { findManageablePresetProvider, type ProviderSetupPreset } from "./provider-setup-model";

const FAILURE_COPY_KEYS: Record<SetupFailureKind, readonly [problem: TranslationKey, impact: TranslationKey, nextStep: TranslationKey]> = {
  read: ["onboarding.provider_setup_load_failed", "state.read_failure_impact", "state.retry_next_step"],
  validation: ["onboarding.provider_setup_validation_problem", "state.validation_failure_impact", "state.validation_failure_next_step"],
  journal_before_submit: ["onboarding.provider_setup_journal_before_problem", "onboarding.provider_setup_journal_before_impact", "onboarding.provider_setup_journal_before_next"],
  journal_after_save: ["onboarding.provider_setup_journal_after_problem", "onboarding.provider_setup_test_failed_impact", "onboarding.provider_setup_journal_after_next"],
  persist_not_applied: ["onboarding.provider_setup_persist_not_applied_problem", "onboarding.provider_setup_persist_not_applied_impact", "onboarding.provider_setup_persist_not_applied_next"],
  persist_unknown: ["onboarding.provider_setup_persist_unknown_problem", "onboarding.provider_setup_persist_unknown_impact", "onboarding.provider_setup_persist_unknown_next"],
  test_failed: ["onboarding.provider_setup_test_failed_problem", "onboarding.provider_setup_test_failed_impact", "onboarding.provider_setup_test_failed_next"],
  test_not_applied: ["onboarding.provider_setup_test_not_applied_problem", "onboarding.provider_setup_test_not_applied_impact", "onboarding.provider_setup_test_not_applied_next"],
  test_unknown: ["onboarding.provider_setup_test_unknown_problem", "onboarding.provider_setup_test_unknown_impact", "onboarding.provider_setup_test_unknown_next"],
  default_not_applied: ["onboarding.provider_setup_default_not_applied_problem", "onboarding.provider_setup_default_not_applied_impact", "onboarding.provider_setup_default_not_applied_next"],
  default_unknown: ["onboarding.provider_setup_default_unknown_problem", "onboarding.provider_setup_default_unknown_impact", "onboarding.provider_setup_default_unknown_next"],
};

export function JourneyProgress({ scene }: { scene: SetupScene }) {
  const { t } = useI18n();
  const currentPhase = resolveJourneyPhase(scene);
  const phases: Array<{ id: JourneyPhase; label: string }> = [
    { id: "connect", label: t("onboarding.provider_setup_step_provider") },
    { id: "discover", label: t("onboarding.provider_setup_step_credentials") },
    { id: "models", label: t("onboarding.provider_setup_choose_model") },
    { id: "start", label: t("onboarding.provider_setup_step_verify") },
  ];
  const currentIndex = phases.findIndex((phase) => phase.id === currentPhase);
  return (
    <div aria-label={`${currentIndex + 1} / ${phases.length} · ${phases[currentIndex]?.label ?? ""}`} className="flex h-5 items-center gap-4">
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="text-2xs tabular-nums text-(--text-muted)">{currentIndex + 1} / {phases.length}</span>
        <span className="truncate text-xs font-medium text-(--text-strong)">{phases[currentIndex]?.label}</span>
      </div>
      <div aria-hidden="true" className="ml-auto flex w-24 gap-1">
        {phases.map((phase, index) => (
          <span
            className={cn(
              "h-1 flex-1 rounded-full transition-colors duration-(--motion-duration-normal)",
              index <= currentIndex ? "bg-(--brand-action)" : "bg-(--divider-subtle-color)",
            )}
            key={phase.id}
          />
        ))}
      </div>
    </div>
  );
}

export function ProviderSetupFailure({ kind }: { kind: SetupFailureKind }) {
  const { t } = useI18n();
  const [problemKey, impactKey, nextStepKey] = FAILURE_COPY_KEYS[kind];
  const isWarning = kind.endsWith("unknown") || kind === "journal_after_save";
  return (
    <div
      aria-live="polite"
      className={cn(
        "flex items-start gap-2.5 border-l-2 py-1 pl-3 pr-1",
        isWarning
          ? "border-[color:color-mix(in_srgb,var(--warning)_42%,transparent)]"
          : "border-[color:color-mix(in_srgb,var(--destructive)_38%,transparent)]",
      )}
      role="status"
    >
      <CircleAlert
        aria-hidden="true"
        className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", isWarning ? "text-(--warning)" : "text-(--destructive)")}
      />
      <div className="min-w-0 flex-1">
        <p className={cn("wrap-anywhere", getUiTypographyClassName({ role: "control", tone: "strong", weight: "medium" }))}>
          {t(problemKey)}
        </p>
        <RecoverySummary className="mt-0.5" impact={t(impactKey)} nextStep={t(nextStepKey)} />
      </div>
    </div>
  );
}

export function ProviderScene({
  error, errorKind, loading, onContinue, onCustom, onImportCCSwitch, onSelect,
  onShowAllChange, presets, providers, selectedPresetKey, showAll,
  supportsCCSwitch, supportsCustom,
}: {
  error: string | null;
  errorKind: SetupFailureKind;
  loading: boolean;
  onContinue: () => void;
  onCustom: () => void;
  onImportCCSwitch: () => void;
  onSelect: (preset: ProviderSetupPreset) => void;
  onShowAllChange: (showAll: boolean) => void;
  presets: ProviderSetupPreset[];
  providers: ProviderConfigRecord[];
  selectedPresetKey: string;
  showAll: boolean;
  supportsCCSwitch: boolean;
  supportsCustom: boolean;
}) {
  const { t } = useI18n();
  const visiblePresets = resolveVisiblePresets(presets, selectedPresetKey, showAll);
  return (
    <>
      <SceneMessage body={t("onboarding.provider_setup_provider_hint")} title={t("onboarding.provider_setup_provider_title")} />
      <div className="soft-scrollbar mt-5 min-h-0 flex-1 overflow-y-auto pr-1">
        {loading ? <UiResourceState className="min-h-40" size="sm" state="loading" title={t("common.loading")} variant="plain" /> : null}
        {!loading && error ? <ProviderSetupFailure kind={errorKind} /> : null}
        {!loading && !error && presets.length === 0 ? (
          <UiInlineNotice message={t("onboarding.provider_setup_provider_empty")} tone="danger" />
        ) : null}
        {!loading && !error && presets.length > 0 ? (
          <div className="space-y-0.5">
            {visiblePresets.map((item) => {
              const presetKey = item.preset.preset_key;
              const selected = presetKey === selectedPresetKey;
              const configured = Boolean(findManageablePresetProvider(providers, presetKey));
              return (
                <UiListRow
                  active={selected}
                  aria-pressed={selected}
                  density="compact"
                  key={presetKey}
                  leading={<ProviderIcon name={item.preset.display_name} presetKey={presetKey} size="sm" />}
                  onClick={() => onSelect(item)}
                  right={(
                    <span className="flex shrink-0 items-center gap-2">
                      {configured ? <UiBadge size="xs" tone="success">{t("agent_options.save_success")}</UiBadge> : null}
                      <Check aria-hidden="true" className={selected ? "h-4 w-4 text-(--brand-action) opacity-100" : "h-4 w-4 opacity-0"} />
                    </span>
                  )}
                  title={item.preset.display_name}
                />
              );
            })}
          </div>
        ) : null}
        {!loading && presets.length > FEATURED_PROVIDER_COUNT ? (
          <UiButton className="mt-3" onClick={() => onShowAllChange(!showAll)} size="xs" variant="text">
            {showAll
              ? t("onboarding.provider_setup_provider_show_less")
              : t("onboarding.provider_setup_provider_show_more", { count: Math.max(0, presets.length - FEATURED_PROVIDER_COUNT) })}
          </UiButton>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-(--divider-subtle-color) pb-5 pt-3">
        <div className="mr-auto flex flex-wrap items-center gap-2">
          <UiButton disabled={!supportsCustom || loading} onClick={onCustom} size="sm" variant="surface">
            <Settings2 className="h-3.5 w-3.5" />
            {t("onboarding.provider_setup_custom_action")}
          </UiButton>
          {supportsCCSwitch ? (
            <UiButton disabled={loading} onClick={onImportCCSwitch} size="sm" variant="surface">
              <ArrowDownToLine className="h-3.5 w-3.5" />
              {t("onboarding.provider_setup_ccswitch_action")}
            </UiButton>
          ) : null}
        </div>
        <UiButton disabled={!selectedPresetKey || loading} onClick={onContinue} size="sm" tone="primary" variant="solid">
          {t("composer.continue")}
          <ChevronRight className="h-3.5 w-3.5" />
        </UiButton>
      </div>
    </>
  );
}

export function CredentialsScene({
  apiKey, apiKeyRequired, baseUrl, error, errorKind, existingProvider, locked,
  onApiKeyChange, onBack, onBaseUrlChange, onStartNewIntent, onSubmit, setup, submitLabel,
}: {
  apiKey: string;
  apiKeyRequired: boolean;
  baseUrl: string;
  error: string | null;
  errorKind: SetupFailureKind;
  existingProvider: ProviderConfigRecord | null;
  locked: boolean;
  onApiKeyChange: (value: string) => void;
  onBack: () => void;
  onBaseUrlChange: (value: string) => void;
  onStartNewIntent: () => void;
  onSubmit: () => void;
  setup: ProviderSetupPreset;
  submitLabel: string;
}) {
  const { t } = useI18n();
  const apiKeyInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // 场景切换不会重建模态框，主动把键盘焦点交给首要输入项。
    apiKeyInputRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <ProviderSetupFormShell
      body={existingProvider
        ? t("onboarding.provider_setup_credentials_saved_description")
        : t("onboarding.provider_setup_credentials_description")}
      error={error}
      errorKind={errorKind}
      locked={locked}
      onBack={onBack}
      onStartNewIntent={onStartNewIntent}
      onSubmit={onSubmit}
      submitLabel={submitLabel}
      title={t("onboarding.provider_setup_credentials_title", { provider: setup.preset.display_name })}
    >
      <CredentialEndpointFields
        apiKey={apiKey}
        apiKeyId="provider-setup-api-key"
        apiKeyInputRef={apiKeyInputRef}
        apiKeyRequired={apiKeyRequired}
        baseUrl={baseUrl}
        baseUrlId="provider-setup-base-url"
        baseUrlPlaceholder={setup.format.base_url_placeholder || t("onboarding.provider_setup_base_url_placeholder")}
        existingProvider={existingProvider}
        keyUrl={setup.preset.key_url}
        locked={locked}
        onApiKeyChange={onApiKeyChange}
        onBaseUrlChange={onBaseUrlChange}
        showBaseUrl={setup.preset.endpoint_mode !== "fixed"}
      />
    </ProviderSetupFormShell>
  );
}

export function CustomProviderScene({
  apiFormat, apiKey, baseUrl, error, errorKind, existingProvider, formats, locked,
  onApiFormatChange, onApiKeyChange, onBack, onBaseUrlChange, onNameChange,
  onStartNewIntent, onSubmit, providerName, submitLabel,
}: {
  apiFormat: ProviderApiFormat | "";
  apiKey: string;
  baseUrl: string;
  error: string | null;
  errorKind: SetupFailureKind;
  existingProvider: ProviderConfigRecord | null;
  formats: ProviderSetupPreset[];
  locked: boolean;
  onApiFormatChange: (value: string) => void;
  onApiKeyChange: (value: string) => void;
  onBack: () => void;
  onBaseUrlChange: (value: string) => void;
  onNameChange: (value: string) => void;
  onStartNewIntent: () => void;
  onSubmit: () => void;
  providerName: string;
  submitLabel: string;
}) {
  const { t } = useI18n();
  const formatOptions = formats.map((setup) => ({
    label: customAPIFormatLabel(setup.format.api_format),
    value: setup.format.api_format,
  }));
  return (
    <ProviderSetupFormShell
      body={t("onboarding.provider_setup_custom_description")}
      error={error}
      errorKind={errorKind}
      locked={locked}
      onBack={onBack}
      onStartNewIntent={onStartNewIntent}
      onSubmit={onSubmit}
      submitLabel={submitLabel}
      title={t("onboarding.provider_setup_custom_title")}
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
        <UiField htmlFor="provider-setup-custom-name" label={t("onboarding.provider_setup_custom_name")} required={!locked}>
          <UiInput
            autoCapitalize="off" autoCorrect="off" controlSize="md" id="provider-setup-custom-name"
            onChange={(event) => onNameChange(event.target.value)}
            placeholder={t("onboarding.provider_setup_custom_name_placeholder")}
            readOnly={locked} required={!locked} spellCheck={false} type="text" value={providerName}
          />
        </UiField>
        <UiField htmlFor="provider-setup-custom-format" label={t("onboarding.provider_setup_custom_format")} required={!locked}>
          <UiSelectMenu
            ariaLabel={t("onboarding.provider_setup_custom_format")} className="w-full" disabled={locked}
            id="provider-setup-custom-format" onChange={onApiFormatChange} options={formatOptions}
            placeholder={t("onboarding.provider_setup_custom_format_placeholder")} size="md" surface="dialog" value={apiFormat}
          />
        </UiField>
      </div>
      <CredentialEndpointFields
        apiKey={apiKey}
        apiKeyId="provider-setup-custom-api-key"
        apiKeyRequired={!existingProvider?.auth_token_masked?.trim()}
        baseUrl={baseUrl}
        baseUrlId="provider-setup-custom-base-url"
        baseUrlPlaceholder={t("onboarding.provider_setup_base_url_placeholder")}
        existingProvider={existingProvider}
        locked={locked}
        onApiKeyChange={onApiKeyChange}
        onBaseUrlChange={onBaseUrlChange}
        showBaseUrl
      />
    </ProviderSetupFormShell>
  );
}

export function VerifyScene({ phase }: { phase: number }) {
  const { t } = useI18n();
  const lines = [
    t("onboarding.provider_setup_verify_identity"),
    t("onboarding.provider_setup_verify_models"),
    t("onboarding.provider_setup_verify_default"),
  ];
  return (
    <>
      <SceneMessage body={t("onboarding.provider_setup_verify_description")} title={t("onboarding.provider_setup_verify_title")} />
      <div aria-live="polite" className="my-auto flex items-center gap-3 border-y border-(--divider-subtle-color) py-4" role="status">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-(--surface-muted-background)">
          <Loader2 className={getUiSpinnerClassName({ size: "sm", tone: "primary" })} />
        </span>
        <span className="text-sm font-medium text-(--text-strong)">{lines[phase] ?? lines[lines.length - 1]}</span>
        <span className="ml-auto text-2xs tabular-nums text-(--text-muted)">{Math.min(phase + 1, lines.length)} / {lines.length}</span>
      </div>
    </>
  );
}

export function ReadyScene({ onStart, result }: { onStart: () => void; result: SetupResult }) {
  const { t } = useI18n();
  return (
    <>
      <SceneMessage
        body={t("onboarding.provider_setup_success", { model: result.model, provider: result.provider })}
        title={t("onboarding.provider_setup_success_title")}
      />
      <div className="mt-auto flex shrink-0 justify-end border-t border-(--divider-subtle-color) pb-5 pt-3">
        <UiButton onClick={onStart} size="sm" tone="primary" variant="solid">
          {t("onboarding.provider_setup_enter_chat")}
          <ChevronRight className="h-3.5 w-3.5" />
        </UiButton>
      </div>
    </>
  );
}

function ProviderSetupFormShell({
  body, children, error, errorKind, locked, onBack, onStartNewIntent, onSubmit, submitLabel, title,
}: {
  body: string;
  children: ReactNode;
  error: string | null;
  errorKind: SetupFailureKind;
  locked: boolean;
  onBack: () => void;
  onStartNewIntent: () => void;
  onSubmit: () => void;
  submitLabel: string;
  title: string;
}) {
  const { t } = useI18n();
  return (
    <form className="flex min-h-0 flex-1 flex-col overflow-hidden" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      <SceneMessage body={body} title={title} />
      <div className="soft-scrollbar mt-5 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        {children}
        {error ? <ProviderSetupFailure kind={errorKind} /> : null}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-(--divider-subtle-color) pb-5 pt-3">
        <UiButton onClick={locked ? onStartNewIntent : onBack} size="sm" type="button" variant="text">
          {locked ? null : <ChevronLeft className="h-3.5 w-3.5" />}
          {locked ? t("capability.scheduled_permission_reconnect") : t("common.back")}
        </UiButton>
        <UiButton size="sm" tone="primary" type="submit" variant="solid">{submitLabel}</UiButton>
      </div>
    </form>
  );
}

function CredentialEndpointFields({
  apiKey, apiKeyId, apiKeyInputRef, apiKeyRequired, baseUrl, baseUrlId, baseUrlPlaceholder,
  existingProvider, keyUrl, locked, onApiKeyChange, onBaseUrlChange, showBaseUrl,
}: {
  apiKey: string;
  apiKeyId: string;
  apiKeyInputRef?: RefObject<HTMLInputElement | null>;
  apiKeyRequired: boolean;
  baseUrl: string;
  baseUrlId: string;
  baseUrlPlaceholder: string;
  existingProvider: ProviderConfigRecord | null;
  keyUrl?: string;
  locked: boolean;
  onApiKeyChange: (value: string) => void;
  onBaseUrlChange: (value: string) => void;
  showBaseUrl: boolean;
}) {
  const { t } = useI18n();
  const keyRequired = apiKeyRequired && !locked;
  return (
    <>
      <UiField
        description={existingProvider?.auth_token_masked && !apiKey ? t("onboarding.provider_setup_api_key_keep") : undefined}
        htmlFor={apiKeyId}
        label={t("settings.runtime.web_search_api_key")}
        required={keyRequired}
      >
        <UiInput
          ref={apiKeyInputRef} autoCapitalize="off" autoComplete="off" autoCorrect="off" controlSize="md"
          data-form-type="other" data-lpignore="true" id={apiKeyId} name={apiKeyId}
          onChange={(event) => onApiKeyChange(event.target.value)}
          placeholder={t("onboarding.provider_setup_api_key_placeholder")}
          readOnly={locked} required={keyRequired} spellCheck={false} type="password" value={apiKey}
        />
        {keyUrl ? (
          <a className="mt-1 inline-flex items-center gap-1 text-2xs font-medium text-(--brand-action) hover:underline" href={keyUrl} rel="noreferrer" target="_blank">
            {t("onboarding.provider_setup_get_api_key")}
            <ExternalLink className="h-3 w-3" />
          </a>
        ) : null}
      </UiField>
      {showBaseUrl ? (
        <UiField htmlFor={baseUrlId} label={t("settings.providers.base_url")} required={!locked}>
          <UiInput
            autoCapitalize="off" autoCorrect="off" controlSize="md" id={baseUrlId}
            onChange={(event) => onBaseUrlChange(event.target.value)}
            placeholder={baseUrlPlaceholder} readOnly={locked} required={!locked} spellCheck={false} type="url" value={baseUrl}
          />
        </UiField>
      ) : null}
    </>
  );
}

function SceneMessage({ body, title }: { body: string; title: string }) {
  return (
    <div>
      <h3 className={getUiTypographyClassName({ role: "objectTitle", tone: "strong", weight: "semibold" })}>{title}</h3>
      <p className={cn("mt-2 max-w-[42ch] wrap-anywhere", getUiTypographyClassName({ role: "supporting", tone: "muted" }))}>{body}</p>
    </div>
  );
}
