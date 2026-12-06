/**
 * INPUT: 当前 Agent、精确 workspace 命令、文件选择与权威列表刷新函数。
 * OUTPUT: 串行命令、精确未知结果锁，以及保留逐文件结果证据的精简恢复反馈。
 * POS: workspace 文件命令控制器；已提交结果与列表刷新分阶段，未知副作用不自动重放。
 */

import { useCallback, useMemo, useRef, useState } from "react";

import { parseProjectIdFromScopeKey } from "@/hooks/agent/workspace-file-scope-model";
import {
  createWorkspaceEntryApi,
  deleteWorkspaceEntryApi,
  downloadWorkspaceFileApi,
  loadWorkspaceFileApi,
  renameWorkspaceEntryApi,
  uploadWorkspaceFileApi,
  WorkspaceFileSizeLimitError,
} from "@/lib/api/agent/agent-api";
import {
  createProjectWorkDirEntryApi,
  deleteProjectWorkDirEntryApi,
  downloadProjectWorkDirFileApi,
  loadProjectWorkDirFileApi,
  renameProjectWorkDirEntryApi,
  uploadProjectWorkDirFileApi,
} from "@/lib/api/project/project-api";
import {
  getDesktopWorkspaceFileApplications,
  openDesktopWorkspaceFile,
  type DesktopFileApplicationsResult,
  type DesktopWorkspaceFileOpenTarget,
} from "@/lib/desktop-bridge/desktop-bridge";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { TranslationKey } from "@/shared/i18n/messages";
import type {
  WorkspaceEntryMutationResponse,
  WorkspaceEntryRenameResponse,
  WorkspaceFileEntry,
} from "@/types/agent/agent";
import {
  appendLocalAttachments,
  buildLocalAttachmentBatch,
} from "@/features/conversation/shared/composer/attachments/composer-local-attachment-model";
import { MAX_COMPOSER_ATTACHMENT_SIZE_BYTES } from "@/features/conversation/shared/composer/attachments/composer-attachments";
import { useComposerDraftStore } from "@/features/conversation/shared/composer/composer-draft-store";
import { projectMutationFailure } from "@/lib/error-message";
import { writeTextToClipboard } from "@/shared/lib/browser/clipboard";
import {
  useFencedMutation,
  type FencedMutationToken,
} from "@/shared/lib/react/use-owner-fenced-request";
import type { FeedbackBannerProps } from "@/shared/ui/feedback/feedback-banner-contract";

import {
  getParentWorkspacePath,
  joinLocalWorkspacePath,
  joinWorkspacePath,
} from "./workspace-path-model";
import {
  getWorkspaceMutationIntentKey,
  groupWorkspaceUploadOutcomes,
  reconcileWorkspaceMutation,
  type WorkspaceMutationIntent,
  type WorkspaceReconciledMutation,
  type WorkspaceUploadOutcome,
} from "./workspace-command-recovery";

type WorkspaceCommand =
  | "upload" | "create" | "rename" | "delete"
  | "download" | "open" | "copy-path" | "add-to-chat";
type WorkspaceFeedbackAction = "allow-new-intent" | "refresh";

interface WorkspaceCommandFeedback {
  action: WorkspaceFeedbackAction | null;
  impact: string;
  nextStep: string;
  recoveryKey: string | null;
  title: string;
  tone: FeedbackBannerProps["tone"];
}

interface PendingWorkspaceRecovery {
  canStartNewIntent: boolean;
  intent: WorkspaceMutationIntent;
  listChecked: boolean;
  uploadOutcomes: WorkspaceUploadOutcome[] | null;
}

interface WorkspaceOpenApplicationsState {
  isLoading: boolean;
  path: string;
  requestId: number;
  result: DesktopFileApplicationsResult | null;
  scopeKey: string;
}

interface UseWorkspaceCommandsOptions {
  agentId: string;
  composerDraftScopeKey: string | null;
  refreshFiles: () => Promise<WorkspaceFileEntry[] | null>;
  workspaceRoot: string;
}

const COMMAND_ERROR_MESSAGES: Record<WorkspaceCommand, string> = {
  upload: "上传文件失败",
  create: "创建工作区条目失败",
  rename: "重命名失败",
  delete: "删除失败",
  download: "处理文件失败",
  open: "打开文件失败",
  "copy-path": "复制路径失败",
  "add-to-chat": "添加文件到聊天失败",
};

const COMMAND_ERROR_KEYS: Partial<Record<WorkspaceCommand, TranslationKey>> = {
  open: "room.workspace_open_failed",
  "copy-path": "room.workspace_copy_path_failed",
  "add-to-chat": "room.workspace_add_to_chat_failed",
};

function asUploadFileIdentity(file: File) {
  return { lastModified: file.lastModified, name: file.name, size: file.size, type: file.type };
}

export function useWorkspaceCommands({
  agentId,
  composerDraftScopeKey,
  refreshFiles,
  workspaceRoot,
}: UseWorkspaceCommandsOptions) {
  const { t } = useI18n();
  const scopeRef = useRef(agentId);
  scopeRef.current = agentId;
  const mutationFence = useFencedMutation<WorkspaceCommand>(agentId);
  const { begin, finish, isCurrent } = mutationFence;
  const recoveryLocksRef = useRef(new Map<string, PendingWorkspaceRecovery>());
  const recoveryRequestSequenceRef = useRef(0);
  const applicationRequestRef = useRef(0);
  const [feedbackState, setFeedbackState] = useState<{
    feedback: WorkspaceCommandFeedback | null;
    scopeKey: string;
  }>({ feedback: null, scopeKey: agentId });
  const [openApplicationsState, setOpenApplicationsState] =
    useState<WorkspaceOpenApplicationsState | null>(null);

  const setScopedFeedback = useCallback((
    scopeKey: string,
    feedback: WorkspaceCommandFeedback | null,
  ) => setFeedbackState({ feedback, scopeKey }), []);

  const mutationActionLabel = useCallback((intent: WorkspaceMutationIntent): string => {
    switch (intent.command) {
      case "create":
        return t(intent.entryType === "directory"
          ? "room.workspace_create_folder_title"
          : "room.workspace_create_file_title");
      case "rename": return t("home.rename");
      case "delete": return t("room.workspace_delete_title");
      case "upload": return t("room.workspace_action_upload");
    }
  }, [t]);

  const formatUploadNames = useCallback((names: string[]): string => {
    if (names.length === 0) return t("room.workspace_upload_status_none");
    const visibleNames = names.slice(0, 5).join(", ");
    return names.length > 5
      ? t("room.workspace_upload_status_more", { count: names.length - 5, names: visibleNames })
      : visibleNames;
  }, [t]);

  const uploadOutcomeSummary = useCallback((outcomes: WorkspaceUploadOutcome[]): string => {
    const grouped = groupWorkspaceUploadOutcomes(outcomes);
    return t("room.workspace_upload_status_summary", {
      completed: formatUploadNames(grouped.completed),
      notApplied: formatUploadNames(grouped.not_applied),
      notStarted: formatUploadNames(grouped.not_started),
      unconfirmed: formatUploadNames(grouped.unconfirmed),
    });
  }, [formatUploadNames, t]);

  const unknownFeedback = useCallback((
    recoveryKey: string,
    recovery: PendingWorkspaceRecovery,
  ): WorkspaceCommandFeedback => ({
    action: recovery.listChecked && recovery.canStartNewIntent ? "allow-new-intent" : "refresh",
    impact: recovery.uploadOutcomes
      ? t("room.workspace_upload_unknown_impact", { summary: uploadOutcomeSummary(recovery.uploadOutcomes) })
      : t("room.workspace_mutation_unknown_impact", { action: mutationActionLabel(recovery.intent) }),
    nextStep: recovery.listChecked
      ? t(recovery.canStartNewIntent ? "room.workspace_mutation_checked_next" : "room.workspace_mutation_wait_next")
      : t("room.workspace_mutation_unknown_next"),
    recoveryKey,
    title: t("capability.scheduled_mutation_unknown_title"),
    tone: "warning",
  }), [mutationActionLabel, t, uploadOutcomeSummary]);

  const safeRefreshFiles = useCallback(async (): Promise<WorkspaceFileEntry[] | null> => {
    try { return await refreshFiles(); } catch { return null; }
  }, [refreshFiles]);

  const refreshAfterCommittedMutation = useCallback(async (
    token: FencedMutationToken<string>,
  ): Promise<boolean> => {
    const files = await safeRefreshFiles();
    if (files === null && isCurrent(token)) {
      setScopedFeedback(token.scopeKey, {
        action: "refresh",
        impact: t("room.workspace_committed_refresh_impact"),
        nextStep: t("room.workspace_committed_refresh_next"),
        recoveryKey: null,
        title: t("room.workspace_committed_refresh_title"),
        tone: "warning",
      });
    }
    return files !== null;
  }, [isCurrent, safeRefreshFiles, setScopedFeedback, t]);

  const beginCommand = useCallback((command: WorkspaceCommand) => {
    const token = begin(command);
    if (token) setScopedFeedback(token.scopeKey, null);
    return token;
  }, [begin, setScopedFeedback]);

  const applyReconciliationResult = useCallback((
    scopeKey: string,
    recoveryKey: string,
    recovery: PendingWorkspaceRecovery,
    files: WorkspaceFileEntry[] | null,
    reconciledNextKey: TranslationKey,
  ): WorkspaceReconciledMutation | null => {
    if (files !== null && recovery.intent.command !== "upload") {
      const reconciled = reconcileWorkspaceMutation(recovery.intent, files);
      if (reconciled) {
        recoveryLocksRef.current.delete(recoveryKey);
        setScopedFeedback(scopeKey, {
          action: null,
          impact: t("room.workspace_reconciled_impact"),
          nextStep: t(reconciledNextKey),
          recoveryKey: null,
          title: t("room.workspace_reconciled_title"),
          tone: "success",
        });
        return reconciled;
      }
    }
    const checkedRecovery = { ...recovery, listChecked: files !== null };
    recoveryLocksRef.current.set(recoveryKey, checkedRecovery);
    setScopedFeedback(scopeKey, unknownFeedback(recoveryKey, checkedRecovery));
    return null;
  }, [setScopedFeedback, t, unknownFeedback]);

  const runCommand = useCallback(async <Result,>(
    command: WorkspaceCommand,
    mutation: (scopeKey: string) => Promise<Result>,
  ): Promise<Result | null> => {
    const token = beginCommand(command);
    if (!token) return null;
    try {
      const result = await mutation(token.scopeKey);
      return isCurrent(token) ? result : null;
    } catch {
      if (isCurrent(token)) {
        setScopedFeedback(token.scopeKey, {
          action: null,
          impact: t("room.workspace_read_action_failed_impact"),
          nextStep: t("room.workspace_read_action_failed_next"),
          recoveryKey: null,
          title: COMMAND_ERROR_KEYS[command]
            ? t(COMMAND_ERROR_KEYS[command] as TranslationKey)
            : COMMAND_ERROR_MESSAGES[command],
          tone: "error",
        });
      }
      return null;
    } finally {
      finish(token);
    }
  }, [beginCommand, finish, isCurrent, setScopedFeedback, t]);

  const recoverMutation = useCallback(async (
    token: FencedMutationToken<string>,
    recoveryKey: string,
    recovery: PendingWorkspaceRecovery,
  ): Promise<WorkspaceReconciledMutation | null> => {
    recoveryLocksRef.current.set(recoveryKey, recovery);
    const files = await safeRefreshFiles();
    if (!isCurrent(token)) return null;
    return applyReconciliationResult(
      token.scopeKey,
      recoveryKey,
      recovery,
      files,
      "room.workspace_reconciled_next",
    );
  }, [applyReconciliationResult, isCurrent, safeRefreshFiles]);

  const runMutationCommand = useCallback(async <Result,>(
    command: Extract<WorkspaceCommand, "create" | "delete" | "rename">,
    intent: WorkspaceMutationIntent,
    mutation: (scopeKey: string) => Promise<Result>,
  ): Promise<Result | null> => {
    const recoveryKey = getWorkspaceMutationIntentKey(intent);
    const existingRecovery = recoveryLocksRef.current.get(recoveryKey);
    if (existingRecovery) {
      setScopedFeedback(agentId, unknownFeedback(recoveryKey, existingRecovery));
      return null;
    }
    const token = beginCommand(command);
    if (!token) return null;
    try {
      const result = await mutation(token.scopeKey);
      await refreshAfterCommittedMutation(token);
      return isCurrent(token) ? result : null;
    } catch (error) {
      if (!isCurrent(token)) return null;
      const failure = projectMutationFailure(error, COMMAND_ERROR_MESSAGES[command]);
      if (failure.effect === "not_applied") {
        setScopedFeedback(token.scopeKey, {
          action: null,
          impact: t("room.workspace_mutation_not_applied_impact"),
          nextStep: t("room.workspace_mutation_not_applied_next"),
          recoveryKey: null,
          title: t("room.workspace_mutation_not_applied_title", { action: mutationActionLabel(intent) }),
          tone: "error",
        });
        return null;
      }
      const reconciled = await recoverMutation(token, recoveryKey, {
        canStartNewIntent: failure.effect === "unknown",
        intent,
        listChecked: false,
        uploadOutcomes: null,
      });
      return reconciled ? (reconciled.result as Result) : null;
    } finally {
      finish(token);
    }
  }, [
    agentId, beginCommand, finish, isCurrent, mutationActionLabel,
    recoverMutation, refreshAfterCommittedMutation, setScopedFeedback, t, unknownFeedback,
  ]);

  const uploadFiles = useCallback(async (
    files: File[],
    targetDirectory: string | null,
  ): Promise<true | null> => {
    const token = beginCommand("upload");
    if (!token) return null;
    const targetPath = targetDirectory ? `${targetDirectory}/` : undefined;
    const outcomes: WorkspaceUploadOutcome[] = files.map((file) => ({ name: file.name, status: "not_started" }));
    let committedWithoutResponse = false;
    try {
      for (const [index, file] of files.entries()) {
        if (!isCurrent(token)) return null;
        const intent: WorkspaceMutationIntent = {
          agentId: token.scopeKey,
          command: "upload",
          file: asUploadFileIdentity(file),
          targetDirectory,
        };
        const recoveryKey = getWorkspaceMutationIntentKey(intent);
        const existingRecovery = recoveryLocksRef.current.get(recoveryKey);
        if (existingRecovery) {
          outcomes[index] = { name: file.name, status: "unconfirmed" };
          const pending = { ...existingRecovery, uploadOutcomes: outcomes };
          recoveryLocksRef.current.set(recoveryKey, pending);
          setScopedFeedback(token.scopeKey, unknownFeedback(recoveryKey, pending));
          return null;
        }
        try {
          const projectId = parseProjectIdFromScopeKey(token.scopeKey);
          if (projectId) {
            await uploadProjectWorkDirFileApi(projectId, file, targetPath);
          } else {
            await uploadWorkspaceFileApi(token.scopeKey, file, targetPath);
          }
          outcomes[index] = { name: file.name, status: "completed" };
        } catch (error) {
          if (!isCurrent(token)) return null;
          const failure = projectMutationFailure(error, COMMAND_ERROR_MESSAGES.upload);
          if (failure.effect === "committed") {
            outcomes[index] = { name: file.name, status: "completed" };
            committedWithoutResponse = true;
            continue;
          }
          if (failure.effect === "not_applied") {
            outcomes[index] = { name: file.name, status: "not_applied" };
            if (outcomes.some((outcome) => outcome.status === "completed")) await safeRefreshFiles();
            if (isCurrent(token)) {
              setScopedFeedback(token.scopeKey, {
                action: null,
                impact: t("room.workspace_upload_partial_impact", { summary: uploadOutcomeSummary(outcomes) }),
                nextStep: t("room.workspace_upload_not_applied_next"),
                recoveryKey: null,
                title: t("room.workspace_upload_partial_title"),
                tone: "error",
              });
            }
            return null;
          }
          outcomes[index] = { name: file.name, status: "unconfirmed" };
          await recoverMutation(token, recoveryKey, {
            canStartNewIntent: failure.effect === "unknown",
            intent,
            listChecked: false,
            uploadOutcomes: outcomes,
          });
          return null;
        }
      }
      const refreshed = await refreshAfterCommittedMutation(token);
      if (committedWithoutResponse && refreshed && isCurrent(token)) {
        const completedNames = outcomes
          .filter((outcome) => outcome.status === "completed")
          .map((outcome) => outcome.name);
        setScopedFeedback(token.scopeKey, {
          action: null,
          impact: t("room.workspace_upload_committed_impact", { names: formatUploadNames(completedNames) }),
          nextStep: t("room.workspace_upload_committed_next"),
          recoveryKey: null,
          title: t("room.workspace_upload_committed_title"),
          tone: "success",
        });
      }
      return isCurrent(token) ? true : null;
    } finally {
      finish(token);
    }
  }, [
    beginCommand, finish, formatUploadNames, isCurrent, recoverMutation,
    refreshAfterCommittedMutation, safeRefreshFiles, setScopedFeedback, t,
    unknownFeedback, uploadOutcomeSummary,
  ]);

  const createEntry = useCallback((
    entryType: "file" | "directory",
    parentPath: string | null,
    name: string,
  ): Promise<WorkspaceEntryMutationResponse | null> => {
    const path = joinWorkspacePath(parentPath, name);
    return runMutationCommand(
      "create",
      { agentId, command: "create", entryType, path },
      (scopeKey) => {
        const projectId = parseProjectIdFromScopeKey(scopeKey);
        return projectId
          ? createProjectWorkDirEntryApi(projectId, path, entryType)
          : createWorkspaceEntryApi(scopeKey, path, entryType);
      },
    );
  }, [agentId, runMutationCommand]);

  const renameEntry = useCallback((
    entry: WorkspaceFileEntry,
    name: string,
  ): Promise<WorkspaceEntryRenameResponse | null> => {
    const newPath = joinWorkspacePath(getParentWorkspacePath(entry.path), name);
    return runMutationCommand(
      "rename",
      { agentId, command: "rename", isDirectory: entry.is_dir, newPath, path: entry.path },
      (scopeKey) => {
        const projectId = parseProjectIdFromScopeKey(scopeKey);
        return projectId
          ? renameProjectWorkDirEntryApi(projectId, entry.path, newPath)
          : renameWorkspaceEntryApi(scopeKey, entry.path, newPath);
      },
    );
  }, [agentId, runMutationCommand]);

  const deleteEntry = useCallback((
    entry: WorkspaceFileEntry,
  ): Promise<WorkspaceEntryMutationResponse | null> => runMutationCommand(
    "delete",
    { agentId, command: "delete", path: entry.path },
    (scopeKey) => {
      const projectId = parseProjectIdFromScopeKey(scopeKey);
      return projectId
        ? deleteProjectWorkDirEntryApi(projectId, entry.path)
        : deleteWorkspaceEntryApi(scopeKey, entry.path);
    },
  ), [agentId, runMutationCommand]);

  const downloadEntry = useCallback((entry: WorkspaceFileEntry) => runCommand("download", async (scopeKey) => {
    const projectId = parseProjectIdFromScopeKey(scopeKey);
    if (projectId) {
      await downloadProjectWorkDirFileApi(projectId, entry.path, entry.name);
    } else {
      await downloadWorkspaceFileApi(scopeKey, entry.path, entry.name);
    }
    return true as const;
  }), [runCommand]);

  const openEntry = useCallback((
    entry: WorkspaceFileEntry,
    target: DesktopWorkspaceFileOpenTarget,
    applicationPath?: string,
  ) => runCommand("open", async () => {
    if (!workspaceRoot.trim()) throw new Error(t("room.workspace_open_failed"));
    await openDesktopWorkspaceFile(joinLocalWorkspacePath(workspaceRoot, entry.path), target, applicationPath);
    return true as const;
  }), [runCommand, t, workspaceRoot]);

  const copyEntryPath = useCallback((entry: WorkspaceFileEntry) => runCommand("copy-path", async () => {
    if (!workspaceRoot.trim() || !await writeTextToClipboard(joinLocalWorkspacePath(workspaceRoot, entry.path))) {
      throw new Error(t("room.workspace_copy_path_failed"));
    }
    return true as const;
  }), [runCommand, t, workspaceRoot]);

  const loadOpenApplications = useCallback(async (entry: WorkspaceFileEntry): Promise<void> => {
    if (!workspaceRoot.trim()) return;
    const requestId = ++applicationRequestRef.current;
    const localPath = joinLocalWorkspacePath(workspaceRoot, entry.path);
    setOpenApplicationsState({ isLoading: true, path: entry.path, requestId, result: null, scopeKey: agentId });
    let result: DesktopFileApplicationsResult | null = null;
    try {
      result = await getDesktopWorkspaceFileApplications(localPath);
    } catch {
      result = null;
    }
    if (scopeRef.current === agentId && applicationRequestRef.current === requestId) {
      setOpenApplicationsState({ isLoading: false, path: entry.path, requestId, result, scopeKey: agentId });
    }
  }, [agentId, workspaceRoot]);

  const addEntryToChat = useCallback((entry: WorkspaceFileEntry) => runCommand("add-to-chat", async (scopeKey) => {
    const draftScopeKey = composerDraftScopeKey?.trim();
    if (!draftScopeKey) throw new Error(t("room.workspace_chat_unavailable"));
    if ((entry.size ?? 0) > MAX_COMPOSER_ATTACHMENT_SIZE_BYTES) {
      throw new Error(t("composer.attachment_too_large", { name: entry.name }));
    }
    let file: File;
    try {
      const projectId = parseProjectIdFromScopeKey(scopeKey);
      file = projectId
        ? await loadProjectWorkDirFileApi(projectId, entry.path, entry.name, MAX_COMPOSER_ATTACHMENT_SIZE_BYTES)
        : await loadWorkspaceFileApi(scopeKey, entry.path, entry.name, MAX_COMPOSER_ATTACHMENT_SIZE_BYTES);
    } catch (error) {
      if (error instanceof WorkspaceFileSizeLimitError) {
        throw new Error(t("composer.attachment_too_large", { name: entry.name }));
      }
      throw error;
    }
    const batch = buildLocalAttachmentBatch([file]);
    const rejection = batch.rejections[0];
    if (rejection) {
      throw new Error(t(
        rejection.code === "too_large" ? "composer.attachment_too_large" : "composer.attachment_format_unsupported",
        { name: rejection.fileName },
      ));
    }
    const addition = batch.attachments[0];
    if (!addition) throw new Error(t("room.workspace_add_to_chat_failed"));

    const outcome: { value: "added" | "full" | "goal" } = { value: "full" };
    useComposerDraftStore.getState().update_composer_draft(draftScopeKey, (current) => {
      if (current.inputMode === "goal") {
        outcome.value = "goal";
        return current;
      }
      const attachments = appendLocalAttachments(current.attachments, [addition]);
      if (!attachments.some((item) => item.id === addition.id)) return current;
      outcome.value = "added";
      return { ...current, attachments };
    });
    if (outcome.value === "goal") throw new Error(t("composer.goal_attachment_unsupported"));
    if (outcome.value === "full") throw new Error(t("room.workspace_attachment_limit_reached"));
    return true as const;
  }), [composerDraftScopeKey, runCommand, t]);

  const clearFeedback = useCallback(() => {
    setFeedbackState((current) => (current.scopeKey === agentId ? { ...current, feedback: null } : current));
  }, [agentId]);

  const reconcilePendingRecovery = useCallback(async (recoveryKey: string): Promise<void> => {
    const recovery = recoveryLocksRef.current.get(recoveryKey);
    if (!recovery || recovery.intent.agentId !== agentId || !recovery.canStartNewIntent) return;
    const requestId = ++recoveryRequestSequenceRef.current;
    const files = await safeRefreshFiles();
    if (
      scopeRef.current !== recovery.intent.agentId
      || recoveryRequestSequenceRef.current !== requestId
      || recoveryLocksRef.current.get(recoveryKey) !== recovery
    ) {
      return;
    }
    applyReconciliationResult(
      recovery.intent.agentId,
      recoveryKey,
      recovery,
      files,
      "room.workspace_reconciled_finish_next",
    );
  }, [agentId, applyReconciliationResult, safeRefreshFiles]);

  const allowNewIntent = useCallback((recoveryKey: string): void => {
    const recovery = recoveryLocksRef.current.get(recoveryKey);
    if (!recovery || recovery.intent.agentId !== agentId) return;
    recoveryLocksRef.current.delete(recoveryKey);
    setScopedFeedback(agentId, {
      action: null,
      impact: t("room.workspace_new_intent_impact"),
      nextStep: t("room.workspace_new_intent_next"),
      recoveryKey: null,
      title: t("room.workspace_new_intent_title"),
      tone: "info",
    });
  }, [agentId, setScopedFeedback, t]);

  const refreshCommittedList = useCallback(async (): Promise<void> => {
    const requestId = ++recoveryRequestSequenceRef.current;
    const scopeKey = agentId;
    const files = await safeRefreshFiles();
    if (files !== null && scopeRef.current === scopeKey && recoveryRequestSequenceRef.current === requestId) {
      setFeedbackState((current) => (current.scopeKey === scopeKey ? { ...current, feedback: null } : current));
    }
  }, [agentId, safeRefreshFiles]);

  const currentFeedback = feedbackState.scopeKey === agentId ? feedbackState.feedback : null;
  const currentOpenApplications = openApplicationsState?.scopeKey === agentId ? openApplicationsState : null;

  const feedback = useMemo<FeedbackBannerProps | null>(() => {
    const item = currentFeedback;
    if (!item) return null;
    const onClick = item.action === "allow-new-intent" && item.recoveryKey
      ? () => allowNewIntent(item.recoveryKey as string)
      : item.action === "refresh" && item.recoveryKey
        ? () => void reconcilePendingRecovery(item.recoveryKey as string)
        : item.action === "refresh"
          ? () => void refreshCommittedList()
          : null;
    if (onClick && (item.tone === "error" || item.tone === "warning")) {
      return {
        action: {
          label: item.action === "allow-new-intent" ? t("room.workspace_allow_new_intent_action") : t("common.refresh"),
          onClick,
        },
        impact: item.impact,
        onDismiss: clearFeedback,
        title: item.title,
        tone: item.tone,
      };
    }
    return { impact: item.impact, nextStep: item.nextStep, onDismiss: clearFeedback, title: item.title, tone: item.tone };
  }, [allowNewIntent, clearFeedback, currentFeedback, reconcilePendingRecovery, refreshCommittedList, t]);

  return {
    activeCommand: mutationFence.activeAction,
    addEntryToChat,
    clearFeedback,
    copyEntryPath,
    createEntry,
    deleteEntry,
    downloadEntry,
    feedback,
    loadOpenApplications,
    openApplications: currentOpenApplications,
    openEntry,
    renameEntry,
    uploadFiles,
  };
}
