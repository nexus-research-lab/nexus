/**
 * INPUT: scope-fenced 文档读写适配器、可选缓存初值与 workspace live 状态。
 * OUTPUT: 统一 revision 乐观锁加载、条件保存、未知结果对账、冲突决策与迟到响应栅栏。
 * POS: Workspace Text Editor、Agent Profile Editor 与 Memory Document 共用的受控编辑器核心。
 */
import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";

import { ApiRequestError } from "@/lib/api/core/http-error";
import { getResourceFailure, type ResourceFailure } from "@/lib/error-message";
import { isAuthOwnerScopeGenerationCurrent } from "@/shared/auth/auth-owner-generation";
import { useAuthOwnerScopeGeneration } from "@/shared/lib/react/use-owner-fenced-request";
import { useResettableState } from "@/shared/lib/react/state-hooks";
import type { WorkspaceFileContent } from "@/types/agent/agent";
import type { WorkspaceLiveFileState } from "@/types/app/workspace-live";

import {
  classifyRevisionSaveReconciliation,
  completedLiveFileVersion,
  projectRevisionSaveIssue,
  resolveLiveFileUpdateIntent,
  type ConsumedLiveFileVersion,
  type RevisionDocumentSaveIssue,
} from "./revision-document-model";

export interface RevisionDocumentEditorState {
  command: "reconcile" | "save" | null;
  draftContent: string;
  hasLoadedContent: boolean;
  isEditing: boolean;
  isLoading: boolean;
  requiresChunkedPreview: boolean;
  resourceFailure: ResourceFailure | null;
  revision: string | null;
  savedContent: string;
  saveIssue: RevisionDocumentSaveIssue | null;
  scopeKey: string;
}

export interface RevisionDocumentEditorAdapter {
  /** 权限/访问失败时是否立即清空已加载正文与草稿（工作区文件为 true）。 */
  clearOnAccessError?: boolean;
  /** 保存后若草稿未再修改，是否自动退出编辑态（Memory 文档为 true）。 */
  exitEditingOnSave?: boolean;
  fallbackLoadError: string;
  fallbackSaveError: string;
  initialCached?: WorkspaceFileContent | null;
  isExternalWriting: boolean;
  liveFilter?: { agentId: string; path: string };
  liveState?: WorkspaceLiveFileState;
  onAccessError?: () => void;
  onLoaded?: (response: WorkspaceFileContent) => void;
  onSaved?: (response: WorkspaceFileContent) => void;
  onTooLargeError?: () => void;
  read: () => Promise<WorkspaceFileContent>;
  /** 对账确认远端 revision 未变时落地的 issue 类型（文本编辑器用 retry_ready，Memory 用 not_applied）。 */
  reconcileRetryKind?: "not_applied" | "retry_ready";
  /** 空字符串表示无有效文档，跳过自动加载。 */
  scopeId: string;
  /** 进入编辑态是否要求已加载且有 revision（工作区文本编辑器为 true）。 */
  strictEditGate?: boolean;
  validateResponse?: (response: WorkspaceFileContent) => boolean;
  write: (content: string, expectedRevision: string) => Promise<WorkspaceFileContent>;
}

interface EditorScope {
  active: boolean;
  key: string;
  ownerGeneration: number;
}

interface ActiveToken extends EditorScope {
  attemptedDraft: string;
  expectedRevision: string;
  id: number;
}

type SaveMode = "normal" | "overwrite_conflict";

export function useRevisionDocumentEditor(adapter: RevisionDocumentEditorAdapter) {
  const ownerGeneration = useAuthOwnerScopeGeneration();
  const active = Boolean(adapter.scopeId);
  const scopeKey = active ? `${ownerGeneration}\u0000${adapter.scopeId}` : "";
  const scopeRef = useRef<EditorScope>({ active, key: scopeKey, ownerGeneration });
  scopeRef.current = { active, key: scopeKey, ownerGeneration };
  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;

  const [state, setState] = useResettableState(
    createEditorState(scopeKey, active, adapter.initialCached ?? null),
    scopeKey,
  );
  const commit = useCallback((
    expectedScopeKey: string,
    update: (current: RevisionDocumentEditorState) => RevisionDocumentEditorState,
  ) => {
    setState((current) => (current.scopeKey === expectedScopeKey ? update(current) : current));
  }, [setState]);

  const loadSeqRef = useRef(0);
  const saveSeqRef = useRef(0);
  const reconcileSeqRef = useRef(0);
  const saveTokenRef = useRef<ActiveToken | null>(null);
  const reconcileTokenRef = useRef<ActiveToken | null>(null);

  const liveVersionRef = useRef(completedLiveFileVersion(adapter.liveState));
  liveVersionRef.current = completedLiveFileVersion(adapter.liveState);
  const consumedLiveRef = useRef<ConsumedLiveFileVersion>({
    scopeKey,
    version: completedLiveFileVersion(adapter.liveState),
  });

  const isDirty = state.draftContent !== state.savedContent;
  const isSaving = state.command === "save";
  const isReconciling = state.command === "reconcile";

  const loadContent = useCallback(async (): Promise<void> => {
    const scope = scopeRef.current;
    if (
      !scope.active
      || saveTokenRef.current?.key === scope.key
      || reconcileTokenRef.current?.key === scope.key
    ) {
      return;
    }
    const requestId = loadSeqRef.current + 1;
    loadSeqRef.current = requestId;
    const cfg = adapterRef.current;
    commit(scope.key, (current) => (
      current.hasLoadedContent && cfg.clearOnAccessError
        ? current
        : {
            ...current,
            isLoading: true,
            resourceFailure: current.resourceFailure?.access ? current.resourceFailure : null,
          }
    ));
    try {
      const response = await cfg.read();
      if (!isCurrentSeq(scopeRef, scope, loadSeqRef, requestId)) return;
      if (cfg.validateResponse && !cfg.validateResponse(response)) {
        throw new Error(cfg.fallbackLoadError);
      }
      cfg.onLoaded?.(response);
      commit(scope.key, (current) => mergeLoadedDocument(current, response, Boolean(cfg.clearOnAccessError)));
    } catch (error) {
      if (!isCurrentSeq(scopeRef, scope, loadSeqRef, requestId)) return;
      const failure = getResourceFailure(error, cfg.fallbackLoadError);
      if (isWorkspaceWholeFileTooLarge(error)) {
        cfg.onTooLargeError?.();
        commit(scope.key, (current) => ({
          ...current,
          isLoading: false,
          requiresChunkedPreview: true,
          resourceFailure: failure,
        }));
        return;
      }
      if (failure.access) cfg.onAccessError?.();
      commit(scope.key, (current) => (
        failure.access && cfg.clearOnAccessError
          ? clearStateForAccess(current.scopeKey, failure)
          : { ...current, isLoading: false, requiresChunkedPreview: false, resourceFailure: failure }
      ));
    } finally {
      if (isCurrentSeq(scopeRef, scope, loadSeqRef, requestId)) {
        commit(scope.key, (current) => (current.isLoading ? { ...current, isLoading: false } : current));
      }
    }
  }, [commit]);

  useEffect(() => {
    loadSeqRef.current += 1;
    reconcileSeqRef.current += 1;
    consumedLiveRef.current = { scopeKey, version: liveVersionRef.current };
    if (scopeKey) void loadContent();
    return () => {
      loadSeqRef.current += 1;
      reconcileSeqRef.current += 1;
    };
  }, [loadContent, scopeKey]);

  useEffect(() => {
    const cfg = adapterRef.current;
    if (state.requiresChunkedPreview || (state.resourceFailure?.access && !cfg.clearOnAccessError)) {
      if (state.resourceFailure?.access && !cfg.clearOnAccessError) {
        consumedLiveRef.current = { scopeKey, version: adapter.liveState?.version ?? liveVersionRef.current };
      }
      return;
    }
    const intent = resolveLiveFileUpdateIntent({
      agentId: adapter.liveFilter?.agentId,
      consumed: consumedLiveRef.current,
      hasLoadedContent: cfg.clearOnAccessError ? state.hasLoadedContent : true,
      isDirty: cfg.clearOnAccessError ? isDirty : false,
      isEditing: state.isEditing,
      isSaving: state.command !== null,
      liveState: adapter.liveState,
      path: adapter.liveFilter?.path,
      revision: state.revision,
      saveIssue: state.saveIssue,
      scopeKey,
    });
    if (intent.kind === "ignore") return;
    consumedLiveRef.current = { scopeKey, version: intent.version };
    if (intent.kind === "consume") return;
    if (intent.kind === "conflict") {
      commit(scopeKey, (current) => (
        current.saveIssue?.kind === "outcome_unknown"
          ? current
          : { ...current, resourceFailure: cfg.clearOnAccessError ? null : current.resourceFailure, saveIssue: { kind: "conflict", phase: "reload_required" } }
      ));
      return;
    }
    if (intent.kind === "apply") {
      loadSeqRef.current += 1;
      commit(scopeKey, (current) => (
        current.resourceFailure?.access
          ? current
          : {
              ...current,
              draftContent: intent.content,
              hasLoadedContent: true,
              isLoading: false,
              resourceFailure: null,
              revision: intent.revision,
              savedContent: intent.content,
              saveIssue: null,
            }
      ));
      return;
    }
    void loadContent();
  }, [
    adapter.liveFilter?.agentId,
    adapter.liveFilter?.path,
    adapter.liveState,
    commit,
    isDirty,
    loadContent,
    scopeKey,
    state.command,
    state.hasLoadedContent,
    state.isEditing,
    state.requiresChunkedPreview,
    state.resourceFailure?.access,
    state.revision,
    state.saveIssue,
  ]);

  const executeSave = useCallback(async (mode: SaveMode): Promise<boolean> => {
    const scope = scopeRef.current;
    const cfg = adapterRef.current;
    if (
      !scope.active
      || state.scopeKey !== scope.key
      || !state.hasLoadedContent
      || !state.revision
      || !isDirty
      || (cfg.clearOnAccessError && state.isLoading)
      || state.command !== null
      || (cfg.clearOnAccessError && Boolean(state.resourceFailure?.access))
      || cfg.isExternalWriting
      || saveTokenRef.current?.key === scope.key
      || reconcileTokenRef.current?.key === scope.key
      || (mode === "normal" && Boolean(state.saveIssue && state.saveIssue.kind !== "not_applied" && state.saveIssue.kind !== "retry_ready"))
      || (mode === "overwrite_conflict" && !(state.saveIssue?.kind === "conflict" && state.saveIssue.phase === "review"))
    ) {
      return false;
    }
    const token: ActiveToken = {
      ...scope,
      attemptedDraft: state.draftContent,
      expectedRevision: state.revision,
      id: saveSeqRef.current + 1,
    };
    saveSeqRef.current = token.id;
    saveTokenRef.current = token;
    commit(token.key, (current) => ({
      ...current,
      command: "save",
      resourceFailure: current.resourceFailure?.access ? current.resourceFailure : null,
      saveIssue: cfg.clearOnAccessError ? null : (current.saveIssue?.kind === "not_applied" ? null : current.saveIssue),
    }));
    try {
      const response = await cfg.write(token.attemptedDraft, token.expectedRevision);
      if (!isCurrentToken(scopeRef, token, saveTokenRef)) return false;
      if (cfg.validateResponse && !cfg.validateResponse(response)) {
        throw new Error(cfg.fallbackSaveError);
      }
      cfg.onSaved?.(response);
      commit(token.key, (current) => mergeSavedDocument(current, token.attemptedDraft, response, Boolean(cfg.exitEditingOnSave)));
      return true;
    } catch (error) {
      if (!isCurrentToken(scopeRef, token, saveTokenRef)) return false;
      if (cfg.clearOnAccessError) {
        const resourceFailure = getResourceFailure(error, cfg.fallbackSaveError);
        if (resourceFailure.access) {
          cfg.onAccessError?.();
          commit(token.key, (current) => clearStateForAccess(current.scopeKey, resourceFailure));
          return false;
        }
      }
      const saveIssue = projectRevisionSaveIssue(error, cfg.fallbackSaveError, token.attemptedDraft, token.expectedRevision);
      commit(token.key, (current) => ({ ...current, command: null, saveIssue }));
      return false;
    } finally {
      if (saveTokenRef.current?.id === token.id) {
        saveTokenRef.current = null;
        commit(token.key, (current) => (current.command === "save" ? { ...current, command: null } : current));
      }
    }
  }, [commit, isDirty, state]);

  const save = useCallback(() => executeSave("normal"), [executeSave]);
  const overwriteConflict = useCallback(() => executeSave("overwrite_conflict"), [executeSave]);

  const reconcileSave = useCallback(async (): Promise<void> => {
    const scope = scopeRef.current;
    const cfg = adapterRef.current;
    const issue = state.saveIssue;
    if (
      !scope.active
      || issue?.kind !== "outcome_unknown"
      || state.command !== null
      || saveTokenRef.current?.key === scope.key
      || reconcileTokenRef.current?.key === scope.key
    ) {
      return;
    }
    const token: ActiveToken = {
      ...scope,
      attemptedDraft: issue.attemptedDraft,
      expectedRevision: issue.expectedRevision,
      id: reconcileSeqRef.current + 1,
    };
    reconcileSeqRef.current = token.id;
    reconcileTokenRef.current = token;
    commit(token.key, (current) => ({ ...current, command: "reconcile" }));
    try {
      const response = await cfg.read();
      if (!isCurrentToken(scopeRef, token, reconcileTokenRef)) return;
      if (cfg.validateResponse && !cfg.validateResponse(response)) {
        throw new Error(cfg.fallbackLoadError);
      }
      const reconciliation = classifyRevisionSaveReconciliation(issue, response);
      commit(token.key, (current) => {
        if (!matchesUnknownIssue(current.saveIssue, token)) return current;
        if (reconciliation === "intent_present") {
          return mergeSavedDocument(current, token.attemptedDraft, response, Boolean(cfg.exitEditingOnSave));
        }
        return {
          ...current,
          command: null,
          hasLoadedContent: true,
          resourceFailure: null,
          revision: response.revision,
          savedContent: response.content,
          saveIssue: reconciliation === "retry_ready"
            ? cfg.reconcileRetryKind === "not_applied"
              ? { detail: cfg.fallbackSaveError, kind: "not_applied" }
              : { kind: "retry_ready" }
            : { kind: "conflict", phase: "review" },
        };
      });
      if (reconciliation === "intent_present") cfg.onSaved?.(response);
    } catch (error) {
      if (!isCurrentToken(scopeRef, token, reconcileTokenRef)) return;
      const resourceFailure = getResourceFailure(error, cfg.fallbackLoadError);
      commit(token.key, (current) => {
        if (resourceFailure.access && cfg.clearOnAccessError) {
          return clearStateForAccess(current.scopeKey, resourceFailure);
        }
        if (!matchesUnknownIssue(current.saveIssue, token)) return current;
        return { ...current, command: null, saveIssue: { ...current.saveIssue, reconciliationFailed: true } };
      });
    } finally {
      if (reconcileTokenRef.current?.id === token.id) {
        reconcileTokenRef.current = null;
        commit(token.key, (current) => (current.command === "reconcile" ? { ...current, command: null } : current));
      }
    }
  }, [commit, state.command, state.saveIssue]);

  const adoptLatest = useCallback((requireReviewPhase = false): void => {
    commit(scopeKey, (current) => (
      requireReviewPhase && !(current.saveIssue?.kind === "conflict" && current.saveIssue.phase === "review")
        ? current
        : { ...current, draftContent: current.savedContent, isEditing: false, resourceFailure: null, saveIssue: null }
    ));
  }, [commit, scopeKey]);

  const cancelEditing = useCallback((): void => {
    commit(scopeKey, (current) => ({ ...current, draftContent: current.savedContent, isEditing: false, saveIssue: null }));
    void loadContent();
  }, [commit, loadContent, scopeKey]);

  const setDraftContent: Dispatch<SetStateAction<string>> = useCallback((value) => {
    commit(scopeKey, (current) => ({
      ...current,
      draftContent: typeof value === "function" ? value(current.draftContent) : value,
    }));
  }, [commit, scopeKey]);

  const setIsEditing = useCallback((value: boolean): void => {
    const cfg = adapterRef.current;
    commit(scopeKey, (current) => {
      if (!value) return { ...current, isEditing: false };
      if (cfg.strictEditGate) {
        return current.hasLoadedContent && Boolean(current.revision) && !current.resourceFailure?.access && !cfg.isExternalWriting
          ? { ...current, isEditing: true }
          : current;
      }
      return {
        ...current,
        isEditing: true,
        saveIssue: current.saveIssue?.kind === "not_applied" ? null : current.saveIssue,
      };
    });
  }, [commit, scopeKey]);

  return {
    adoptLatest,
    cancelEditing,
    isDirty,
    isReconciling,
    isSaving,
    loadContent,
    overwriteConflict,
    reconcileSave,
    save,
    scopeKey,
    setDraftContent,
    setIsEditing,
    state,
  };
}

function createEditorState(
  scopeKey: string,
  active: boolean,
  cached: WorkspaceFileContent | null,
): RevisionDocumentEditorState {
  if (cached) {
    return {
      command: null,
      draftContent: cached.content,
      hasLoadedContent: true,
      isEditing: false,
      isLoading: false,
      requiresChunkedPreview: false,
      resourceFailure: null,
      revision: cached.revision,
      savedContent: cached.content,
      saveIssue: null,
      scopeKey,
    };
  }
  return {
    command: null,
    draftContent: "",
    hasLoadedContent: false,
    isEditing: false,
    isLoading: active,
    requiresChunkedPreview: false,
    resourceFailure: null,
    revision: null,
    savedContent: "",
    saveIssue: null,
    scopeKey,
  };
}

function mergeSavedDocument(
  current: RevisionDocumentEditorState,
  submittedDraft: string,
  response: WorkspaceFileContent,
  exitEditingWhenUnchanged: boolean,
): RevisionDocumentEditorState {
  const draftUnchanged = current.draftContent === submittedDraft;
  return {
    ...current,
    command: null,
    draftContent: draftUnchanged ? response.content : current.draftContent,
    hasLoadedContent: true,
    isEditing: exitEditingWhenUnchanged ? !draftUnchanged : current.isEditing,
    resourceFailure: null,
    revision: response.revision,
    savedContent: response.content,
    saveIssue: null,
  };
}

function mergeLoadedDocument(
  current: RevisionDocumentEditorState,
  response: WorkspaceFileContent,
  detectSilentRevisionDrift: boolean,
): RevisionDocumentEditorState {
  if (current.saveIssue?.kind === "outcome_unknown") {
    return { ...current, isLoading: false, resourceFailure: null };
  }
  const isDirty = current.draftContent !== current.savedContent;
  const revisionChanged = Boolean(current.revision && current.revision !== response.revision);
  const conflictWasWaiting = current.saveIssue?.kind === "conflict";
  const nextSaveIssue: RevisionDocumentSaveIssue | null = detectSilentRevisionDrift
    ? (current.hasLoadedContent && isDirty && revisionChanged)
      || ((current.saveIssue?.kind === "not_applied" || current.saveIssue?.kind === "retry_ready") && revisionChanged)
      || (conflictWasWaiting && revisionChanged)
      ? { kind: "conflict", phase: "review" }
      : conflictWasWaiting
        ? null
        : current.saveIssue
    : conflictWasWaiting
      ? { kind: "conflict", phase: "review" }
      : current.saveIssue;

  return {
    ...current,
    draftContent: (detectSilentRevisionDrift ? isDirty : current.isEditing) ? current.draftContent : response.content,
    hasLoadedContent: true,
    isLoading: false,
    requiresChunkedPreview: false,
    resourceFailure: null,
    revision: response.revision || null,
    savedContent: response.content,
    saveIssue: nextSaveIssue,
  };
}

function isWorkspaceWholeFileTooLarge(error: unknown): boolean {
  return error instanceof ApiRequestError
    && error.failure?.version === 1
    && error.failure.code === "workspace.file_too_large";
}

function clearStateForAccess(scopeKey: string, resourceFailure: ResourceFailure): RevisionDocumentEditorState {
  return { ...createEditorState(scopeKey, false, null), isLoading: false, resourceFailure };
}

function isCurrentSeq(
  scopeRef: { current: EditorScope },
  expectedScope: EditorScope,
  seqRef: { current: number },
  expectedSeq: number,
): boolean {
  return scopeRef.current.key === expectedScope.key
    && seqRef.current === expectedSeq
    && isAuthOwnerScopeGenerationCurrent(expectedScope.ownerGeneration);
}

function isCurrentToken(
  scopeRef: { current: EditorScope },
  token: ActiveToken,
  tokenRef: { current: ActiveToken | null },
): boolean {
  return scopeRef.current.key === token.key
    && tokenRef.current?.id === token.id
    && isAuthOwnerScopeGenerationCurrent(token.ownerGeneration);
}

function matchesUnknownIssue(
  issue: RevisionDocumentSaveIssue | null,
  token: ActiveToken,
): issue is Extract<RevisionDocumentSaveIssue, { kind: "outcome_unknown" }> {
  return issue?.kind === "outcome_unknown"
    && issue.attemptedDraft === token.attemptedDraft
    && issue.expectedRevision === token.expectedRevision;
}
