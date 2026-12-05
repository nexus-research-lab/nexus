/**
 * INPUT: 带 revision 的文档内容、并发保存意图与 workspace live 文件状态。
 * OUTPUT: 冲突/未知保存对账、保存失败投影、实时更新意图与版本提取的纯模型。
 * POS: 文本文件与 Memory 文档共用的 revision 可靠性纯逻辑；不发请求、不自动重放写入。
 */
import { projectMutationFailure } from "@/lib/error-message";
import type { WorkspaceFileContent } from "@/types/agent/agent";
import type { WorkspaceLiveFileState } from "@/types/app/workspace-live";

export type RevisionDocumentSaveIssue =
  | { kind: "conflict"; phase: "reload_required" | "review" }
  | {
      attemptedDraft: string;
      expectedRevision: string;
      kind: "outcome_unknown";
      reconciliationFailed: boolean;
    }
  | { detail: string; kind: "not_applied" }
  | { kind: "retry_ready" };

export type UnknownRevisionSaveIssue = Extract<
  RevisionDocumentSaveIssue,
  { kind: "outcome_unknown" }
>;

export type RevisionSaveReconciliation = "conflict" | "intent_present" | "retry_ready";

export interface ConsumedLiveFileVersion {
  scopeKey: string;
  version: number;
}

export type LiveFileUpdateIntent =
  | { kind: "ignore" }
  | { kind: "consume"; version: number }
  | { kind: "conflict"; version: number }
  | { content: string; kind: "apply"; revision: string; version: number }
  | { kind: "reload"; version: number };

const IGNORE_LIVE_UPDATE: LiveFileUpdateIntent = { kind: "ignore" };

export function classifyRevisionSaveReconciliation(
  issue: UnknownRevisionSaveIssue,
  response: WorkspaceFileContent,
): RevisionSaveReconciliation {
  if (response.content === issue.attemptedDraft) {
    return "intent_present";
  }
  if (response.revision === issue.expectedRevision) {
    return "retry_ready";
  }
  return "conflict";
}

export function projectRevisionSaveIssue(
  error: unknown,
  fallback: string,
  attemptedDraft: string,
  expectedRevision: string,
): RevisionDocumentSaveIssue {
  const failure = projectMutationFailure(error, fallback);
  if (failure.code === "workspace.file_revision_conflict" && failure.effect === "not_applied") {
    return { kind: "conflict", phase: "reload_required" };
  }
  if (failure.effect === "not_applied") {
    return { detail: failure.message, kind: "not_applied" };
  }
  return {
    attemptedDraft,
    expectedRevision,
    kind: "outcome_unknown",
    reconciliationFailed: false,
  };
}

export function completedLiveFileVersion(liveState?: WorkspaceLiveFileState): number {
  if (!liveState) {
    return 0;
  }
  return liveState.status === "updated"
    ? liveState.version
    : Math.max(0, liveState.version - 1);
}

export function resolveLiveFileUpdateIntent({
  agentId,
  consumed,
  hasLoadedContent = true,
  isDirty = false,
  isEditing,
  isSaving,
  liveState,
  path,
  revision,
  saveIssue = null,
  scopeKey,
}: {
  agentId?: string;
  consumed: ConsumedLiveFileVersion;
  hasLoadedContent?: boolean;
  isDirty?: boolean;
  isEditing: boolean;
  isSaving: boolean;
  liveState?: WorkspaceLiveFileState;
  path?: string;
  revision: string | null;
  saveIssue?: RevisionDocumentSaveIssue | null;
  scopeKey: string;
}): LiveFileUpdateIntent {
  if (
    !liveState
    || !scopeKey
    || (agentId !== undefined && liveState.agent_id !== agentId)
    || (path !== undefined && liveState.path !== path)
    || liveState.status !== "updated"
    || (consumed.scopeKey === scopeKey && liveState.version <= consumed.version)
    || isSaving
    || saveIssue?.kind === "outcome_unknown"
  ) {
    return IGNORE_LIVE_UPDATE;
  }
  if (!hasLoadedContent) {
    return { kind: "reload", version: liveState.version };
  }
  if (revision && liveState.content_revision === revision) {
    return { kind: "consume", version: liveState.version };
  }
  if (isDirty || isEditing || saveIssue?.kind === "conflict") {
    return { kind: "conflict", version: liveState.version };
  }
  if (typeof liveState.live_content === "string" && typeof liveState.content_revision === "string" && liveState.content_revision) {
    return {
      content: liveState.live_content,
      kind: "apply",
      revision: liveState.content_revision,
      version: liveState.version,
    };
  }
  return { kind: "reload", version: liveState.version };
}
