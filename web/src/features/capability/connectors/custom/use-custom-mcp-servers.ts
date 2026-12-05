"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { notifyCapabilitySummaryMutated } from "@/features/capability/capability-summary-events";
import {
  createCustomMCPServerApi,
  deleteCustomMCPServerApi,
  getCustomMCPServersApi,
  setCustomMCPServerEnabledApi,
  updateCustomMCPServerApi,
} from "@/lib/api/capability/connector-api";
import { getResourceFailure, projectMutationFailure, type ResourceFailure } from "@/lib/error-message";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { CustomMCPServer, CustomMCPServerInput } from "@/types/capability/connector";

import type { ReportConnectorFeedback } from "../controller/connector-controller-types";
import { getCustomMCPDisplayName } from "./custom-mcp-model";

type CustomMCPDialogState =
  | { mode: "create" }
  | { mode: "edit"; server: CustomMCPServer }
  | null;

interface UseCustomMCPServersOptions {
  enabled: boolean;
  onCatalogChanged: () => Promise<void>;
  reportFeedback: ReportConnectorFeedback;
}

const sortServers = (servers: CustomMCPServer[]) => (
  [...servers].sort((left, right) => left.name.localeCompare(right.name))
);

export function useCustomMCPServers({
  enabled,
  onCatalogChanged,
  reportFeedback,
}: UseCustomMCPServersOptions) {
  const { t } = useI18n();
  const requestIdRef = useRef(0);
  const commandRef = useRef(false);
  const recoveryRef = useRef(false);
  const accessDeniedRef = useRef(false);
  const [blocked, setBlocked] = useState(false);
  const [servers, setServers] = useState<CustomMCPServer[]>([]);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<ResourceFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogState, setDialogState] = useState<CustomMCPDialogState>(null);
  const [deleteTarget, setDeleteTarget] = useState<CustomMCPServer | null>(null);

  const refresh = useCallback(async (onFailure?: () => void): Promise<boolean> => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    try {
      const items = await getCustomMCPServersApi();
      if (requestId !== requestRefId(requestIdRef)) return false;
      setServers(items);
      setFailure(null);
      accessDeniedRef.current = false;
      return true;
    } catch (error) {
      if (requestId === requestIdRef.current) {
        const nextFailure = getResourceFailure(error, t("capability.custom_mcp_operation_failed"));
        setFailure(nextFailure);
        accessDeniedRef.current = Boolean(nextFailure.access);
        if (nextFailure.access) setServers([]);
        if (onFailure) {
          onFailure();
        } else {
          reportFeedback({
            action: { label: t("state.retry"), onClick: () => { void refresh(); } },
            impact: t("state.read_failure_impact"),
            nextStep: t("state.retry_next_step"),
            title: t("capability.custom_mcp_operation_failed"),
            tone: "error",
          });
        }
      }
      return false;
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [reportFeedback, t]);

  useEffect(() => {
    if (!enabled) {
      requestIdRef.current += 1;
      return;
    }
    void refresh();
    return () => { requestIdRef.current += 1; };
  }, [enabled, refresh]);

  const runCommand = useCallback(async (
    command: () => Promise<void>,
    fallbackMessage: string,
  ): Promise<boolean> => {
    if (commandRef.current || recoveryRef.current || accessDeniedRef.current) return false;
    commandRef.current = true;
    setBusy(true);
    try {
      await command();
      return true;
    } catch (error) {
      const projected = projectMutationFailure(error, fallbackMessage);
      const notApplied = projected.effect === "not_applied";
      const committed = projected.effect === "committed";
      if (!notApplied) {
        recoveryRef.current = true;
        setBlocked(true);
      }
      const reportFailure = (refreshFailed: boolean) => {
        reportFeedback({
          action: notApplied ? undefined : { label: t("common.refresh"), onClick: reconcile },
          impact: t(notApplied
            ? "capability.custom_mcp_not_applied_impact"
            : committed
              ? "state.committed_refresh_impact"
              : "feedback.unconfirmed_impact"),
          message: refreshFailed
            ? `${projected.message} ${t("capability.custom_mcp_reconcile_failed_message")}`
            : projected.message,
          nextStep: t(notApplied
            ? "capability.custom_mcp_not_applied_next_step"
            : committed
              ? "state.committed_refresh_next_step"
              : "feedback.unconfirmed_next_step"),
          persistent: !notApplied,
          title: t(notApplied
            ? "capability.custom_mcp_operation_failed"
            : committed
              ? "capability.custom_mcp_committed_title"
              : "capability.custom_mcp_unknown_title"),
          tone: notApplied ? "error" : "warning",
        });
      };
      async function reconcile() {
        if (!await refresh(() => reportFailure(true))) return;
        if (committed) {
          recoveryRef.current = false;
          setBlocked(false);
          reportFeedback({ title: t("capability.connector_reconcile_success_title"), tone: "success" });
        } else if (projected.effect === "accepted") {
          reportFailure(false);
        } else {
          reportFeedback({
            action: {
              label: t("capability.connector_new_intent_action"),
              onClick: () => {
                recoveryRef.current = false;
                setBlocked(false);
                reportFeedback({
                  message: t("capability.connector_checked_unknown_next_step"),
                  title: t("capability.connector_unknown_title"),
                  tone: "warning",
                });
              },
            },
            impact: t("capability.connector_checked_unknown_impact"),
            nextStep: t("capability.connector_checked_unknown_next_step"),
            persistent: true,
            title: t("capability.custom_mcp_unknown_title"),
            tone: "warning",
          });
        }
      }
      reportFailure(false);
      return false;
    } finally {
      commandRef.current = false;
      setBusy(false);
    }
  }, [refresh, reportFeedback, t]);

  const commitServerChange = useCallback((
    updateServers: (current: CustomMCPServer[]) => CustomMCPServer[],
    summary: { action: string; connector_id: string },
    titleKey: TranslationKey,
    messageKey: TranslationKey,
    name: string,
  ) => {
    requestIdRef.current += 1;
    setLoading(false);
    setServers(updateServers);
    notifyCapabilitySummaryMutated({ ...summary, source: "custom-mcp" });
    reportFeedback({ message: t(messageKey, { name }), title: t(titleKey), tone: "success" });
    void onCatalogChanged();
  }, [onCatalogChanged, reportFeedback, t]);

  const save = useCallback(async (input: CustomMCPServerInput): Promise<boolean> => {
    const currentDialog = dialogState;
    if (!currentDialog) return false;
    const isEdit = currentDialog.mode === "edit";
    return runCommand(async () => {
      const item = isEdit
        ? await updateCustomMCPServerApi(currentDialog.server.connector_id, input)
        : await createCustomMCPServerApi(input);
      setDialogState(null);
      commitServerChange(
        (current) => sortServers(
          isEdit
            ? current.map((server) => (server.connector_id === item.connector_id ? item : server))
            : [...current, item],
        ),
        { action: currentDialog.mode, connector_id: item.connector_id },
        isEdit ? "capability.custom_mcp_updated_title" : "capability.custom_mcp_created_title",
        isEdit ? "capability.custom_mcp_updated_message" : "capability.custom_mcp_created_message",
        item.name,
      );
    }, t("capability.custom_mcp_save_failed"));
  }, [commitServerChange, dialogState, runCommand, t]);

  const confirmDelete = useCallback(async (): Promise<boolean> => {
    const target = deleteTarget;
    setDeleteTarget(null);
    if (!target) return false;
    return runCommand(async () => {
      await deleteCustomMCPServerApi(target.connector_id);
      commitServerChange(
        (current) => current.filter((server) => server.connector_id !== target.connector_id),
        { action: "delete", connector_id: target.connector_id },
        "capability.custom_mcp_deleted_title",
        "capability.custom_mcp_deleted_message",
        getCustomMCPDisplayName(target, t("capability.custom_mcp_recovery_name")),
      );
    }, t("capability.custom_mcp_delete_failed"));
  }, [commitServerChange, deleteTarget, runCommand, t]);

  const setEnabled = useCallback((server: CustomMCPServer, enabledValue: boolean) => runCommand(async () => {
    const item = await setCustomMCPServerEnabledApi(server.connector_id, enabledValue);
    commitServerChange(
      (current) => sortServers(current.map((candidate) => (
        candidate.connector_id === item.connector_id ? item : candidate
      ))),
      { action: enabledValue ? "enable" : "disable", connector_id: item.connector_id },
      enabledValue ? "capability.custom_mcp_enabled_title" : "capability.custom_mcp_disabled_title",
      enabledValue ? "capability.custom_mcp_enabled_message" : "capability.custom_mcp_disabled_message",
      item.name,
    );
  }, t("capability.custom_mcp_toggle_failed")), [commitServerChange, runCommand, t]);

  return {
    blocked: blocked || Boolean(failure?.access),
    busy,
    closeDialog: () => setDialogState(null),
    confirmDelete,
    deleteTarget,
    dialogState,
    failure,
    loading,
    openCreate: () => setDialogState({ mode: "create" }),
    openEdit: (server: CustomMCPServer) => setDialogState({ mode: "edit", server }),
    refresh,
    requestDelete: setDeleteTarget,
    save,
    servers,
    setEnabled,
  };
}

function requestRefId(ref: { current: number }): number {
  return ref.current;
}
