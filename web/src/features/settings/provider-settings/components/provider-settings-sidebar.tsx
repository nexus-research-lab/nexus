/**
 * INPUT: Provider 预设、已配置记录、当前选择与目录动作。
 * OUTPUT: 桌面纵向侧栏；窄屏上方双列、限高可滚动的服务目录。
 * POS: Provider 工作区的对象选择面，不承载配置表单。
 */
"use client";

import { UiTooltip } from "@/shared/ui/overlay/tooltip";
import { ArrowDownToLine, Loader2, Plus, Trash2 } from "lucide-react";

import { UiBadge } from "@/shared/ui/display/badge";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiIconButton } from "@/shared/ui/button/button";
import { getUiSpinnerClassName } from "@/shared/ui/display/spinner-styles";
import {
  SettingsNavigationButton,
} from "@/features/settings/shared/settings-panel-ui";
import type {
  ProviderConfigRecord,
  ProviderPreset,
} from "@/types/capability/provider";

import { ProviderIcon } from "./provider-settings-icon";
import {
  getProviderTitle,
  isCustomProviderRecord,
  providerHasActiveConfig,
} from "../model/provider-config-model";
import { presetIsConfigurable } from "../model/provider-preset-model";
import type { ProviderPendingAction } from "../actions/provider-pending-action";

interface ProviderSettingsSidebarProps {
  configuredByPreset: Map<string, ProviderConfigRecord>;
  customProviders: ProviderConfigRecord[];
  draftPresetKey: string;
  isCreating: boolean;
  isEditing: boolean;
  loading: boolean;
  onCreateFromPreset: (presetKey: string) => void;
  onOpenCCSwitchImport: () => void;
  onRequestDeleteProvider: (item: ProviderConfigRecord) => void;
  onSelectProvider: (provider: string) => void;
  pendingAction: ProviderPendingAction | null;
  presetSidebarItems: ProviderPreset[];
  selectedProvider: string | null;
  showCCSwitchImport: boolean;
}

export function ProviderSettingsSidebar({
  configuredByPreset,
  customProviders,
  draftPresetKey,
  isCreating,
  isEditing,
  loading,
  onCreateFromPreset,
  onOpenCCSwitchImport,
  onRequestDeleteProvider,
  onSelectProvider,
  pendingAction,
  presetSidebarItems,
  selectedProvider,
  showCCSwitchImport,
}: ProviderSettingsSidebarProps) {
  const { t } = useI18n();

  return (
    <aside
      className="min-h-0 w-full max-w-full shrink-0 border-b border-(--divider-subtle-color) pb-2 @min-[720px]/provider:w-[240px] @min-[720px]/provider:border-b-0 @min-[720px]/provider:border-r @min-[720px]/provider:pb-0 @min-[720px]/provider:pr-3"
    >
      <div className="soft-scrollbar max-h-[180px] min-h-0 overflow-y-auto @min-[720px]/provider:mr-[-12px] @min-[720px]/provider:h-full @min-[720px]/provider:max-h-none">
        {loading ? (
          <div role="status" aria-label={t("common.loading")} className="flex min-h-[180px] items-center justify-center text-(--text-soft)">
            <Loader2
              aria-hidden="true"
              className={getUiSpinnerClassName({ size: "md", tone: "muted" })}
            />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1 py-2 @min-[720px]/provider:block @min-[720px]/provider:space-y-1">
            <div className="col-span-2 mb-2 grid grid-cols-2 gap-1 border-b border-(--divider-subtle-color) pb-2 @min-[720px]/provider:block @min-[720px]/provider:space-y-1">
              <SettingsNavigationButton
                active={isCreating && draftPresetKey === "custom"}
                onClick={() => onCreateFromPreset("custom")}
                size="lg"
              >
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center radius-control-md border border-dashed border-(--surface-interactive-active-border) text-primary">
                  <Plus className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate">{t("settings.providers.custom_provider")}</span>
              </SettingsNavigationButton>

              {showCCSwitchImport ? (
                <SettingsNavigationButton
                  onClick={onOpenCCSwitchImport}
                  size="lg"
                >
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center radius-control-md border border-(--divider-subtle-color) bg-(--surface-muted-background) text-(--icon-muted)">
                    <ArrowDownToLine className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{t("settings.providers.ccswitch_action")}</span>
                </SettingsNavigationButton>
              ) : null}
            </div>

            {presetSidebarItems.map((preset) => {
              const item = configuredByPreset.get(preset.preset_key);
              const isActive = item
                ? item.provider === selectedProvider && isEditing
                : isCreating && draftPresetKey === preset.preset_key;
              const isUnsupportedPreset = !presetIsConfigurable(preset);
              return (
                <SettingsNavigationButton
                  active={isActive}
                  disabled={isUnsupportedPreset}
                  key={preset.preset_key}
                  onClick={() => {
                    if (isUnsupportedPreset) {
                      return;
                    }
                    if (item) {
                      onSelectProvider(item.provider);
                    } else {
                      onCreateFromPreset(preset.preset_key);
                    }
                  }}
                  size="lg"
                >
                  <ProviderIcon
                    active={!isUnsupportedPreset && providerHasActiveConfig(item)}
                    name={preset.display_name}
                    presetKey={preset.preset_key}
                  />
                  <UiTooltip label={preset.display_name}><span className="min-w-0 flex-1 truncate" >{preset.display_name}</span></UiTooltip>
                  {isUnsupportedPreset ? (
                    <UiBadge shape="pill" size="xs" tone="idle">
                      {t("settings.providers.unsupported_badge")}
                    </UiBadge>
                  ) : null}
                </SettingsNavigationButton>
              );
            })}

            {customProviders.map((item) => {
              const isActive = item.provider === selectedProvider && isEditing;
              const canShowDelete = isCustomProviderRecord(item) && item.can_manage;
              return (
                <div
                  className="group/item relative min-w-0"
                  key={item.provider}
                >
                  <SettingsNavigationButton
                    active={isActive}
                    className={canShowDelete ? "pr-9" : undefined}
                    onClick={() => onSelectProvider(item.provider)}
                    size="lg"
                  >
                    <ProviderIcon
                      active={providerHasActiveConfig(item)}
                      name={getProviderTitle(item)}
                      presetKey={item.preset_key}
                    />
                    <UiTooltip label={getProviderTitle(item)}><span className="min-w-0 flex-1 truncate" >{getProviderTitle(item)}</span></UiTooltip>
                  </SettingsNavigationButton>
                  {canShowDelete ? (
                    <div className="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 group-hover/item:opacity-100 group-focus-within/item:opacity-100 [@media(hover:none)]:opacity-100">
                      <UiIconButton
                        aria-label={`${t("settings.providers.delete_provider")}: ${getProviderTitle(item)}`}
                        disabled={pendingAction !== null}
                        onClick={() => onRequestDeleteProvider(item)}
                        size="xs"
                        variant="ghost"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </UiIconButton>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
