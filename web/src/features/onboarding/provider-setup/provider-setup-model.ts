import {
  findManageablePresetProvider,
  isLLMFormat,
  isRuntimeCompatibleFormat,
} from "@/entities/provider/provider-core";
import type {
  ProviderConfigRecord,
  ProviderPreset,
  ProviderPresetFormat,
} from "@/types/capability/provider";
import type { AgentRuntimeKind } from "@/types/settings/preferences";

export { findManageablePresetProvider };

// 初始化时优先展示国内可直接获取 API Key 的服务；未列入的预设保持服务端目录顺序。
const DOMESTIC_PROVIDER_ORDER = [
  "deepseek", "qwen-token-plan", "minimax-token-plan", "glm-coding-plan",
  "kimi-code", "volcengine-coding-plan", "doubao", "dashscope", "modelscope",
] as const;
const DOMESTIC_PROVIDER_RANK = new Map<string, number>(
  DOMESTIC_PROVIDER_ORDER.map((presetKey, index) => [presetKey, index]),
);

export interface ProviderSetupPreset {
  format: ProviderPresetFormat;
  preset: ProviderPreset;
}

/** 初始化向导只投影能直接作为当前 Agent 对话模型的预设；图片 Provider、未知协议和 custom 入口留给完整 Settings 页面。 */
export function listProviderSetupPresets(
  presets: readonly ProviderPreset[],
  runtimeKind: AgentRuntimeKind,
  providers: readonly ProviderConfigRecord[] = [],
): ProviderSetupPreset[] {
  return presets
    .filter((preset) => preset.preset_key !== "custom")
    .map((preset) => {
      const configured = findManageablePresetProvider(providers, preset.preset_key);
      const format = resolveProviderSetupFormat(preset, runtimeKind, configured?.api_format);
      return format ? { format, preset } : null;
    })
    .filter((item): item is ProviderSetupPreset => item !== null)
    .sort((left, right) => {
      const l = DOMESTIC_PROVIDER_RANK.get(left.preset.preset_key) ?? Number.MAX_SAFE_INTEGER;
      const r = DOMESTIC_PROVIDER_RANK.get(right.preset.preset_key) ?? Number.MAX_SAFE_INTEGER;
      return l - r;
    });
}

/** 初始化向导只暴露当前 Agent runtime 可直接使用的自定义 LLM 协议。 */
export function listCustomProviderSetupFormats(
  presets: readonly ProviderPreset[],
  runtimeKind: AgentRuntimeKind,
): ProviderSetupPreset[] {
  const customPreset = presets.find((preset) => preset.preset_key === "custom");
  if (!customPreset) return [];
  return customPreset.formats
    .filter((format) => isLLMFormat(format) && isRuntimeCompatibleFormat(format.api_format, runtimeKind))
    .map((format) => ({ format, preset: customPreset }));
}

export function resolveProviderSetupFormat(
  preset: ProviderPreset,
  runtimeKind: AgentRuntimeKind,
  preferredAPIFormat?: ProviderPresetFormat["api_format"],
): ProviderPresetFormat | null {
  const compatible = preset.formats.filter(
    (format) => isLLMFormat(format) && isRuntimeCompatibleFormat(format.api_format, runtimeKind),
  );
  return compatible.find((format) => format.api_format === preferredAPIFormat)
    ?? compatible.find((format) => format.api_format === preset.default_api_format)
    ?? compatible[0]
    ?? null;
}

export function selectInitialProviderSetupPreset(
  presets: readonly ProviderSetupPreset[],
  providers: readonly ProviderConfigRecord[],
): ProviderSetupPreset | null {
  let firstConfigured: ProviderSetupPreset | null = null;
  for (const preset of presets) {
    const provider = findManageablePresetProvider(providers, preset.preset.preset_key);
    if (!provider) continue;
    if (provider.enabled) return preset;
    firstConfigured ??= preset;
  }
  return firstConfigured ?? presets[0] ?? null;
}
