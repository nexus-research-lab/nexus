// INPUT: Owner Pairing/Agent snapshots, current locale and exact create/update/delete intents.
// OUTPUT: Stale-safe reads refreshed by channel_control pushes, conservative mutation reconciliation, and replay locks.
// POS: Pairing directory controller; unknown writes are reconciled by reads, never auto-replayed.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getAgents } from "@/lib/api/agent/agent-api";
import {
  createPairingApi,
  deletePairingApi,
  listPairingsApi,
  updatePairingApi,
  type CreatePairingPayload,
  type PairingView,
  type UpdatePairingPayload,
} from "@/lib/api/capability/channel-api";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import { usePendingCommand } from "@/shared/lib/react/state-hooks";
import { useCopyToClipboard } from "@/shared/lib/react/use-copy-to-clipboard";
import type { Agent } from "@/types/agent/agent";

import { notifyCapabilitySummaryMutated } from "../../capability-summary-events";
import type { ChannelFeedback } from "../channel-model";
import {
  buildChannelOperationIssue,
  buildChannelRecoveryFeedback,
  channelOperationNeedsReconciliation,
  type ChannelMutationOperation,
  type ChannelMutationRecoveryState,
} from "../channel-operation-recovery";
import { useChannelControlRefresh } from "../use-channel-control-refresh";
import {
  countPairingStatuses,
  filterPairings,
  groupPairings,
  pairingDisplayName,
  pairingSessionKey,
  type PairingFilters,
} from "./pairing-model";
import { getPairingLabels } from "./pairing-options";
import { reconcilePairingIntent, type PairingMutationIntent } from "./pairing-recovery";

const INITIAL_FILTERS: PairingFilters = { agentId: "", channel: "", query: "", status: "" };

interface PairingPendingAction {
  kind: "delete" | "update";
  pairingId: string;
}

export function usePairingsController() {
  const { locale, t } = useI18n();
  const requestIdRef = useRef(0);
  const { copy } = useCopyToClipboard();
  const [items, setItems] = useState<PairingView[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [filters, setFilters] = useState<PairingFilters>(INITIAL_FILTERS);
  const [loading, setLoading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createFailure, setCreateFailure] = useState<ChannelFeedback | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PairingView | null>(null);
  const [feedback, setFeedback] = useState<ChannelFeedback | null>(null);
  const [recovery, setRecovery] = useState<ChannelMutationRecoveryState<PairingMutationIntent> | null>(null);
  const { pendingAction, runCommand } = usePendingCommand<PairingPendingAction>();

  const reportCatalogLoadFailed = useCallback(() => {
    setFeedback({
      impact: t("capability.channel_pairing_catalog_load_failed_impact"),
      nextStep: t("capability.channel_pairing_catalog_load_failed_next_step"),
      title: t("capability.channel_pairing_catalog_load_failed_title"),
      tone: "error",
    });
  }, [t]);

  const readSnapshot = useCallback(async (silent: boolean): Promise<boolean> => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    try {
      const [pairingResult, agentResult] = await Promise.allSettled([listPairingsApi(), getAgents()]);
      if (requestId !== requestIdRef.current) return false;
      if (pairingResult.status === "fulfilled") {
        setItems(pairingResult.value);
        setReadFailed(false);
      } else {
        setReadFailed(true);
      }
      if (agentResult.status === "fulfilled") setAgents(agentResult.value);
      const complete = pairingResult.status === "fulfilled" && agentResult.status === "fulfilled";
      if (!complete && !silent) reportCatalogLoadFailed();
      return complete;
    } catch {
      if (requestId === requestIdRef.current) {
        setReadFailed(true);
        if (!silent) reportCatalogLoadFailed();
      }
      return false;
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [reportCatalogLoadFailed]);

  const refresh = useChannelControlRefresh(readSnapshot);
  useEffect(() => { void refresh(); }, [refresh]);

  const pairingLabels = useMemo(() => getPairingLabels(t), [t]);
  const visibleItems = useMemo(() => filterPairings(items, filters, pairingLabels), [filters, items, pairingLabels]);
  const statusCounts = useMemo(
    () => countPairingStatuses(filterPairings(items, { ...filters, status: "" }, pairingLabels)),
    [filters, items, pairingLabels],
  );
  const pendingItems = useMemo(() => visibleItems.filter((item) => item.status === "pending"), [visibleItems]);
  const groups = useMemo(
    () => groupPairings(visibleItems.filter((item) => item.status !== "pending"), agents, { locale, t }),
    [agents, locale, t, visibleItems],
  );

  const settleCommittedRefresh = useCallback(async (
    successTitle: TranslationKey,
    successMessage: string,
    refreshFailedTitle: TranslationKey,
  ) => {
    const refreshed = await refresh(true);
    setFeedback(refreshed
      ? { message: successMessage, title: t(successTitle), tone: "success" }
      : {
          impact: t("state.committed_refresh_impact"),
          nextStep: t("state.committed_refresh_next_step"),
          title: t(refreshFailedTitle),
          tone: "error",
        });
  }, [refresh, t]);

  const handleMutationError = useCallback((
    error: unknown,
    operation: ChannelMutationOperation,
    intent: PairingMutationIntent,
    setDirectFailure: (next: ChannelFeedback) => void,
  ) => {
    const issue = buildChannelOperationIssue(error, operation, t);
    if (channelOperationNeedsReconciliation(issue)) setRecovery({ check: "not_checked", intent, issue });
    else setDirectFailure({ ...issue, dismissible: true });
  }, [t]);

  const updatePairing = useCallback(async (item: PairingView, next: UpdatePairingPayload) => {
    if (recovery) return;
    const intent: PairingMutationIntent = { kind: "update", pairingId: item.pairing_id, patch: next };
    await runCommand({ kind: "update", pairingId: item.pairing_id }, async () => {
      try {
        const updated = await updatePairingApi(item.pairing_id, next);
        notifyCapabilitySummaryMutated({ action: "update", pairing_id: updated.pairing_id, source: "pairings" });
        await settleCommittedRefresh(
          "capability.channel_pairing_updated_title",
          t("capability.channel_pairing_updated_message", { name: pairingDisplayName(updated, pairingLabels) }),
          "capability.channel_pairing_updated_refresh_failed_title",
        );
      } catch (error) {
        handleMutationError(error, "pairing_update", intent, setFeedback);
      }
    });
  }, [handleMutationError, pairingLabels, recovery, runCommand, settleCommittedRefresh, t]);

  const deletePairing = useCallback(async (item: PairingView) => {
    if (recovery) return;
    const intent: PairingMutationIntent = { kind: "delete", pairingId: item.pairing_id };
    await runCommand({ kind: "delete", pairingId: item.pairing_id }, async () => {
      try {
        await deletePairingApi(item.pairing_id);
        notifyCapabilitySummaryMutated({ action: "delete", pairing_id: item.pairing_id, source: "pairings" });
        await settleCommittedRefresh(
          "capability.channel_pairing_deleted_title",
          t("capability.channel_pairing_deleted_message", { name: pairingDisplayName(item, pairingLabels) }),
          "capability.channel_pairing_deleted_refresh_failed_title",
        );
      } catch (error) {
        handleMutationError(error, "pairing_delete", intent, setFeedback);
      }
    });
  }, [handleMutationError, pairingLabels, recovery, runCommand, settleCommittedRefresh, t]);

  const confirmDelete = useCallback(() => {
    const target = deleteTarget;
    setDeleteTarget(null);
    if (target) void deletePairing(target);
  }, [deletePairing, deleteTarget]);

  const createPairing = useCallback(async (payload: CreatePairingPayload): Promise<boolean> => {
    if (recovery) return false;
    setCreateFailure(null);
    const intent: PairingMutationIntent = { kind: "create", payload };
    try {
      const created = await createPairingApi(payload);
      notifyCapabilitySummaryMutated({ action: "create", pairing_id: created.pairing_id, source: "pairings" });
      await settleCommittedRefresh(
        "capability.channel_pairing_created_title",
        t("capability.channel_pairing_created_message"),
        "capability.channel_pairing_created_refresh_failed_title",
      );
      return true;
    } catch (error) {
      handleMutationError(error, "pairing_create", intent, setCreateFailure);
      return false;
    }
  }, [handleMutationError, recovery, settleCommittedRefresh, t]);

  const copySessionKey = useCallback(async (item: PairingView) => {
    const copied = await copy(pairingSessionKey(item));
    setFeedback(copied
      ? {
          message: t("capability.channel_pairing_session_copied_message"),
          title: t("capability.channel_pairing_session_copied_title"),
          tone: "success",
        }
      : {
          impact: t("state.local_failure_impact"),
          nextStep: t("state.local_failure_next_step"),
          title: t("capability.channel_pairing_session_copy_failed_title"),
          tone: "error",
        });
  }, [copy, t]);

  const reconcileMutation = useCallback(async () => {
    if (!recovery) return;
    try {
      const latest = await listPairingsApi();
      setItems(latest);
      setReadFailed(false);
      if (reconcilePairingIntent(recovery.intent, latest) !== "applied" && recovery.issue.effect !== "committed") {
        setRecovery((current) => (current ? { ...current, check: "unproven" } : null));
        return;
      }
      const created = recovery.intent.kind === "create";
      setRecovery(null);
      if (created) setCreateOpen(false);
      setFeedback({
        message: t("capability.channel_reconcile_success_message"),
        title: t("capability.channel_reconcile_success_title"),
        tone: "success",
      });
    } catch {
      setRecovery((current) => (current ? { ...current, check: "failed" } : null));
    }
  }, [recovery, t]);

  const recoveryFeedback = useMemo<ChannelFeedback | null>(() => (
    recovery
      ? buildChannelRecoveryFeedback(recovery, t, {
          onClear: () => setRecovery(null),
          onReconcile: () => { void reconcileMutation(); },
        })
      : null
  ), [reconcileMutation, recovery, t]);

  const setFilter = useCallback(<Key extends keyof PairingFilters>(key: Key, value: PairingFilters[Key]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  }, []);
  const clearFilters = useCallback(() => setFilters(INITIAL_FILTERS), []);
  const clearFeedback = useCallback(() => setFeedback(null), []);
  const closeCreate = useCallback(() => {
    if (recovery?.intent.kind !== "create") {
      setCreateOpen(false);
      setCreateFailure(null);
    }
  }, [recovery]);
  const openCreate = useCallback(() => {
    if (!recovery) {
      setCreateFailure(null);
      setCreateOpen(true);
    }
  }, [recovery]);

  return {
    agents,
    busy: pendingAction !== null || recovery !== null,
    clearFeedback,
    clearFilters,
    closeCreate,
    confirmDelete,
    copySessionKey,
    createOpen,
    createPairing,
    createRecoveryFeedback: recovery?.intent.kind === "create" ? recoveryFeedback : createFailure,
    deleteTarget,
    feedback: recoveryFeedback ?? feedback,
    filters,
    groups,
    items,
    loading,
    openCreate,
    pendingItems,
    readFailed,
    refresh,
    requestDelete: setDeleteTarget,
    setFilter,
    statusCounts,
    updatePairing,
    visibleItems,
  };
}
