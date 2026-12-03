// INPUT: SharedWorkspace API、当前权限与本地表单草稿。
// OUTPUT: 分离 mutation 提交和后续目录刷新的共享工作区管理状态。
// POS: SharedWorkspace Admin 控制器；响应未知时只允许对账，不重复写入。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createSharedWorkspaceApi,
  getSharedWorkspacesApi,
  updateSharedWorkspaceMemberApi,
} from "@/lib/api/account/shared-workspace-api";
import { useI18n } from "@/shared/i18n/i18n-context";
import type { SharedWorkspaceAccess, SharedWorkspace } from "@/types/settings/shared-workspace";

import {
  buildSharedWorkspaceFeedback,
  buildSharedWorkspaceMutationFeedback,
  workspaceMemberDraftKey,
  type SharedWorkspaceAdminViewModel,
  type SharedWorkspaceFeedback,
} from "./shared-workspace-admin-model";

interface UseSharedWorkspaceAdminOptions {
  canManageMembers: boolean;
}

export function useSharedWorkspaceAdmin({
  canManageMembers,
}: UseSharedWorkspaceAdminOptions) {
  const { t } = useI18n();
  const [workspaces, setSharedWorkspaces] = useState<SharedWorkspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [newSharedWorkspaceId, setNewSharedWorkspaceId] = useState("");
  const [memberDrafts, setMemberDrafts] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<SharedWorkspaceFeedback | null>(null);
  const [mutationsBlocked, setMutationsBlocked] = useState(false);
  const mutationsBlockedRef = useRef(false);
  const transactionRunning = useRef(false);
  const updateMutationBlock = useCallback((blocked: boolean) => {
    mutationsBlockedRef.current = blocked;
    setMutationsBlocked(blocked);
  }, []);

  const runTransaction = useCallback(async (
    key: string,
    request: () => Promise<void>,
  ) => {
    if (transactionRunning.current || mutationsBlockedRef.current) {
      return false;
    }
    transactionRunning.current = true;
    setPendingKey(key);
    try {
      await request();
      return true;
    } finally {
      transactionRunning.current = false;
      setPendingKey(null);
    }
  }, []);

  const loadSharedWorkspaces = useCallback(async () => {
    if (transactionRunning.current) return;
    transactionRunning.current = true;
    setLoading(true);
    try {
      setSharedWorkspaces(await getSharedWorkspacesApi());
      updateMutationBlock(false);
      setFeedback((current) => (
        current?.blocksMutation || current?.tone === "error" ? null : current
      ));
    } catch (error) {
      setFeedback(buildSharedWorkspaceFeedback(t, "load-failed", error));
    } finally {
      transactionRunning.current = false;
      setLoading(false);
    }
  }, [t, updateMutationBlock]);

  useEffect(() => {
    void loadSharedWorkspaces();
  }, [loadSharedWorkspaces]);

  const createSharedWorkspace = useCallback(async () => {
    const workspaceId = newSharedWorkspaceId.trim();
    if (!workspaceId) {
      setFeedback(buildSharedWorkspaceFeedback(t, "create-invalid"));
      return;
    }
    await runTransaction("create-workspace", async () => {
      try {
        const workspace = await createSharedWorkspaceApi(workspaceId);
        setSharedWorkspaces((current) => {
          const next = current.filter((item) => item.shared_workspace_id !== workspace.shared_workspace_id);
          return [...next, workspace].sort((left, right) =>
            left.shared_workspace_id.localeCompare(right.shared_workspace_id),
          );
        });
        setNewSharedWorkspaceId("");
        setFeedback(buildSharedWorkspaceFeedback(t, "create-succeeded"));
      } catch (error) {
        const nextFeedback = buildSharedWorkspaceMutationFeedback(t, "create", error);
        updateMutationBlock(Boolean(nextFeedback.blocksMutation));
        setFeedback(nextFeedback);
      }
    });
  }, [newSharedWorkspaceId, runTransaction, t, updateMutationBlock]);

  const updateMember = useCallback(async (
    workspaceId: string,
    ownerUserId: string,
    access: SharedWorkspaceAccess,
  ): Promise<boolean> => {
    if (!canManageMembers || !ownerUserId.trim()) {
      return false;
    }
    let succeeded = false;
    await runTransaction(`member:${workspaceId}:${ownerUserId}`, async () => {
      try {
        await updateSharedWorkspaceMemberApi(workspaceId, ownerUserId.trim(), access);
        succeeded = true;
      } catch (error) {
        const nextFeedback = buildSharedWorkspaceMutationFeedback(t, "grant", error);
        updateMutationBlock(Boolean(nextFeedback.blocksMutation));
        setFeedback(nextFeedback);
        return;
      }
      try {
        setSharedWorkspaces(await getSharedWorkspacesApi());
        setFeedback(buildSharedWorkspaceFeedback(t, "grant-succeeded"));
      } catch (error) {
        updateMutationBlock(true);
        setFeedback({
          ...buildSharedWorkspaceFeedback(t, "grant-refresh-failed", error),
          blocksMutation: true,
        });
      }
    });
    return succeeded;
  }, [canManageMembers, runTransaction, t, updateMutationBlock]);

  const addMember = useCallback(async (workspaceId: string) => {
    const draftKey = workspaceMemberDraftKey(workspaceId);
    const ownerUserId = memberDrafts[draftKey]?.trim() ?? "";
    if (!ownerUserId) {
      setFeedback(buildSharedWorkspaceFeedback(t, "grant-failed"));
      return;
    }
    if (await updateMember(workspaceId, ownerUserId, "write")) {
      setMemberDrafts((current) => ({ ...current, [draftKey]: "" }));
    }
  }, [memberDrafts, t, updateMember]);

  const changeMemberDraft = useCallback((workspaceId: string, value: string) => {
    const draftKey = workspaceMemberDraftKey(workspaceId);
    setMemberDrafts((current) => ({ ...current, [draftKey]: value }));
  }, []);

  const viewModel: SharedWorkspaceAdminViewModel = useMemo(() => ({
    canManageMembers,
    feedback,
    loading,
    memberDrafts,
    mutationsBlocked,
    newSharedWorkspaceId,
    pendingKey,
    workspaces,
  }), [
    canManageMembers,
    feedback,
    loading,
    memberDrafts,
    mutationsBlocked,
    newSharedWorkspaceId,
    pendingKey,
    workspaces,
  ]);

  return {
    viewModel,
    addMember,
    changeMemberDraft,
    createSharedWorkspace,
    dismissFeedback: () => setFeedback(null),
    refreshSharedWorkspaces: loadSharedWorkspaces,
    setNewSharedWorkspaceId,
    updateMember,
  };
}
