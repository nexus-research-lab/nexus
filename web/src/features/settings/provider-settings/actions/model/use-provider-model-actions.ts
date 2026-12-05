import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from "react";

import type { I18nContextValue } from "@/shared/i18n/i18n-context";
import type {
  ProviderApiFormat,
  ProviderConfigRecord,
  ProviderModelRecord,
} from "@/types/capability/provider";

import {
  buildProviderCommittedRefreshFeedback,
  buildProviderErrorFeedback,
  buildProviderValidationFeedback,
} from "../../model/provider-feedback-model";
import {
  buildNewModelPayload,
  buildTestModelOptions,
  filterProviderModels,
  modelOptionsFromRecord,
  sortModelsEnabledFirst,
} from "../../model/provider-model-model";
import type { FeedbackState, ModelOptionsState } from "../../model/provider-settings-types";
import type { ProviderModelApi } from "../../provider-settings-api";
import type { PersistProvider } from "../config/use-provider-persistence";
import type { RunProviderCommand } from "../provider-pending-action";
import { useProviderModelSync } from "./use-provider-model-sync";
import { useProviderModelUpdate } from "./use-provider-model-update";
import { useProviderTestActions } from "./use-provider-test-actions";

interface UseProviderModelActionsOptions {
  apiFormat: ProviderApiFormat;
  modelApi: ProviderModelApi;
  persistProvider: PersistProvider;
  refreshAll: (preferredProvider?: string | null) => Promise<boolean>;
  runCommand: RunProviderCommand;
  selectedCanManage: boolean;
  selectedRecord: ProviderConfigRecord | null;
  setFeedback: Dispatch<SetStateAction<FeedbackState | null>>;
  t: I18nContextValue["t"];
}

export function useProviderModelActions({
  apiFormat,
  modelApi,
  persistProvider,
  refreshAll,
  runCommand,
  selectedCanManage,
  selectedRecord,
  setFeedback,
  t,
}: UseProviderModelActionsOptions) {
  const [modelQuery, setModelQuery] = useState("");
  const [modelOptions, setModelOptions] = useState<ModelOptionsState | null>(null);
  const [addModelOpen, setAddModelOpen] = useState(false);
  const [manualModelId, setManualModelId] = useState("");
  const [manualModelEnabled, setManualModelEnabled] = useState(true);

  const displayedModels = useMemo(
    () => sortModelsEnabledFirst(filterProviderModels(selectedRecord?.models ?? [], modelQuery)),
    [modelQuery, selectedRecord],
  );
  const testModelOptions = useMemo(
    () => buildTestModelOptions(selectedRecord?.models ?? [], t("settings.providers.test_all_models")),
    [selectedRecord, t],
  );
  const manualModelPlaceholder = selectedRecord?.models[0]?.model_id
    || (apiFormat === "anthropic_messages" ? "opus-4.7" : "model-id");

  const resetModelControls = useCallback(() => {
    setModelQuery("");
    setAddModelOpen(false);
    setModelOptions(null);
    setManualModelId("");
    setManualModelEnabled(true);
  }, []);

  const handleOpenAddModel = useCallback(() => {
    if (!selectedCanManage) return;
    setManualModelId("");
    setManualModelEnabled(true);
    setAddModelOpen(true);
  }, [selectedCanManage]);

  const setModelOptionsFromRecord = useCallback((model: ProviderModelRecord) => {
    setModelOptions(modelOptionsFromRecord(model));
  }, []);

  const handleAddModel = useCallback(() => {
    if (!selectedRecord || !selectedCanManage) return;
    const modelId = manualModelId.trim();
    if (!modelId) {
      setFeedback(buildProviderValidationFeedback(
        t("settings.providers.model_id_required_title"),
        t("settings.providers.model_id_required_message"),
      ));
      return;
    }
    void runCommand({ kind: "add-model", modelId }, async () => {
      try {
        await modelApi.updateModel(selectedRecord.provider, modelId, buildNewModelPayload(manualModelEnabled));
        setAddModelOpen(false);
        setManualModelId("");
        if (!await refreshAll(selectedRecord.provider)) {
          setFeedback(buildProviderCommittedRefreshFeedback(
            t("settings.providers.refresh_after_change_failed_message"),
            t,
          ));
          return;
        }
        setFeedback({
          message: t("settings.providers.model_added_message", { model: modelId }),
          title: t("settings.providers.model_added_title"),
          tone: "success",
        });
      } catch (error) {
        setFeedback(buildProviderErrorFeedback(
          error,
          t("settings.providers.model_add_failed_title"),
          t("settings.providers.model_add_failed_message"),
          t,
        ));
      }
    });
  }, [manualModelEnabled, manualModelId, modelApi, refreshAll, runCommand, selectedCanManage, selectedRecord, setFeedback, t]);

  const sync = useProviderModelSync({
    modelApi, persistProvider, refreshAll, runCommand, selectedCanManage, selectedRecord, setFeedback, t,
  });
  const update = useProviderModelUpdate({
    modelApi, modelOptions, refreshAll, runCommand, selectedCanManage, selectedRecord, setFeedback, setModelOptions, t,
  });
  const tests = useProviderTestActions({
    modelApi, persistProvider, refreshAll, runCommand, selectedCanManage, selectedRecord, setFeedback, t,
  });

  return {
    addModelOpen,
    displayedModels,
    handleAddModel,
    handleOpenAddModel,
    manualModelEnabled,
    manualModelId,
    manualModelPlaceholder,
    modelOptions,
    modelQuery,
    resetModelControls,
    setAddModelOpen,
    setManualModelEnabled,
    setManualModelId,
    setModelOptions,
    setModelOptionsFromRecord,
    setModelQuery,
    testModelOptions,
    ...sync,
    ...tests,
    ...update,
  };
}
