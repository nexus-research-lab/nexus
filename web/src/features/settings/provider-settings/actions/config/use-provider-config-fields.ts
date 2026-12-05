import { useCallback, type Dispatch, type SetStateAction } from "react";

import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import type {
  ProviderApiFormat,
  ProviderKind,
  ProviderPreset,
  ProviderPresetFormat,
} from "@/types/capability/provider";

import { normalizeCustomProviderKey } from "../../model/provider-config-model";
import {
  DEFAULT_AGENT_API_FORMAT,
  formatSupportsProviderKind,
  getPresetFormat,
  getSupportedPresetFormat,
  presetAllowsNonRuntimeConfig,
  presetUsesBuiltinEndpoint,
  presetUsesCustomModelsPath,
} from "../../model/provider-preset-model";
import type { FeedbackState, ProviderDraft } from "../../model/provider-settings-types";

const DEFAULT_FORMAT_BY_PROVIDER_KIND: Record<ProviderKind, ProviderApiFormat> = {
  image_generation: "chat_completions",
  llm: DEFAULT_AGENT_API_FORMAT,
};

function projectFormatPatch(
  draft: ProviderDraft,
  preset: ProviderPreset | null,
  format: ProviderPresetFormat | null,
  fallbackApiFormat: ProviderApiFormat,
) {
  return {
    api_format: format?.api_format ?? fallbackApiFormat,
    base_url: presetUsesBuiltinEndpoint(preset) ? (format?.base_url ?? draft.base_url) : draft.base_url,
    models_path: presetUsesCustomModelsPath(preset) ? draft.models_path : (format?.models_path ?? draft.models_path),
  };
}

interface UseProviderConfigFieldsOptions {
  currentPreset: ProviderPreset | null;
  draft: ProviderDraft;
  isCreating: boolean;
  setFeedback: Dispatch<SetStateAction<FeedbackState | null>>;
  t: I18nContextValue["t"];
  updateDraft: (patch: Partial<ProviderDraft>) => void;
}

export function useProviderConfigFields({
  currentPreset,
  draft,
  isCreating,
  setFeedback,
  t,
  updateDraft,
}: UseProviderConfigFieldsOptions) {
  const canSelectNonRuntimeFormat = draft.provider_kind === "llm" && presetAllowsNonRuntimeConfig(currentPreset);

  const handleProviderDisplayNameChange = useCallback((displayName: string) => {
    updateDraft({
      display_name: displayName,
      provider: isCreating ? normalizeCustomProviderKey(displayName) : draft.provider,
    });
  }, [draft.provider, isCreating, updateDraft]);

  const handleProviderKindChange = useCallback((value: string) => {
    const providerKind = value as ProviderKind;
    const currentFormat = getPresetFormat(currentPreset, draft.api_format);
    const resolvedFormat = currentFormat && formatSupportsProviderKind(currentFormat, providerKind)
      ? currentFormat
      : getSupportedPresetFormat(currentPreset, providerKind);
    updateDraft({
      provider_kind: providerKind,
      ...projectFormatPatch(draft, currentPreset, resolvedFormat, DEFAULT_FORMAT_BY_PROVIDER_KIND[providerKind]),
    });
  }, [currentPreset, draft, updateDraft]);

  const handleApiFormatChange = useCallback((value: string) => {
    const apiFormat = value as ProviderApiFormat;
    const format = getPresetFormat(currentPreset, apiFormat);
    if (!canSelectNonRuntimeFormat && !(format && formatSupportsProviderKind(format, draft.provider_kind))) {
      setFeedback({
        impact: t("state.validation_failure_impact"),
        title: t("settings.providers.api_format_unsupported_message"),
        tone: "error",
      });
      return;
    }
    updateDraft(projectFormatPatch(draft, currentPreset, format, apiFormat));
  }, [canSelectNonRuntimeFormat, currentPreset, draft, setFeedback, t, updateDraft]);

  return {
    canSelectNonRuntimeFormat,
    handleApiFormatChange,
    handleProviderDisplayNameChange,
    handleProviderKindChange,
  };
}
