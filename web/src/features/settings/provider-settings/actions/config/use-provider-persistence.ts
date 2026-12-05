// INPUT: Provider 草稿、持久配置及串行命令入口。
// OUTPUT: 保存、独立启停和显式清除凭证命令，保留未知写入结果的反馈。
// POS: Provider 配置事务编排；启停不改凭证，清除凭证同时停用服务。
import { useCallback, useMemo, type Dispatch, type SetStateAction } from "react";

import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import type { ProviderConfigRecord, ProviderPreset } from "@/types/capability/provider";

import {
  buildProviderCreatePayload,
  buildProviderEnabledPayload,
  buildProviderUpdatePayload,
  getProviderDraftError,
  providerDraftHasChanges,
} from "../../model/provider-config-model";
import {
  buildProviderCommittedRefreshFeedback,
  buildProviderErrorFeedback,
  buildProviderValidationFeedback,
} from "../../model/provider-feedback-model";
import type { FeedbackState, ProviderDraft } from "../../model/provider-settings-types";
import type { ProviderSettingsApi } from "../../provider-settings-api";
import type { RunProviderCommand } from "../provider-pending-action";

export interface ProviderPersistResult {
  changed: boolean;
  record: ProviderConfigRecord;
}

export type PersistProvider = (options?: {
  enabled?: boolean;
  showError?: boolean;
}) => Promise<ProviderPersistResult | null>;

interface UseProviderPersistenceOptions {
  currentPreset: ProviderPreset | null;
  draft: ProviderDraft;
  isCreating: boolean;
  isEditing: boolean;
  isEmptyMode: boolean;
  providerApi: Pick<ProviderSettingsApi, "createConfig" | "updateConfig">;
  refreshAll: (preferredProvider?: string | null) => Promise<boolean>;
  runCommand: RunProviderCommand;
  selectedCanManage: boolean;
  selectedRecord: ProviderConfigRecord | null;
  setFeedback: Dispatch<SetStateAction<FeedbackState | null>>;
  t: I18nContextValue["t"];
  updateDraft: (patch: Partial<ProviderDraft>) => void;
  visibilityScope: ProviderConfigRecord["visibility"];
}

export function useProviderPersistence({
  currentPreset,
  draft,
  isCreating,
  isEditing,
  isEmptyMode,
  providerApi,
  refreshAll,
  runCommand,
  selectedCanManage,
  selectedRecord,
  setFeedback,
  t,
  updateDraft,
  visibilityScope,
}: UseProviderPersistenceOptions) {
  const canSave = useMemo(() => (
    !isEmptyMode && selectedCanManage && getProviderDraftError(draft, currentPreset, isCreating, t) === null
  ), [currentPreset, draft, isCreating, isEmptyMode, selectedCanManage, t]);

  const reportSaveError = useCallback((error: unknown) => {
    const failure = buildProviderErrorFeedback(
      error,
      t("settings.providers.save_failed_title"),
      t("settings.providers.check_config_retry"),
      t,
    );
    setFeedback(failure);
    return failure;
  }, [setFeedback, t]);

  const refreshOrReportCommittedFailure = useCallback(async (provider: string) => {
    if (await refreshAll(provider)) return true;
    setFeedback(buildProviderCommittedRefreshFeedback(
      t("settings.providers.refresh_after_change_failed_message"),
      t,
    ));
    return false;
  }, [refreshAll, setFeedback, t]);

  const persistProvider = useCallback<PersistProvider>(async (options) => {
    const nextDraft = options?.enabled === undefined ? draft : { ...draft, enabled: options.enabled };
    if (isEmptyMode) return null;
    if (isEditing && selectedRecord?.can_manage === false) {
      return { changed: false, record: selectedRecord };
    }
    const validationError = getProviderDraftError(nextDraft, currentPreset, isCreating, t);
    if (validationError) {
      if (options?.showError ?? true) {
        setFeedback(buildProviderValidationFeedback(
          t("settings.providers.config_incomplete_title"),
          validationError,
        ));
      }
      return null;
    }
    if (isEditing && !providerDraftHasChanges(nextDraft, selectedRecord, currentPreset)) {
      return selectedRecord ? { changed: false, record: selectedRecord } : null;
    }
    try {
      const record = isEditing && selectedRecord
        ? await providerApi.updateConfig(selectedRecord.provider, buildProviderUpdatePayload(nextDraft, currentPreset))
        : await providerApi.createConfig(buildProviderCreatePayload(nextDraft, currentPreset, visibilityScope));
      return { changed: true, record };
    } catch (error) {
      reportSaveError(error);
      return null;
    }
  }, [currentPreset, draft, isCreating, isEditing, isEmptyMode, providerApi, reportSaveError, selectedRecord, setFeedback, t, visibilityScope]);

  const reportAvailabilityChange = useCallback((previous: ProviderConfigRecord | null, next: ProviderConfigRecord) => {
    if (!previous || previous.usage_count <= 0 || previous.enabled === next.enabled) return;
    setFeedback(next.enabled
      ? {
          message: t("settings.providers.restored_model_message"),
          title: t("settings.providers.restored_title"),
          tone: "success",
        }
      : {
          message: t("settings.providers.disabled_follow_default_message", { count: previous.usage_count }),
          title: t("settings.providers.disabled_title"),
          tone: "success",
        });
  }, [setFeedback, t]);

  const handleProviderFieldBlur = useCallback(() => {
    if (!canSave) return;
    void runCommand({ kind: "save-provider" }, async () => {
      const result = await persistProvider({ showError: false });
      if (result?.changed && await refreshOrReportCommittedFailure(result.record.provider)) {
        reportAvailabilityChange(selectedRecord, result.record);
      }
    });
  }, [canSave, persistProvider, refreshOrReportCommittedFailure, reportAvailabilityChange, runCommand, selectedRecord]);

  const handleEnabledChange = useCallback((checked: boolean) => {
    if (!selectedCanManage) return;
    void runCommand({ kind: "toggle-provider" }, async () => {
      if (!selectedRecord) {
        const result = await persistProvider({ enabled: checked, showError: true });
        if (result) await refreshOrReportCommittedFailure(result.record.provider);
        return;
      }
      updateDraft({ enabled: checked });
      try {
        const result = await providerApi.updateConfig(
          selectedRecord.provider,
          buildProviderEnabledPayload(selectedRecord, checked),
        );
        if (await refreshOrReportCommittedFailure(result.provider)) {
          reportAvailabilityChange(selectedRecord, result);
        }
      } catch (error) {
        const failure = reportSaveError(error);
        if (failure.mutationEffect === "not_applied") updateDraft({ enabled: !checked });
      }
    });
  }, [
    persistProvider, providerApi, refreshOrReportCommittedFailure, reportAvailabilityChange,
    reportSaveError, runCommand, selectedCanManage, selectedRecord, updateDraft,
  ]);

  const handleClearAuthToken = useCallback(() => {
    if (!selectedCanManage || !selectedRecord) return;
    void runCommand({ kind: "clear-provider-key" }, async () => {
      try {
        const result = await providerApi.updateConfig(selectedRecord.provider, {
          ...buildProviderEnabledPayload(selectedRecord, false),
          auth_token: "",
        });
        updateDraft({ auth_token: "", enabled: false });
        if (await refreshOrReportCommittedFailure(result.provider)) {
          setFeedback({
            message: t("settings.providers.key_cleared_message"),
            title: t("settings.providers.key_cleared_title"),
            tone: "success",
          });
        }
      } catch (error) {
        reportSaveError(error);
      }
    });
  }, [providerApi, refreshOrReportCommittedFailure, reportSaveError, runCommand, selectedCanManage, selectedRecord, setFeedback, t, updateDraft]);

  return { handleClearAuthToken, handleEnabledChange, handleProviderFieldBlur, persistProvider };
}
