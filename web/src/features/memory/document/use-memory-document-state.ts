// INPUT: Memory 文档保存基线与未知结果对账响应。
// OUTPUT: Memory 文档状态类型与纯合并/对账辅助函数（委托 entities/document）。
// POS: Memory 文档状态模型与单测边界；底层状态机已统一到 use-revision-document-editor。
import {
  classifyRevisionSaveReconciliation,
  type RevisionDocumentSaveIssue,
  type UnknownRevisionSaveIssue,
} from "@/entities/document/revision-document-model";
import type { ResourceFailure } from "@/lib/error-message";
import type { WorkspaceFileContent } from "@/types/agent/agent";

export type MemoryDocumentSaveIssue = Exclude<RevisionDocumentSaveIssue, { kind: "retry_ready" }>;
export type UnknownMemorySaveIssue = UnknownRevisionSaveIssue;
export type MemorySaveReconciliation = "conflict" | "not_applied" | "saved";

export interface MemoryDocumentState {
  command: "reconcile" | "save" | null;
  commandError: string | null;
  content: string;
  draft: string;
  editing: boolean;
  isLoading: boolean;
  resourceError: ResourceFailure | null;
  revision: string | null;
  saveIssue: MemoryDocumentSaveIssue | null;
  scopeKey: string;
}

export function mergeSavedMemoryDocument(
  current: MemoryDocumentState,
  savedDraft: string,
  savedContent: string,
  savedRevision: string,
): MemoryDocumentState {
  const draftWasUnchanged = current.draft === savedDraft;
  return {
    ...current,
    commandError: null,
    content: savedContent,
    draft: draftWasUnchanged ? savedContent : current.draft,
    editing: !draftWasUnchanged,
    revision: savedRevision,
    saveIssue: null,
  };
}

export function classifyMemorySaveReconciliation(
  issue: UnknownMemorySaveIssue,
  response: WorkspaceFileContent,
): MemorySaveReconciliation {
  const result = classifyRevisionSaveReconciliation(issue, response);
  return result === "intent_present" ? "saved" : result === "retry_ready" ? "not_applied" : "conflict";
}
