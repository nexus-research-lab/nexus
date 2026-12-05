/**
 * INPUT: 运行引擎、工具发现与网页搜索偏好。
 * OUTPUT: 公共 Field 关联输入和错误，直接复用 CheckboxRow 与 SettingsToggleRow，保留原有提交时机。
 * POS: 设置目录的运行分区，不暴露底层 schema 或 bridge 教学。
 */
"use client";

import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { UiButton, UiIconButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiCheckboxRow } from "@/shared/ui/form/checkbox-row";
import { UiField, UiInput, UiTextarea } from "@/shared/ui/form/form-control";
import { UiSegmentedControl } from "@/shared/ui/form/segmented-control";
import { WORKSPACE_CONTENT_PAGE_CLASS_NAME } from "@/shared/ui/layout/layout-constants";
import { WorkspaceContentHeader } from "@/shared/ui/layout/workspace-content-header";
import { UiSelectMenu } from "@/shared/ui/menu/select-menu";
import { getUiTypographyClassName } from "@/shared/ui/typography/typography-styles";
import {
  DEFAULT_WEB_SEARCH_PROVIDER,
  type AnySearchSettings,
  type WebSearchProvider,
  type WebSearchSettings,
} from "@/types/settings/preferences";

import { PreferencesReliabilityNotice } from "../general/components/preferences-reliability-notice";
import {
  SETTINGS_CARD_CLASS_NAME,
  SETTINGS_CONTENT_BODY_CLASS_NAME,
  SETTINGS_DIVIDER_CLASS_NAME,
  SETTINGS_ITEM_DESCRIPTION_CLASS_NAME,
  SETTINGS_ITEM_TITLE_CLASS_NAME,
  SETTINGS_ROW_CLASS_NAME,
  SETTINGS_TEXT_ROW_CLASS_NAME,
  SettingsToggleRow,
} from "../shared/settings-panel-ui";
import { AGENT_RUNTIME_KIND_OPTIONS } from "./model/settings-runtime-options";
import { useRuntimeSettingsController } from "./use-runtime-settings-controller";

type CapabilityFlag =
  | "country" | "customBaseURL" | "extractDepth" | "freshness"
  | "language" | "privateNetwork" | "providerExtract" | "searchDepth" | "searchLanguage";

interface WebSearchProviderOption {
  apiKeyURL?: string;
  capabilities: readonly CapabilityFlag[];
  labelKey: TranslationKey;
  requiredField?: "api_key" | "base_url";
  value: WebSearchProvider;
}

const WEB_SEARCH_PROVIDERS: ReadonlyArray<WebSearchProviderOption> = [
  {
    apiKeyURL: "https://brave.com/search/api/",
    capabilities: ["country", "customBaseURL", "freshness", "privateNetwork", "searchLanguage"],
    labelKey: "settings.runtime.web_search_provider_brave",
    requiredField: "api_key",
    value: "brave",
  },
  {
    apiKeyURL: "https://app.tavily.com/",
    capabilities: ["customBaseURL", "extractDepth", "freshness", "privateNetwork", "providerExtract", "searchDepth"],
    labelKey: "settings.runtime.web_search_provider_tavily",
    requiredField: "api_key",
    value: "tavily",
  },
  {
    apiKeyURL: "https://dashboard.exa.ai/api-keys",
    capabilities: ["customBaseURL", "privateNetwork", "providerExtract"],
    labelKey: "settings.runtime.web_search_provider_exa",
    requiredField: "api_key",
    value: "exa",
  },
  {
    apiKeyURL: "https://www.firecrawl.dev/app",
    capabilities: ["customBaseURL", "privateNetwork", "providerExtract"],
    labelKey: "settings.runtime.web_search_provider_firecrawl",
    requiredField: "api_key",
    value: "firecrawl",
  },
  {
    capabilities: ["language", "privateNetwork"],
    labelKey: "settings.runtime.web_search_provider_searxng",
    requiredField: "base_url",
    value: "searxng",
  },
  {
    apiKeyURL: "https://www.anysearch.com/docs#quick-start",
    capabilities: ["country", "language"],
    labelKey: "settings.runtime.web_search_provider_anysearch",
    value: "anysearch",
  },
];

const COMMON_NUMBER_FIELDS = [
  { fallback: 5, idSuffix: "count", key: "default_count", labelKey: "settings.runtime.web_search_result_count", max: 20, min: 1 },
  { fallback: 20, idSuffix: "timeout", key: "timeout_seconds", labelKey: "settings.runtime.web_search_timeout", max: 120, min: 1 },
  { fallback: 900, idSuffix: "cache", key: "cache_ttl_seconds", labelKey: "settings.runtime.web_search_cache", max: 86400, min: 0 },
] as const;

const PROVIDER_TEXT_FIELDS = [
  { cap: "country", idSuffix: "country", key: "country", labelKey: "settings.runtime.web_search_country", placeholderKey: "settings.runtime.web_search_country_placeholder" },
  { cap: "language", idSuffix: "language", key: "language", labelKey: "settings.runtime.web_search_language", placeholderKey: "settings.runtime.web_search_language_placeholder" },
  { cap: "searchLanguage", idSuffix: "search-language", key: "search_language", labelKey: "settings.runtime.web_search_search_language", placeholderKey: "settings.runtime.web_search_search_language_placeholder" },
  { cap: "freshness", idSuffix: "freshness", key: "freshness", labelKey: "settings.runtime.web_search_freshness", placeholderKey: "settings.runtime.web_search_freshness_placeholder" },
] as const;

const DEPTH_FIELDS = [
  { cap: "searchDepth", key: "search_depth", titleKey: "settings.runtime.web_search_depth" },
  { cap: "extractDepth", key: "extract_depth", titleKey: "settings.runtime.web_search_extract_depth" },
] as const;

export function SettingsRuntimeSection() {
  const { t } = useI18n();
  const settings = useRuntimeSettingsController();

  return (
    <div className={cn(WORKSPACE_CONTENT_PAGE_CLASS_NAME, "flex flex-col")}>
      <WorkspaceContentHeader className="max-sm:hidden" title={t("settings.runtime.section_title")} />
      <section className={cn(SETTINGS_CONTENT_BODY_CLASS_NAME, "space-y-2.5")}>
        <PreferencesReliabilityNotice
          feedback={settings.preferencesFeedback ?? settings.runtimeFeedback}
          recovery={settings.preferencesFeedback ? settings.preferencesRecovery : undefined}
        />
        <div className={SETTINGS_CARD_CLASS_NAME}>
          <div className={SETTINGS_ROW_CLASS_NAME}>
            <div className={SETTINGS_TEXT_ROW_CLASS_NAME}>
              <div className="min-w-0">
                <h3 className={SETTINGS_ITEM_TITLE_CLASS_NAME}>{t("settings.runtime.kernel_title")}</h3>
              </div>
            </div>
            <UiSegmentedControl
              density="compact"
              disabled={settings.loading || settings.preferencesBusy || settings.nxsRuntimeChecking}
              onChange={settings.onRuntimeKindChange}
              options={AGENT_RUNTIME_KIND_OPTIONS.map((option) => ({ label: t(option.labelKey), value: option.value }))}
              stretch
              title={t("settings.runtime.kernel_label")}
              value={settings.runtimeKind}
            />
          </div>

          <div className={SETTINGS_DIVIDER_CLASS_NAME} />
          {settings.runtimeKind === "nxs" ? (
            <>
              <SettingsToggleRow
                checked={settings.toolSearchEnabled}
                description={t("settings.runtime.tool_search_description")}
                disabled={settings.loading || settings.preferencesBusy}
                onChange={settings.onToolSearchChange}
                title={t("settings.runtime.tool_search_title")}
              />
              <div className={SETTINGS_DIVIDER_CLASS_NAME} />
              <WebSearchRow
                apiKey={settings.webSearchAPIKey}
                disabled={settings.loading || settings.preferencesBusy}
                onAPIKeyChange={settings.onWebSearchAPIKeyChange}
                onPatch={settings.onWebSearchPatch}
                onProviderChange={settings.onWebSearchProviderChange}
                settings={settings.webSearch ?? { enabled: true, provider: DEFAULT_WEB_SEARCH_PROVIDER }}
              />
            </>
          ) : (
            <div className={SETTINGS_ROW_CLASS_NAME}>
              <div className={SETTINGS_TEXT_ROW_CLASS_NAME}>
                <p className={SETTINGS_ITEM_DESCRIPTION_CLASS_NAME}>{t("settings.runtime.no_settings")}</p>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function WebSearchRow({
  apiKey,
  disabled,
  onAPIKeyChange,
  onPatch,
  onProviderChange,
  settings,
}: {
  apiKey: string;
  disabled: boolean;
  onAPIKeyChange: (value: string) => void;
  onPatch: (patch: Partial<WebSearchSettings>) => void;
  onProviderChange: (provider: WebSearchProvider) => void;
  settings: WebSearchSettings;
}) {
  const { t } = useI18n();
  const webSearchId = useId();
  const [draft, setDraft] = useState(settings);
  const [anySearchContentTypesText, setAnySearchContentTypesText] = useState("");
  const [anySearchParamsText, setAnySearchParamsText] = useState("{}");
  const [anySearchParamsError, setAnySearchParamsError] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    setDraft(settings);
    setAnySearchContentTypesText((settings.anysearch?.content_types ?? []).join(", "));
    setAnySearchParamsText(JSON.stringify(settings.anysearch?.params ?? {}, null, 2));
    setAnySearchParamsError(false);
  }, [settings]);

  const provider = WEB_SEARCH_PROVIDERS.find((item) => item.value === draft.provider)
    ?? WEB_SEARCH_PROVIDERS.find((item) => item.value === DEFAULT_WEB_SEARCH_PROVIDER)
    ?? WEB_SEARCH_PROVIDERS[0];
  const hasCap = (flag: CapabilityFlag) => provider.capabilities.includes(flag);
  const apiKeyRequired = provider.requiredField === "api_key";
  const apiKeySupported = apiKeyRequired || provider.value === "anysearch";
  const baseURLRequired = provider.requiredField === "base_url";
  const showCustomBaseURL = hasCap("customBaseURL") || (provider.value === "anysearch" && draft.base_url !== "");

  const patchDraft = (patch: Partial<WebSearchSettings>) => setDraft((current) => ({ ...current, ...patch }));
  const commitPatch = (patch: Partial<WebSearchSettings>) => {
    patchDraft(patch);
    onPatch(patch);
  };
  const commitText = (key: "base_url" | "country" | "freshness" | "language" | "search_language") => {
    commitPatch({ [key]: draft[key]?.trim() ?? "" });
  };
  const commitNumber = (
    key: "cache_ttl_seconds" | "default_count" | "timeout_seconds",
    fallback: number,
    min: number,
    max: number,
  ) => {
    const raw = draft[key];
    const value = raw === undefined || !Number.isFinite(raw) ? fallback : Math.min(max, Math.max(min, Math.round(raw)));
    commitPatch({ [key]: value });
  };
  const patchAnySearch = (patch: Partial<AnySearchSettings>) => commitPatch({ anysearch: { ...draft.anysearch, ...patch } });
  const depthOptions = [
    { label: t("settings.runtime.web_search_basic"), value: "basic" },
    { label: t("settings.runtime.web_search_advanced"), value: "advanced" },
  ];

  return (
    <>
      <div className={SETTINGS_ROW_CLASS_NAME}>
        <div className={SETTINGS_TEXT_ROW_CLASS_NAME}>
          <div className="min-w-0">
            <h3 className={SETTINGS_ITEM_TITLE_CLASS_NAME}>{t("settings.runtime.web_search_title")}</h3>
          </div>
        </div>
        <UiSelectMenu
          ariaLabel={t("settings.runtime.web_search_provider")}
          disabled={disabled}
          id={`${webSearchId}-provider`}
          onChange={(value) => {
            const nextProvider = value as WebSearchProvider;
            setDraft((current) => ({ ...current, enabled: nextProvider === DEFAULT_WEB_SEARCH_PROVIDER, provider: nextProvider }));
            onProviderChange(nextProvider);
          }}
          options={WEB_SEARCH_PROVIDERS.map((item) => ({ label: t(item.labelKey), value: item.value }))}
          placement="bottom"
          size="sm"
          value={draft.provider ?? DEFAULT_WEB_SEARCH_PROVIDER}
        />
      </div>
      <div className={SETTINGS_DIVIDER_CLASS_NAME} />
      <div className="px-4 pb-2 pt-2">
        <div className="grid gap-2 md:grid-cols-2">
          <div className="md:col-span-2">
            {apiKeySupported ? (
              <WebSearchAPIKeyField
                apiKey={apiKey}
                apiKeyConfigured={settings.api_key_configured === true}
                apiKeyMasked={settings.api_key_masked ?? ""}
                disabled={disabled}
                key={provider.value}
                onChange={onAPIKeyChange}
                provider={provider}
                required={apiKeyRequired}
              />
            ) : baseURLRequired ? (
              <UiField htmlFor={`${webSearchId}-base-url`} label={t("settings.runtime.web_search_base_url")}>
                <UiInput
                  controlSize="md"
                  disabled={disabled}
                  id={`${webSearchId}-base-url`}
                  onBlur={() => commitText("base_url")}
                  onChange={(event) => patchDraft({ base_url: event.target.value })}
                  placeholder={t("settings.runtime.web_search_base_url_placeholder")}
                  required
                  value={draft.base_url ?? ""}
                  variant="surface"
                />
              </UiField>
            ) : (
              <div className={cn("flex min-h-9 items-center", getUiTypographyClassName({ role: "caption", tone: "soft" }))}>
                {t("settings.runtime.web_search_no_extra_config")}
              </div>
            )}
          </div>
        </div>

        <div className="mt-2 flex justify-end border-t border-(--divider-subtle-color) pt-1.5">
          <UiButton
            aria-controls={`${webSearchId}-more`}
            aria-expanded={moreOpen}
            disabled={disabled}
            onClick={() => setMoreOpen((current) => !current)}
            size="xs"
            variant="text"
          >
            <SlidersHorizontal className="h-3 w-3" />
            {t("settings.runtime.web_search_more")}
            {moreOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </UiButton>
        </div>

        {moreOpen ? (
          <div className="grid gap-2 border-t border-(--divider-subtle-color) pt-2 md:grid-cols-2" id={`${webSearchId}-more`}>
            {showCustomBaseURL ? (
              <UiField
                className="md:col-span-2"
                htmlFor={`${webSearchId}-base-url`}
                label={t("settings.runtime.web_search_custom_base_url")}
              >
                <UiInput
                  controlSize="sm"
                  disabled={disabled}
                  id={`${webSearchId}-base-url`}
                  onBlur={() => commitText("base_url")}
                  onChange={(event) => patchDraft({ base_url: event.target.value })}
                  placeholder={t("settings.runtime.web_search_custom_base_url_placeholder")}
                  value={draft.base_url ?? ""}
                  variant="surface"
                />
              </UiField>
            ) : null}

            <SettingsSubsectionTitle>{t("settings.runtime.web_search_common_settings")}</SettingsSubsectionTitle>
            {COMMON_NUMBER_FIELDS.map((field) => (
              <UiField htmlFor={`${webSearchId}-${field.idSuffix}`} key={field.key} label={t(field.labelKey)}>
                <UiInput
                  controlSize="sm"
                  disabled={disabled}
                  id={`${webSearchId}-${field.idSuffix}`}
                  max={field.max}
                  min={field.min}
                  onBlur={() => commitNumber(field.key, field.fallback, field.min, field.max)}
                  onChange={(event) => patchDraft({ [field.key]: Number(event.target.value) })}
                  type="number"
                  value={draft[field.key] ?? field.fallback}
                  variant="surface"
                />
              </UiField>
            ))}

            <SettingsSubsectionTitle>
              {t("settings.runtime.web_search_provider_settings")} · {t(provider.labelKey)}
            </SettingsSubsectionTitle>
            {PROVIDER_TEXT_FIELDS.filter((field) => hasCap(field.cap)).map((field) => (
              <UiField htmlFor={`${webSearchId}-${field.idSuffix}`} key={field.key} label={t(field.labelKey)}>
                <UiInput
                  controlSize="sm"
                  disabled={disabled}
                  id={`${webSearchId}-${field.idSuffix}`}
                  onBlur={() => commitText(field.key)}
                  onChange={(event) => patchDraft({ [field.key]: event.target.value })}
                  placeholder={t(field.placeholderKey)}
                  value={draft[field.key] ?? ""}
                  variant="surface"
                />
              </UiField>
            ))}

            {DEPTH_FIELDS.filter((field) => hasCap(field.cap)).map((field) => (
              <UiSegmentedControl
                density="compact"
                disabled={disabled}
                key={field.key}
                onChange={(value) => commitPatch({ [field.key]: value as "basic" | "advanced" })}
                options={depthOptions}
                showLabel
                stretch
                title={t(field.titleKey)}
                value={draft[field.key] ?? "basic"}
              />
            ))}

            {hasCap("privateNetwork") ? (
              <UiCheckboxRow
                checked={draft.allow_private_network === true}
                density="compact"
                disabled={disabled}
                icon={<ShieldCheck className="h-3.5 w-3.5" />}
                label={t("settings.runtime.web_search_private_network")}
                onChange={(checked) => commitPatch({ allow_private_network: checked })}
              />
            ) : null}
            {hasCap("providerExtract") ? (
              <UiCheckboxRow
                checked={draft.use_provider_extract === true}
                density="compact"
                disabled={disabled}
                label={t("settings.runtime.web_search_provider_extract")}
                onChange={(checked) => commitPatch({ use_provider_extract: checked })}
              />
            ) : null}

            {provider.value === "anysearch" ? (
              <>
                {(["domain", "tag"] as const).map((field) => (
                  <UiField
                    htmlFor={`${webSearchId}-${field}`}
                    key={field}
                    label={t(`settings.runtime.web_search_anysearch_${field}` as TranslationKey)}
                  >
                    <UiInput
                      controlSize="sm"
                      disabled={disabled}
                      id={`${webSearchId}-${field}`}
                      onBlur={() => patchAnySearch({ [field]: draft.anysearch?.[field]?.trim() ?? "" })}
                      onChange={(event) => patchDraft({ anysearch: { ...draft.anysearch, [field]: event.target.value } })}
                      placeholder={t(`settings.runtime.web_search_anysearch_${field}_placeholder` as TranslationKey)}
                      value={draft.anysearch?.[field] ?? ""}
                      variant="surface"
                    />
                  </UiField>
                ))}
                <UiField htmlFor={`${webSearchId}-content-types`} label={t("settings.runtime.web_search_anysearch_content_types")}>
                  <UiInput
                    controlSize="sm"
                    disabled={disabled}
                    id={`${webSearchId}-content-types`}
                    onBlur={() => patchAnySearch({
                      content_types: anySearchContentTypesText.split(",").map((item) => item.trim()).filter(Boolean),
                    })}
                    onChange={(event) => setAnySearchContentTypesText(event.target.value)}
                    placeholder={t("settings.runtime.web_search_anysearch_content_types_placeholder")}
                    value={anySearchContentTypesText}
                    variant="surface"
                  />
                </UiField>
                <UiField
                  className="md:col-span-2"
                  error={anySearchParamsError ? [
                    t("settings.runtime.web_search_anysearch_params_invalid"),
                    t("settings.runtime.web_search_anysearch_params_invalid_impact"),
                    t("settings.runtime.web_search_anysearch_params_invalid_next_step"),
                  ].join(" ") : undefined}
                  htmlFor={`${webSearchId}-params`}
                  label={t("settings.runtime.web_search_anysearch_params")}
                >
                  <UiTextarea
                    controlSize="sm"
                    disabled={disabled}
                    id={`${webSearchId}-params`}
                    onBlur={() => {
                      const value = anySearchParamsText.trim();
                      if (value === "") {
                        setAnySearchParamsError(false);
                        patchAnySearch({ params: undefined });
                        return;
                      }
                      try {
                        const parsed: unknown = JSON.parse(value);
                        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
                          throw new Error("params must be an object");
                        }
                        setAnySearchParamsError(false);
                        patchAnySearch({ params: parsed as Record<string, unknown> });
                      } catch {
                        setAnySearchParamsError(true);
                      }
                    }}
                    onChange={(event) => setAnySearchParamsText(event.target.value)}
                    placeholder={t("settings.runtime.web_search_anysearch_params_placeholder")}
                    textRole="code"
                    value={anySearchParamsText}
                    variant="surface"
                  />
                </UiField>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}

function WebSearchAPIKeyField({
  apiKey,
  apiKeyConfigured,
  apiKeyMasked,
  disabled,
  onChange,
  provider,
  required = false,
}: {
  apiKey: string;
  apiKeyConfigured: boolean;
  apiKeyMasked: string;
  disabled: boolean;
  onChange: (value: string) => void;
  provider: WebSearchProviderOption;
  required?: boolean;
}) {
  const { t } = useI18n();
  const fieldId = useId();
  const [draftAPIKey, setDraftAPIKey] = useState(apiKey);
  useEffect(() => setDraftAPIKey(apiKey), [apiKey, apiKeyConfigured]);

  return (
    <UiField htmlFor={fieldId} label={t("settings.runtime.web_search_api_key")}>
      <div className="flex gap-2">
        <UiInput
          className="min-w-0 flex-1"
          controlSize="md"
          disabled={disabled}
          id={fieldId}
          onBlur={() => {
            const value = draftAPIKey.trim();
            if (value !== "") {
              setDraftAPIKey("");
              onChange(value);
            }
          }}
          onChange={(event) => setDraftAPIKey(event.target.value)}
          placeholder={apiKeyConfigured
            ? apiKeyMasked || t("settings.runtime.web_search_api_key_configured")
            : required
              ? t("settings.runtime.web_search_api_key_placeholder")
              : t("settings.runtime.web_search_api_key_optional_placeholder")}
          required={required}
          type="password"
          value={draftAPIKey}
          variant="surface"
        />
        {apiKeyConfigured ? (
          <UiIconButton
            aria-label={t("settings.runtime.web_search_api_key_clear")}
            className="shrink-0"
            disabled={disabled}
            onClick={() => {
              setDraftAPIKey("");
              onChange("");
            }}
            size="lg"
            tone="danger"
            tooltip={t("settings.runtime.web_search_api_key_clear")}
            variant="ghost"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </UiIconButton>
        ) : null}
      </div>
      {provider.apiKeyURL ? (
        <a
          className={cn(
            "inline-flex items-center gap-1 hover:underline",
            getUiTypographyClassName({ role: "supporting", tone: "brand" }),
          )}
          href={provider.apiKeyURL}
          rel="noreferrer"
          target="_blank"
        >
          {t("settings.runtime.web_search_api_key_get", { provider: t(provider.labelKey) })}
          <ExternalLink className="h-3 w-3" />
        </a>
      ) : null}
    </UiField>
  );
}

function SettingsSubsectionTitle({ children }: { children: ReactNode }) {
  return (
    <h4 className={cn(
      "md:col-span-2 flex items-center gap-1.5 border-t border-(--divider-subtle-color) pt-3",
      getUiTypographyClassName({ role: "supporting", tone: "default", weight: "medium" }),
    )}>
      {children}
    </h4>
  );
}
