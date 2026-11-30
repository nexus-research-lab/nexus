/**
 * INPUT: 向导当前阶段、Provider 预设与草稿、验证/默认选择结果及失败类别。
 * OUTPUT: 进度条、Provider 选择、凭据、自定义 Provider、验证、完成场景与精简失败提示。
 * POS: Provider 初始化向导的场景视图层；只渲染受控状态并回调命令，阶段判断与写入事务归 provider-setup-dialog。
 */
"use client";

import { useEffect, useRef } from "react";
import {
  ArrowDownToLine,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Settings2,
} from "lucide-react";

import { ProviderIcon } from "@/features/settings/provider-settings/components/provider-settings-icon";
import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import { UiButton } from "@/shared/ui/button/button";
import { UiResourceState } from "@/shared/ui/display/resource-state";
import { UiBadge } from "@/shared/ui/display/badge";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import { UiInlineNotice } from "@/shared/ui/feedback/inline-notice";
import { UiField, UiInput } from "@/shared/ui/form/form-control";
import { UiListRow } from "@/shared/ui/list/list-row";
import { UiSelectMenu } from "@/shared/ui/menu/select-menu";
import type { ProviderApiFormat, ProviderConfigRecord } from "@/types/capability/provider";

import { findManageablePresetProvider, type ProviderSetupPreset } from "./provider-setup-model";
import { ProviderSetupFailureView } from "./provider-setup-failure";
import {
  FEATURED_PROVIDER_COUNT,
  type JourneyPhase,
  type SetupFailureKind,
  type SetupResult,
  type SetupScene,
  customAPIFormatLabel,
  resolveJourneyPhase,
  resolveVisiblePresets,
} from "./provider-setup-flow";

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
    <div
      aria-label={`${currentIndex + 1} / ${phases.length} · ${phases[currentIndex]?.label ?? ""}`}
      className="flex h-5 items-center gap-4"
    >
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="text-2xs tabular-nums text-(--text-muted)">
          {currentIndex + 1} / {phases.length}
        </span>
        <span className="truncate text-xs font-medium text-(--text-strong)">
          {phases[currentIndex]?.label}
        </span>
      </div>
      <div aria-hidden="true" className="ml-auto flex w-24 gap-1">
        {phases.map((phase, index) => (
          <span
            className={[
              "h-1 flex-1 rounded-full transition-colors duration-(--motion-duration-normal)",
              index <= currentIndex ? "bg-(--brand-action)" : "bg-(--divider-subtle-color)",
            ].join(" ")}
            key={phase.id}
          />
        ))}
      </div>
    </div>
  );
}

export function ProviderSetupFailure({
  kind,
}: {
  kind: SetupFailureKind;
}) {
  const { t } = useI18n();
  let recovery: { impact: string; nextStep: string; problem: string };
  switch (kind) {
    case "read":
      recovery = {
        impact: t("state.read_failure_impact"),
        nextStep: t("state.retry_next_step"),
        problem: t("onboarding.provider_setup_load_failed"),
      };
      break;
    case "validation":
      recovery = {
        impact: t("state.validation_failure_impact"),
        nextStep: t("state.validation_failure_next_step"),
        problem: t("onboarding.provider_setup_validation_problem"),
      };
      break;
    case "journal_before_submit":
      recovery = {
        impact: t("onboarding.provider_setup_journal_before_impact"),
        nextStep: t("onboarding.provider_setup_journal_before_next"),
        problem: t("onboarding.provider_setup_journal_before_problem"),
      };
      break;
    case "journal_after_save":
      recovery = {
        impact: t("onboarding.provider_setup_journal_after_impact"),
        nextStep: t("onboarding.provider_setup_journal_after_next"),
        problem: t("onboarding.provider_setup_journal_after_problem"),
      };
      break;
    case "persist_not_applied":
      recovery = {
        impact: t("onboarding.provider_setup_persist_not_applied_impact"),
        nextStep: t("onboarding.provider_setup_persist_not_applied_next"),
        problem: t("onboarding.provider_setup_persist_not_applied_problem"),
      };
      break;
    case "persist_unknown":
      recovery = {
        impact: t("onboarding.provider_setup_persist_unknown_impact"),
        nextStep: t("onboarding.provider_setup_persist_unknown_next"),
        problem: t("onboarding.provider_setup_persist_unknown_problem"),
      };
      break;
    case "test_failed":
      recovery = {
        impact: t("onboarding.provider_setup_test_failed_impact"),
        nextStep: t("onboarding.provider_setup_test_failed_next"),
        problem: t("onboarding.provider_setup_test_failed_problem"),
      };
      break;
    case "test_not_applied":
      recovery = {
        impact: t("onboarding.provider_setup_test_not_applied_impact"),
        nextStep: t("onboarding.provider_setup_test_not_applied_next"),
        problem: t("onboarding.provider_setup_test_not_applied_problem"),
      };
      break;
    case "test_unknown":
      recovery = {
        impact: t("onboarding.provider_setup_test_unknown_impact"),
        nextStep: t("onboarding.provider_setup_test_unknown_next"),
        problem: t("onboarding.provider_setup_test_unknown_problem"),
      };
      break;
    case "default_not_applied":
      recovery = {
        impact: t("onboarding.provider_setup_default_not_applied_impact"),
        nextStep: t("onboarding.provider_setup_default_not_applied_next"),
        problem: t("onboarding.provider_setup_default_not_applied_problem"),
      };
      break;
    case "default_unknown":
      recovery = {
        impact: t("onboarding.provider_setup_default_unknown_impact"),
        nextStep: t("onboarding.provider_setup_default_unknown_next"),
        problem: t("onboarding.provider_setup_default_unknown_problem"),
      };
      break;
  }
  return (
    <ProviderSetupFailureView
      impact={recovery.impact}
      nextStep={recovery.nextStep}
      problem={recovery.problem}
      tone={kind.endsWith("unknown") || kind === "journal_after_save" ? "warning" : "danger"}
    />
  );
}

export function ProviderScene({
  error,
  errorKind,
  loading,
  onContinue,
  onCustom,
  onImportCCSwitch,
  onSelect,
  onShowAllChange,
  presets,
  providers,
  selectedPresetKey,
  showAll,
  supportsCCSwitch,
  supportsCustom,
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
      <SceneMessage
        body={t("onboarding.provider_setup_provider_hint")}
        title={t("onboarding.provider_setup_provider_title")}
      />
      <div className="soft-scrollbar mt-5 min-h-0 flex-1 overflow-y-auto pr-1">
        {loading ? (
          <UiResourceState
            className="min-h-40"
            size="sm"
            state="loading"
            title={t("common.loading")}
            variant="plain"
          />
        ) : null}
        {!loading && error ? (
          <ProviderSetupFailure kind={errorKind} />
        ) : null}
        {!loading && !error && presets.length === 0 ? (
          <UiInlineNotice
            message={t("onboarding.provider_setup_provider_empty")}
            tone="danger"
          />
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
                  leading={(
                    <ProviderIcon
                      name={item.preset.display_name}
                      presetKey={presetKey}
                      size="sm"
                    />
                  )}
                  onClick={() => onSelect(item)}
                  right={(
                    <span className="flex shrink-0 items-center gap-2">
                      {configured ? (
                        <UiBadge size="xs" tone="success">
                          {t("onboarding.provider_setup_provider_configured")}
                        </UiBadge>
                      ) : null}
                      <Check
                        aria-hidden="true"
                        className={selected
                          ? "h-4 w-4 text-(--brand-action) opacity-100"
                          : "h-4 w-4 opacity-0"}
                      />
                    </span>
                  )}
                  title={item.preset.display_name}
                />
              );
            })}
          </div>
        ) : null}
        {!loading && presets.length > FEATURED_PROVIDER_COUNT ? (
          <UiButton
            className="mt-3"
            onClick={() => onShowAllChange(!showAll)}
            size="xs"
            variant="text"
          >
            {showAll
              ? t("onboarding.provider_setup_provider_show_less")
              : t("onboarding.provider_setup_provider_show_more", {
                count: Math.max(0, presets.length - FEATURED_PROVIDER_COUNT),
              })}
          </UiButton>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-(--divider-subtle-color) pb-5 pt-3">
        <div className="mr-auto flex flex-wrap items-center gap-2">
          <UiButton
            disabled={!supportsCustom || loading}
            onClick={onCustom}
            size="sm"
            variant="surface"
          >
            <Settings2 className="h-3.5 w-3.5" />
            {t("onboarding.provider_setup_custom_action")}
          </UiButton>
          {supportsCCSwitch ? (
            <UiButton
              disabled={loading}
              onClick={onImportCCSwitch}
              size="sm"
              variant="surface"
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              {t("onboarding.provider_setup_ccswitch_action")}
            </UiButton>
          ) : null}
        </div>
        <UiButton
          disabled={!selectedPresetKey || loading}
          onClick={onContinue}
          size="sm"
          tone="primary"
          variant="solid"
        >
          {t("onboarding.provider_setup_provider_continue")}
          <ChevronRight className="h-3.5 w-3.5" />
        </UiButton>
      </div>
    </>
  );
}

export function CredentialsScene({
  apiKey,
  apiKeyRequired,
  baseUrl,
  error,
  errorKind,
  existingProvider,
  locked,
  onApiKeyChange,
  onBack,
  onBaseUrlChange,
  onStartNewIntent,
  onSubmit,
  setup,
  submitLabel,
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
    <form
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <SceneMessage
        body={existingProvider
          ? t("onboarding.provider_setup_credentials_saved_description")
          : t("onboarding.provider_setup_credentials_description")}
        title={t("onboarding.provider_setup_credentials_title", {
          provider: setup.preset.display_name,
        })}
      />

      <div className="soft-scrollbar mt-5 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        <UiField
          description={existingProvider?.auth_token_masked && !apiKey
            ? t("onboarding.provider_setup_api_key_keep")
            : undefined}
          htmlFor="provider-setup-api-key"
          label={t("onboarding.provider_setup_api_key")}
          required={apiKeyRequired && !locked}
        >
          <UiInput
            ref={apiKeyInputRef}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            controlSize="md"
            data-form-type="other"
            data-lpignore="true"
            id="provider-setup-api-key"
            name="provider-setup-api-key"
            onChange={(event) => onApiKeyChange(event.target.value)}
            placeholder={t("onboarding.provider_setup_api_key_placeholder")}
            readOnly={locked}
            required={apiKeyRequired && !locked}
            spellCheck={false}
            type="password"
            value={apiKey}
          />
          {setup.preset.key_url ? (
            <a
              className="mt-1 inline-flex items-center gap-1 text-2xs font-medium text-(--brand-action) hover:underline"
              href={setup.preset.key_url}
              rel="noreferrer"
              target="_blank"
            >
              {t("onboarding.provider_setup_get_api_key")}
              <ExternalLink className="h-3 w-3" />
            </a>
          ) : null}
        </UiField>

        {setup.preset.endpoint_mode !== "fixed" ? (
          <UiField
            htmlFor="provider-setup-base-url"
            label={t("onboarding.provider_setup_base_url")}
            required={!locked}
          >
            <UiInput
              autoCapitalize="off"
              autoCorrect="off"
              controlSize="md"
              id="provider-setup-base-url"
              onChange={(event) => onBaseUrlChange(event.target.value)}
              placeholder={setup.format.base_url_placeholder || t("onboarding.provider_setup_base_url_placeholder")}
              readOnly={locked}
              required={!locked}
              spellCheck={false}
              type="url"
              value={baseUrl}
            />
          </UiField>
        ) : null}

        {error ? <ProviderSetupFailure kind={errorKind} /> : null}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-(--divider-subtle-color) pb-5 pt-3">
        <UiButton
          onClick={locked ? onStartNewIntent : onBack}
          size="sm"
          type="button"
          variant="text"
        >
          {locked ? null : <ChevronLeft className="h-3.5 w-3.5" />}
          {locked
            ? t("onboarding.provider_setup_new_intent_action")
            : t("onboarding.provider_setup_back")}
        </UiButton>
        <UiButton size="sm" tone="primary" type="submit" variant="solid">
          {submitLabel}
        </UiButton>
      </div>
    </form>
  );
}

export function CustomProviderScene({
  apiFormat,
  apiKey,
  baseUrl,
  error,
  errorKind,
  existingProvider,
  formats,
  locked,
  onApiFormatChange,
  onApiKeyChange,
  onBack,
  onBaseUrlChange,
  onNameChange,
  onStartNewIntent,
  onSubmit,
  providerName,
  submitLabel,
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
    <form
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <SceneMessage
        body={t("onboarding.provider_setup_custom_description")}
        title={t("onboarding.provider_setup_custom_title")}
      />

      <div className="soft-scrollbar mt-5 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
          <UiField
            htmlFor="provider-setup-custom-name"
            label={t("onboarding.provider_setup_custom_name")}
            required={!locked}
          >
            <UiInput
              autoCapitalize="off"
              autoCorrect="off"
              controlSize="md"
              id="provider-setup-custom-name"
              onChange={(event) => onNameChange(event.target.value)}
              placeholder={t("onboarding.provider_setup_custom_name_placeholder")}
              readOnly={locked}
              required={!locked}
              spellCheck={false}
              type="text"
              value={providerName}
            />
          </UiField>
          <UiField
            htmlFor="provider-setup-custom-format"
            label={t("onboarding.provider_setup_custom_format")}
            required={!locked}
          >
            <UiSelectMenu
              ariaLabel={t("onboarding.provider_setup_custom_format")}
              className="w-full"
              disabled={locked}
              id="provider-setup-custom-format"
              onChange={onApiFormatChange}
              options={formatOptions}
              placeholder={t("onboarding.provider_setup_custom_format_placeholder")}
              size="md"
              surface="dialog"
              value={apiFormat}
            />
          </UiField>
        </div>

        <UiField
          description={existingProvider?.auth_token_masked && !apiKey
            ? t("onboarding.provider_setup_api_key_keep")
            : undefined}
          htmlFor="provider-setup-custom-api-key"
          label={t("onboarding.provider_setup_api_key")}
          required={!locked && !existingProvider?.auth_token_masked?.trim()}
        >
          <UiInput
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            controlSize="md"
            data-form-type="other"
            data-lpignore="true"
            id="provider-setup-custom-api-key"
            name="provider-setup-custom-api-key"
            onChange={(event) => onApiKeyChange(event.target.value)}
            placeholder={t("onboarding.provider_setup_api_key_placeholder")}
            readOnly={locked}
            required={!locked && !existingProvider?.auth_token_masked?.trim()}
            spellCheck={false}
            type="password"
            value={apiKey}
          />
        </UiField>

        <UiField
          htmlFor="provider-setup-custom-base-url"
          label={t("onboarding.provider_setup_base_url")}
          required={!locked}
        >
          <UiInput
            autoCapitalize="off"
            autoCorrect="off"
            controlSize="md"
            id="provider-setup-custom-base-url"
            onChange={(event) => onBaseUrlChange(event.target.value)}
            placeholder={t("onboarding.provider_setup_base_url_placeholder")}
            readOnly={locked}
            required={!locked}
            spellCheck={false}
            type="url"
            value={baseUrl}
          />
        </UiField>

        {error ? <ProviderSetupFailure kind={errorKind} /> : null}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-(--divider-subtle-color) pb-5 pt-3">
        <UiButton
          onClick={locked ? onStartNewIntent : onBack}
          size="sm"
          type="button"
          variant="text"
        >
          {locked ? null : <ChevronLeft className="h-3.5 w-3.5" />}
          {locked
            ? t("onboarding.provider_setup_new_intent_action")
            : t("onboarding.provider_setup_back")}
        </UiButton>
        <UiButton size="sm" tone="primary" type="submit" variant="solid">
          {submitLabel}
        </UiButton>
      </div>
    </form>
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
      <SceneMessage
        body={t("onboarding.provider_setup_verify_description")}
        title={t("onboarding.provider_setup_verify_title")}
      />
      <div
        aria-live="polite"
        className="my-auto flex items-center gap-3 border-y border-(--divider-subtle-color) py-4"
        role="status"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-(--surface-muted-background)">
          <Loader2
            className={getUiSpinnerClassName({ size: "sm", tone: "primary" })}
          />
        </span>
        <span className="text-sm font-medium text-(--text-strong)">
          {lines[phase] ?? lines[lines.length - 1]}
        </span>
        <span className="ml-auto text-2xs tabular-nums text-(--text-muted)">
          {Math.min(phase + 1, lines.length)} / {lines.length}
        </span>
      </div>
    </>
  );
}

export function ReadyScene({
  onStart,
  result,
}: {
  onStart: () => void;
  result: SetupResult;
}) {
  const { t } = useI18n();
  return (
    <>
      <SceneMessage
        body={t("onboarding.provider_setup_success", {
          model: result.model,
          provider: result.provider,
        })}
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

function SceneMessage({
  body,
  title,
}: {
  body: string;
  title: string;
}) {
  return (
    <div>
      <h3 className={getUiTypographyClassName({ role: "objectTitle", tone: "strong", weight: "semibold" })}>
        {title}
      </h3>
      <p className={cn("mt-2 max-w-[42ch] wrap-anywhere", getUiTypographyClassName({ role: "supporting", tone: "muted" }))}>
        {body}
      </p>
    </div>
  );
}
