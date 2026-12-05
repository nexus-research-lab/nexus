/**
 * INPUT: Provider 预设、协议格式、配置记录与当前 Agent runtime 类型。
 * OUTPUT: Onboarding 向导与 Provider Settings 共用的协议判断、预设端点规则与版本校验。
 * POS: Provider 领域基础纯模型；不持有状态、不发起网络请求。
 */
import type {
  ProviderApiFormat,
  ProviderConfigRecord,
  ProviderPreset,
  ProviderPresetFormat,
} from "@/types/capability/provider";
import type { AgentRuntimeKind } from "@/types/settings/preferences";

export const DEFAULT_AGENT_API_FORMAT: ProviderApiFormat = "anthropic_messages";

export const SUPPORTED_AGENT_API_FORMATS = new Set<ProviderApiFormat>([
  "anthropic_messages",
  "chat_completions",
  "responses",
]);

export function isLLMFormat(format: ProviderPresetFormat): boolean {
  return format.provider_kind
    ? format.provider_kind === "llm"
    : SUPPORTED_AGENT_API_FORMATS.has(format.api_format);
}

export function isRuntimeCompatibleFormat(
  apiFormat: ProviderApiFormat,
  runtimeKind: AgentRuntimeKind,
): boolean {
  return apiFormat === "anthropic_messages"
    || (runtimeKind === "nxs" && (apiFormat === "chat_completions" || apiFormat === "responses"));
}

export function getPresetFormat(
  preset: ProviderPreset | null,
  apiFormat?: ProviderApiFormat,
): ProviderPresetFormat | null {
  if (!preset) return null;
  const targetFormat = apiFormat ?? preset.default_api_format;
  return preset.formats.find((item) => item.api_format === targetFormat)
    ?? preset.formats[0]
    ?? null;
}

export function presetUsesBuiltinEndpoint(preset: ProviderPreset | null): boolean {
  return preset?.endpoint_mode === "fixed";
}

export function presetUsesCustomModelsPath(preset: ProviderPreset | null): boolean {
  return preset?.endpoint_mode === "custom";
}

export function findManageablePresetProvider(
  providers: readonly ProviderConfigRecord[],
  presetKey: string,
): ProviderConfigRecord | null {
  return providers.find((provider) => provider.can_manage && provider.preset_key === presetKey) ?? null;
}

export function isValidConfigurationVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
