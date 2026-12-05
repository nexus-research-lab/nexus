// INPUT: Skill 写 API、当前目录快照、只读刷新与页面反馈入口。
// OUTPUT: 导入/更新/删除/检查命令，以及 exact 意图锁和只读对账恢复。
// POS: Skill marketplace 写事务控制器；写响应和目录刷新分阶段，unknown 永不自动重放。
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import {
  checkSkillUpdatesApi,
  deleteSkillApi,
  getSkillDetailApi,
  importExternalSkillApi,
  importGitSkillApi,
  importLocalSkillApi,
  updateSingleSkillApi,
} from "@/lib/api/capability/skill-api";
import { ApiRequestError } from "@/lib/api/core/http-error";
import { projectMutationFailure, type MutationFailureEffect } from "@/lib/error-message";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import type { ExternalSkillSearchItem, SkillDetail, SkillInfo } from "@/types/capability/skill";

import { externalSkillKey } from "../external/external-skill-model";
import { formatDeployFailureMessage } from "./skill-deploy-failures";
import {
  type SkillImportDialogMode,
  type SkillMarketplaceFeedbackActions,
  type SkillOperationsController,
} from "./skill-marketplace-controller";
import {
  reconcileSkillOperation,
  skillOperationIntentKey,
  skillOperationTargetName,
  type SkillOperationIntent,
} from "./skill-operation-recovery";
import { buildSkillUpdateCheckNotice, type SkillUpdateCheckNotice } from "./skill-update-check-model";

const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const UPDATE_CHECK_MESSAGE_TTL_MS = 5000;
const UPDATE_CHECK_STORAGE_KEY = "nexus.skill_updates.last_checked_at";

type PendingRecoveryEffect = Exclude<MutationFailureEffect, "not_applied">;
type RecoveryResult = "applied" | "failed" | "stale" | "unproven";

interface PendingSkillRecovery {
  committedUIApplied: boolean;
  effect: PendingRecoveryEffect;
  intent: SkillOperationIntent;
  key: string;
  onCommitted?: () => void;
  presentSuccess: () => void;
}

interface ExecuteSkillMutationOptions<T> {
  failureFallback: string;
  intent: SkillOperationIntent;
  mutate: () => Promise<T>;
  onCommitted?: () => void;
  onResponse?: (result: T) => void;
  presentCommitted: () => void;
  presentSuccess: (result: T) => void;
}

interface UseSkillOperationsOptions {
  catalogSkills: SkillInfo[];
  closeExternalPreview: () => void;
  feedback: SkillMarketplaceFeedbackActions;
  refreshCatalog: () => Promise<boolean>;
  updateAvailableCount: number;
}

function readLastUpdateCheckTime(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const value = Number(window.localStorage.getItem(UPDATE_CHECK_STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function setBusyKey(
  setter: Dispatch<SetStateAction<ReadonlySet<string>>>,
  key: string,
  busy: boolean,
) {
  setter((current) => {
    const next = new Set(current);
    if (busy) next.add(key);
    else next.delete(key);
    return next;
  });
}

function applyCommittedUI(recovery: PendingSkillRecovery) {
  if (recovery.committedUIApplied) return;
  recovery.committedUIApplied = true;
  recovery.onCommitted?.();
}

async function readSkillTarget(
  skillName: string,
): Promise<{ detail: SkillDetail | null; readable: true } | { readable: false }> {
  try {
    return { detail: await getSkillDetailApi(skillName), readable: true };
  } catch (error) {
    return error instanceof ApiRequestError && error.status === 404
      ? { detail: null, readable: true }
      : { readable: false };
  }
}

export function useSkillOperations({
  catalogSkills,
  closeExternalPreview,
  feedback,
  refreshCatalog,
  updateAvailableCount,
}: UseSkillOperationsOptions): SkillOperationsController {
  const { locale, t } = useI18n();
  const [updateCheckMode, setUpdateCheckMode] = useState<"auto" | "manual" | null>(null);
  const checkingUpdates = updateCheckMode !== null;
  const checkingUpdatesManual = updateCheckMode === "manual";
  const [checkUpdateNotice, setCheckUpdateNotice] = useState<SkillUpdateCheckNotice | null>(null);
  const [lastUpdateCheckedAt, setLastUpdateCheckedAt] = useState<number | null>(readLastUpdateCheckTime);
  const [importing, setImporting] = useState(false);
  const [importDialogMode, setImportDialogMode] = useState<SkillImportDialogMode | null>(null);
  const [busySkillNames, setBusySkillNames] = useState<ReadonlySet<string>>(() => new Set());
  const [busyExternalKeys, setBusyExternalKeys] = useState<ReadonlySet<string>>(() => new Set());

  const checkingRef = useRef(false);
  const importingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeIntentKeysRef = useRef(new Set<string>());
  const pendingRecoveriesRef = useRef(new Map<string, PendingSkillRecovery>());
  const reconcileRecoveryRef = useRef<(key: string) => Promise<RecoveryResult>>(async () => "stale");

  const recordUpdateCheck = useCallback(() => {
    const checkedAt = Date.now();
    try {
      window.localStorage.setItem(UPDATE_CHECK_STORAGE_KEY, String(checkedAt));
    } catch {
      // 浏览器拒绝本地存储不改变服务端检查结果。
    }
    setLastUpdateCheckedAt(checkedAt);
  }, []);

  const operationLabel = useCallback((intent: SkillOperationIntent): string => {
    switch (intent.kind) {
      case "check_updates": return t("capability.skill_operation_check_updates");
      case "delete": return t("capability.skill_operation_delete", { name: intent.skillName });
      case "update": return t("capability.skill_operation_update", { name: intent.skillName });
      case "import_local": return t("capability.skill_operation_import_local", { name: intent.fileName });
      case "import_git": return t("capability.skill_operation_import_git");
      case "import_external": return t("capability.skill_operation_import_local", { name: intent.skillName });
    }
  }, [t]);

  const removeRecovery = useCallback((recovery: PendingSkillRecovery) => {
    if (pendingRecoveriesRef.current.get(recovery.key) === recovery) {
      pendingRecoveriesRef.current.delete(recovery.key);
    }
  }, []);

  const reportPersistentWarning = useCallback((
    titleKey: TranslationKey,
    impactKey: TranslationKey,
    nextStepKey: TranslationKey,
    options: {
      actionLabel?: TranslationKey;
      message?: string;
      onAction?: () => void;
      pending?: boolean;
    } = {},
  ) => {
    feedback.report({
      action: options.actionLabel && options.onAction
        ? { label: t(options.actionLabel), onClick: options.onAction }
        : undefined,
      impact: t(impactKey),
      message: options.message,
      nextStep: t(nextStepKey),
      pending: options.pending ?? false,
      persistent: true,
      title: t(titleKey),
      tone: "warning",
    });
  }, [feedback, t]);

  const reportCommittedRefreshFailure = useCallback((recovery: PendingSkillRecovery) => {
    reportPersistentWarning(
      "capability.skill_operation_committed_title",
      "capability.skill_operation_committed_impact",
      "capability.skill_operation_committed_next_step",
      {
        actionLabel: "common.refresh",
        message: t("capability.skill_operation_committed_message", { operation: operationLabel(recovery.intent) }),
        onAction: () => { void reconcileRecoveryRef.current(recovery.key); },
      },
    );
  }, [operationLabel, reportPersistentWarning, t]);

  const reconcileRecovery = useCallback(async (recoveryKey: string): Promise<RecoveryResult> => {
    const recovery = pendingRecoveriesRef.current.get(recoveryKey);
    if (!recovery) return "stale";
    const operation = operationLabel(recovery.intent);
    reportPersistentWarning(
      "capability.skill_operation_checking_title",
      "capability.skill_operation_checking_impact",
      "capability.skill_operation_checking_next_step",
      {
        message: t("capability.skill_operation_checking_message", { operation }),
        pending: true,
      },
    );

    let catalogRefreshed = false;
    try {
      catalogRefreshed = await refreshCatalog();
    } catch {
      // 只读刷新异常仍按刷新失败处理；不能回到 mutation 路径。
    }
    if (pendingRecoveriesRef.current.get(recoveryKey) !== recovery) return "stale";
    if (recovery.effect === "committed") {
      if (catalogRefreshed) {
        removeRecovery(recovery);
        recovery.presentSuccess();
        return "applied";
      }
      reportCommittedRefreshFailure(recovery);
      return "failed";
    }

    const targetName = skillOperationTargetName(recovery.intent);
    const target = targetName
      ? await readSkillTarget(targetName)
      : { readable: true as const, detail: null };
    if (pendingRecoveriesRef.current.get(recoveryKey) !== recovery) return "stale";
    const outcome = target.readable
      ? reconcileSkillOperation(recovery.intent, target.detail)
      : "unproven";
    if (outcome === "applied") {
      recovery.effect = "committed";
      applyCommittedUI(recovery);
      if (catalogRefreshed) {
        removeRecovery(recovery);
        recovery.presentSuccess();
      } else {
        reportCommittedRefreshFailure(recovery);
      }
      return "applied";
    }

    const recheckAction = () => { void reconcileRecoveryRef.current(recovery.key); };
    if (!catalogRefreshed || !target.readable) {
      reportPersistentWarning(
        "capability.skill_operation_unknown_title",
        "capability.skill_operation_unknown_impact",
        "capability.skill_operation_reconcile_failed_next_step",
        {
          actionLabel: "capability.skill_operation_recheck_action",
          message: t("capability.skill_operation_reconcile_failed_message", { operation }),
          onAction: recheckAction,
        },
      );
      return "failed";
    }
    if (recovery.effect === "accepted") {
      reportPersistentWarning(
        "capability.skill_operation_accepted_title",
        "capability.skill_operation_accepted_impact",
        "capability.skill_operation_accepted_next_step",
        {
          actionLabel: "capability.skill_operation_recheck_action",
          onAction: recheckAction,
        },
      );
      return "unproven";
    }
    reportPersistentWarning(
      "capability.skill_operation_unknown_title",
      "capability.skill_operation_unknown_impact",
      "capability.skill_operation_unknown_next_step",
      {
        actionLabel: "capability.connector_new_intent_action",
        onAction: () => {
          removeRecovery(recovery);
          feedback.clear();
        },
      },
    );
    return "unproven";
  }, [feedback, operationLabel, refreshCatalog, removeRecovery, reportCommittedRefreshFailure, reportPersistentWarning, t]);

  useEffect(() => {
    reconcileRecoveryRef.current = reconcileRecovery;
  }, [reconcileRecovery]);

  const executeMutation = useCallback(async <T,>({
    failureFallback,
    intent,
    mutate,
    onCommitted,
    onResponse,
    presentCommitted,
    presentSuccess,
  }: ExecuteSkillMutationOptions<T>): Promise<boolean> => {
    const key = skillOperationIntentKey(intent);
    if (pendingRecoveriesRef.current.has(key)) {
      return (await reconcileRecoveryRef.current(key)) === "applied";
    }
    if (activeIntentKeysRef.current.has(key)) return false;
    activeIntentKeysRef.current.add(key);
    try {
      let result: T;
      try {
        result = await mutate();
      } catch (error) {
        const failure = projectMutationFailure(error, failureFallback);
        if (failure.effect === "not_applied") {
          feedback.report({
            impact: t("subagents.action_not_applied_impact"),
            nextStep: t("capability.skill_operation_not_applied_next_step"),
            pending: false,
            title: t("capability.skill_operation_not_applied_title", { operation: operationLabel(intent) }),
            tone: "error",
          });
          return false;
        }
        const recovery: PendingSkillRecovery = {
          committedUIApplied: false,
          effect: failure.effect,
          intent,
          key,
          onCommitted,
          presentSuccess: presentCommitted,
        };
        pendingRecoveriesRef.current.set(key, recovery);
        if (failure.effect === "committed") applyCommittedUI(recovery);
        const recoveryResult = await reconcileRecovery(recovery.key);
        return failure.effect === "committed" || recoveryResult === "applied";
      }

      onResponse?.(result);
      const recovery: PendingSkillRecovery = {
        committedUIApplied: false,
        effect: "committed",
        intent,
        key,
        onCommitted,
        presentSuccess: () => presentSuccess(result),
      };
      pendingRecoveriesRef.current.set(key, recovery);
      applyCommittedUI(recovery);
      await reconcileRecovery(recovery.key);
      return true;
    } finally {
      activeIntentKeysRef.current.delete(key);
    }
  }, [feedback, operationLabel, reconcileRecovery, t]);

  const runUpdateCheck = useCallback(async (manual: boolean) => {
    if (checkingRef.current) return;
    if (manual) feedback.clear();
    checkingRef.current = true;
    setUpdateCheckMode(manual ? "manual" : "auto");
    let responseReceived = false;
    try {
      await executeMutation({
        failureFallback: t("capability.skills_update_check_failed"),
        intent: { kind: "check_updates" },
        mutate: checkSkillUpdatesApi,
        onResponse: (result) => {
          responseReceived = true;
          recordUpdateCheck();
          setCheckUpdateNotice(buildSkillUpdateCheckNotice(result.available_skills.length, result.failures, manual));
        },
        presentCommitted: () => feedback.success(t("capability.skill_operation_check_updates_complete")),
        presentSuccess: () => { feedback.clear(); },
      });
    } finally {
      if (!manual && !responseReceived) recordUpdateCheck();
      checkingRef.current = false;
      setUpdateCheckMode(null);
    }
  }, [executeMutation, feedback, recordUpdateCheck, t]);

  useEffect(() => {
    if (lastUpdateCheckedAt && Date.now() - lastUpdateCheckedAt < UPDATE_CHECK_INTERVAL_MS) return;
    void runUpdateCheck(false);
  }, [lastUpdateCheckedAt, runUpdateCheck]);

  useEffect(() => {
    if (!checkUpdateNotice || checkingUpdates || updateAvailableCount > 0) return;
    const timer = window.setTimeout(() => setCheckUpdateNotice(null), UPDATE_CHECK_MESSAGE_TTL_MS);
    return () => window.clearTimeout(timer);
  }, [checkUpdateNotice, checkingUpdates, updateAvailableCount]);

  const runBusyKeyMutation = useCallback(async <T,>(
    setter: Dispatch<SetStateAction<ReadonlySet<string>>>,
    busyKey: string,
    startNotice: string | null,
    options: ExecuteSkillMutationOptions<T>,
  ): Promise<boolean> => {
    if (activeIntentKeysRef.current.has(skillOperationIntentKey(options.intent))) return false;
    if (startNotice) feedback.start(startNotice);
    else feedback.clear();
    setBusyKey(setter, busyKey, true);
    try {
      return await executeMutation(options);
    } finally {
      setBusyKey(setter, busyKey, false);
    }
  }, [executeMutation, feedback]);

  const runImport = useCallback(async <T,>(
    startNotice: string,
    options: ExecuteSkillMutationOptions<T>,
  ) => {
    if (importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    feedback.start(startNotice);
    try {
      await executeMutation({ ...options, onCommitted: () => setImportDialogMode(null) });
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  }, [executeMutation, feedback]);

  const updateSkill = useCallback((skillName: string) => {
    const baseline = catalogSkills.find((skill) => skill.name === skillName);
    return runBusyKeyMutation(setBusySkillNames, skillName, null, {
      failureFallback: t("capability.skills_update_failed"),
      intent: { baselineHasUpdate: baseline?.has_update === true, kind: "update", skillName },
      mutate: () => updateSingleSkillApi(skillName),
      presentCommitted: () => feedback.success(t("capability.skills_updated", { name: skillName })),
      presentSuccess: (detail) => {
        const warning = formatDeployFailureMessage(skillName, detail.deploy_failures, { locale, t });
        if (warning) feedback.warning(warning);
        else feedback.success(t("capability.skills_updated", { name: skillName }));
      },
    });
  }, [catalogSkills, feedback, locale, runBusyKeyMutation, t]);

  const deleteSkill = useCallback((skill: SkillInfo) => {
    const presentSuccess = () => feedback.success(t("capability.skills_removed", { name: skill.title || skill.name }));
    return runBusyKeyMutation(setBusySkillNames, skill.name, null, {
      failureFallback: t("capability.skills_delete_failed"),
      intent: { kind: "delete", skillName: skill.name },
      mutate: () => deleteSkillApi(skill.name),
      presentCommitted: presentSuccess,
      presentSuccess,
    });
  }, [feedback, runBusyKeyMutation, t]);

  const importLocal = useCallback((file: File) => {
    const presentSuccess = () => feedback.success(t("capability.skills_imported_file", { name: file.name }));
    return runImport(t("capability.skills_importing_file", { name: file.name }), {
      failureFallback: t("capability.skills_import_failed"),
      intent: {
        fileLastModified: file.lastModified,
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type,
        kind: "import_local",
      },
      mutate: () => importLocalSkillApi(file),
      presentCommitted: presentSuccess,
      presentSuccess,
    });
  }, [feedback, runImport, t]);

  const importGit = useCallback((url: string, branch?: string, path?: string) => {
    const normalizedUrl = url.trim();
    if (!normalizedUrl) return Promise.resolve();
    const normalizedBranch = branch?.trim() || "";
    const normalizedPath = path?.trim() || "";
    const presentSuccess = () => feedback.success(t("capability.skills_git_imported"));
    return runImport(t("capability.skills_git_importing"), {
      failureFallback: t("capability.skills_git_import_failed"),
      intent: { branch: normalizedBranch, kind: "import_git", path: normalizedPath, url: normalizedUrl },
      mutate: () => importGitSkillApi(normalizedUrl, normalizedBranch || undefined, normalizedPath || undefined),
      presentCommitted: presentSuccess,
      presentSuccess,
    });
  }, [feedback, runImport, t]);

  const importExternal = useCallback(async (item: ExternalSkillSearchItem) => {
    const presentSuccess = () => feedback.success(t("capability.skills_imported_file", { name: item.skill_slug }));
    await runBusyKeyMutation(
      setBusyExternalKeys,
      externalSkillKey(item),
      t("capability.skills_importing_file", { name: item.skill_slug }),
      {
        failureFallback: t("capability.skills_external_import_failed"),
        intent: {
          kind: "import_external",
          skillName: item.skill_slug,
          sourceKey: item.source_key || item.package_spec,
          sourceRef: item.package_spec,
        },
        mutate: () => importExternalSkillApi(item),
        onCommitted: closeExternalPreview,
        presentCommitted: presentSuccess,
        presentSuccess,
      },
    );
  }, [closeExternalPreview, feedback, runBusyKeyMutation, t]);

  return {
    busyExternalKeys,
    busySkillNames,
    checkUpdateNotice,
    checkUpdates: () => runUpdateCheck(true),
    checkingUpdates,
    checkingUpdatesManual,
    deleteSkill,
    fileInputRef,
    importDialogMode,
    importExternal,
    importGit,
    importLocal,
    importing,
    lastUpdateCheckedAt,
    setImportDialogMode,
    updateSkill,
  };
}
