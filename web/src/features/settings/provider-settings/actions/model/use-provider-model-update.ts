import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";

import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { ProviderConfigRecord, ProviderModelRecord } from "@/types/capability/provider";

import {
  buildProviderCommittedRefreshFeedback,
  buildProviderErrorFeedback,
  buildProviderValidationFeedback,
} from "../../model/provider-feedback-model";
import {
  isDefaultModelDisable,
  modelUpdatePayload,
  parseProviderOptions,
} from "../../model/provider-model-model";
import type { FeedbackState, ModelOptionsState } from "../../model/provider-settings-types";
import type { ProviderModelApi } from "../../provider-settings-api";
import type { ProviderPendingAction, RunProviderCommand } from "../provider-pending-action";

interface UseProviderModelUpdateOptions {
  modelApi: Pick<ProviderModelApi, "deleteModel" | "setDefaultModel" | "updateModel">;
  modelOptions: ModelOptionsState | null;
  refreshAll: (preferredProvider?: string | null) => Promise<boolean>;
  runCommand: RunProviderCommand;
  selectedCanManage: boolean;
  selectedRecord: ProviderConfigRecord | null;
  setFeedback: Dispatch<SetStateAction<FeedbackState | null>>;
  setModelOptions: Dispatch<SetStateAction<ModelOptionsState | null>>;
  t: I18nContextValue["t"];
}

export function useProviderModelUpdate({
  modelApi,
  modelOptions,
  refreshAll,
  runCommand,
  selectedCanManage,
  selectedRecord,
  setFeedback,
  setModelOptions,
  t,
}: UseProviderModelUpdateOptions) {
  const [deleteModelTarget, setDeleteModelTarget] = useState<ProviderModelRecord | null>(null);

  useEffect(() => { setDeleteModelTarget(null); }, [selectedRecord?.provider]);

  const handleDefaultModelDisableAttempt = useCallback((model: ProviderModelRecord) => {
    setFeedback(buildProviderValidationFeedback(
      t("settings.providers.default_model_disable_title"),
      t("settings.providers.default_model_disable_message", { model: model.display_name || model.model_id }),
    ));
  }, [setFeedback, t]);

  const runModelMutation = useCallback((
    provider: string,
    action: ProviderPendingAction,
    mutate: () => Promise<unknown>,
    options: {
      errorTitleKey: TranslationKey;
      onCommitted?: () => void;
      onError?: () => void;
      success?: FeedbackState;
    },
  ) => {
    void runCommand(action, async () => {
      try {
        await mutate();
        options.onCommitted?.();
        if (!await refreshAll(provider)) {
          setFeedback(buildProviderCommittedRefreshFeedback(
            t("settings.providers.refresh_after_change_failed_message"),
            t,
          ));
          return;
        }
        if (options.success) setFeedback(options.success);
      } catch (error) {
        options.onError?.();
        setFeedback(buildProviderErrorFeedback(
          error,
          t(options.errorTitleKey),
          t("settings.providers.retry_later"),
          t,
        ));
      }
    });
  }, [refreshAll, runCommand, setFeedback, t]);

  const handleToggleModel = useCallback((model: ProviderModelRecord, enabled: boolean) => {
    if (!selectedRecord || !selectedCanManage) return;
    if (isDefaultModelDisable(model, enabled)) {
      handleDefaultModelDisableAttempt(model);
      return;
    }
    runModelMutation(
      selectedRecord.provider,
      { kind: "toggle-model", modelId: model.model_id },
      () => modelApi.updateModel(selectedRecord.provider, model.model_id, modelUpdatePayload(model, { enabled })),
      { errorTitleKey: "settings.providers.model_status_failed_title" },
    );
  }, [handleDefaultModelDisableAttempt, modelApi, runModelMutation, selectedCanManage, selectedRecord]);

  const handleRequestDeleteModel = useCallback((model: ProviderModelRecord) => {
    if (!selectedCanManage) return;
    if (model.is_default) handleDefaultModelDisableAttempt(model);
    else setDeleteModelTarget(model);
  }, [handleDefaultModelDisableAttempt, selectedCanManage]);

  const handleSetDefaultModel = useCallback((model: ProviderModelRecord) => {
    if (!selectedRecord || !selectedCanManage || model.is_default) return;
    runModelMutation(
      selectedRecord.provider,
      { kind: "set-default-model", modelId: model.model_id },
      () => modelApi.setDefaultModel(selectedRecord.provider, model.model_id),
      {
        errorTitleKey: "settings.providers.subscription_default_update_failed_title",
        success: {
          message: t("settings.providers.subscription_default_updated_message", {
            model: model.display_name || model.model_id,
          }),
          title: t("settings.providers.subscription_default_updated_title"),
          tone: "success",
        },
      },
    );
  }, [modelApi, runModelMutation, selectedCanManage, selectedRecord, t]);

  const handleDeleteModel = useCallback(() => {
    if (!selectedRecord || !deleteModelTarget || !selectedCanManage) return;
    const target = deleteModelTarget;
    runModelMutation(
      selectedRecord.provider,
      { kind: "delete-model", modelId: target.model_id },
      () => modelApi.deleteModel(selectedRecord.provider, target.model_id),
      {
        errorTitleKey: "settings.providers.model_delete_failed_title",
        onCommitted: () => setDeleteModelTarget(null),
        onError: () => setDeleteModelTarget(null),
        success: {
          message: t("settings.providers.model_deleted_message", { model: target.display_name || target.model_id }),
          title: t("settings.providers.model_deleted_title"),
          tone: "success",
        },
      },
    );
  }, [deleteModelTarget, modelApi, runModelMutation, selectedCanManage, selectedRecord, t]);

  const handleSaveModelOptions = useCallback(() => {
    if (!selectedRecord || !modelOptions || !selectedCanManage) return;
    let providerOptions: Record<string, unknown> | undefined;
    try {
      providerOptions = parseProviderOptions(
        modelOptions.provider_options_text,
        t("settings.providers.provider_options_json_object"),
      );
    } catch {
      setFeedback(buildProviderValidationFeedback(
        t("settings.providers.model_options_save_failed_title"),
        t("settings.providers.check_json_format"),
      ));
      return;
    }
    runModelMutation(
      selectedRecord.provider,
      { kind: "save-model-options", modelId: modelOptions.model.model_id },
      () => modelApi.updateModel(
        selectedRecord.provider,
        modelOptions.model.model_id,
        modelUpdatePayload(modelOptions.model, {
          capabilities_override: modelOptions.capabilities,
          context_window: modelOptions.context_window.trim() ? Number(modelOptions.context_window) : null,
          max_output_tokens: modelOptions.max_output_tokens.trim() ? Number(modelOptions.max_output_tokens) : null,
          provider_options: providerOptions,
        }),
      ),
      {
        errorTitleKey: "settings.providers.model_options_save_failed_title",
        onCommitted: () => setModelOptions(null),
      },
    );
  }, [modelApi, modelOptions, runModelMutation, selectedCanManage, selectedRecord, setFeedback, setModelOptions, t]);

  return {
    closeDeleteModelDialog: () => setDeleteModelTarget(null),
    deleteModelTarget,
    handleDefaultModelDisableAttempt,
    handleDeleteModel,
    handleRequestDeleteModel,
    handleSaveModelOptions,
    handleSetDefaultModel,
    handleToggleModel,
  };
}
