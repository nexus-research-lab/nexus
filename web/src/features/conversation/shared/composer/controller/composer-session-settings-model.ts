// INPUT: Agent 默认选项、Session 运行时设置、Provider 选项目录与当前翻译器。
// OUTPUT: 继承的权限与模型选择、模型标签、可用思考强度与权限模式文案、字符串集合比较。
// POS: Composer Session 设置的纯投影；不持有 React 状态，也不读取或修改 Session。

import { getInitialAgentOptions } from "@/config/runtime-options";
import { AGENT_PERMISSION_MODES, DEFAULT_AGENT_PERMISSION_MODE } from "@/lib/agent-options";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { ProviderOptionsResponse, SessionEffortLevel } from "@/types/capability/provider";

import type { ComposerSessionSettingsTarget } from "../composer-model";

export function resolveInheritedPermission(
  target?: ComposerSessionSettingsTarget,
): string {
  const globalMode = getInitialAgentOptions().permission_mode;
  return target?.defaultPermissionMode?.trim()
    || globalMode?.trim()
    || DEFAULT_AGENT_PERMISSION_MODE;
}

interface InheritedModelSelection {
  label: string;
  model: string;
  provider: string;
}

export function resolveInheritedModelSelection(
  target: ComposerSessionSettingsTarget | undefined,
  options: ProviderOptionsResponse | null,
): InheritedModelSelection {
  const provider = target?.defaultProvider?.trim();
  const model = target?.defaultModel?.trim();
  if (provider && model) {
    return {
      label: resolveModelLabel(provider, model, options),
      model,
      provider,
    };
  }
  const selection = options?.default_selection;
  if (selection) {
    return {
      label: selection.model_display_name || selection.model || "—",
      model: selection.model,
      provider: selection.provider,
    };
  }
  return {
    label: model || "—",
    model: model || "",
    provider: provider || "",
  };
}

export function resolveModelLabel(
  providerValue: string,
  modelValue: string,
  options: ProviderOptionsResponse | null,
): string {
  const provider = options?.items.find(
    (candidate) => candidate.provider === providerValue,
  );
  const model = provider?.models.find(
    (candidate) => candidate.model_id === modelValue,
  );
  return model?.display_name || modelValue || "—";
}

export function resolveModelEffortLevels(
  providerValue: string,
  modelValue: string,
  options: ProviderOptionsResponse | null,
): SessionEffortLevel[] {
  const provider = options?.items.find(
    (candidate) => candidate.provider === providerValue,
  );
  const model = provider?.models.find(
    (candidate) => candidate.model_id === modelValue,
  );
  return model?.guidance?.effort_levels ?? [];
}

export function permissionModeLabel(
  value: string,
  t: ReturnType<typeof useI18n>["t"],
): string {
  const mode = AGENT_PERMISSION_MODES.find(
    (candidate) => candidate.value === value,
  );
  return mode ? t(mode.labelKey) : value || "—";
}

export function sameStringSet(left: string[], right: string[]): boolean {
  return left.length === right.length
    && left.every((value) => right.includes(value));
}
