// INPUT: Memory 文档 scope、live 状态与读写回调。
// OUTPUT: 读取、编辑、条件保存、对账和冲突决策控制面。
// POS: Memory Document 适配层；底层 revision 编辑器委托 entities/document/use-revision-document-editor。
import { useCallback } from "react";

import { useRevisionDocumentEditor } from "@/entities/document/use-revision-document-editor";
import type { WorkspaceLiveFileState } from "@/types/app/workspace-live";
import type { MemoryDocument } from "@/types/memory/memory";

import type { MemorySource } from "../memory-source";
import type { MemoryDocumentSaveIssue } from "./use-memory-document-state";

interface UseMemoryDocumentOptions {
  source: MemorySource;
  document: MemoryDocument | null;
  fallbackLoadError: string;
  fallbackSaveError: string;
  liveState?: WorkspaceLiveFileState;
  onSaved: () => void;
  runtimeWriting: boolean;
}

export function useMemoryDocument({
  source,
  document,
  fallbackLoadError,
  fallbackSaveError,
  liveState,
  onSaved,
  runtimeWriting,
}: UseMemoryDocumentOptions) {
  const scopeId = document ? `${source.key}:${document.path}` : "";
  const editor = useRevisionDocumentEditor({
    clearOnAccessError: false,
    exitEditingOnSave: true,
    fallbackLoadError,
    fallbackSaveError,
    isExternalWriting: runtimeWriting,
    liveState,
    onSaved: () => onSaved(),
    read: () => source.readDocument(document!.path),
    reconcileRetryKind: "not_applied",
    scopeId,
    strictEditGate: false,
    write: (content, expectedRevision) => source.writeDocument(document!.path, content, expectedRevision),
  });

  const adoptLatest = useCallback(() => editor.adoptLatest(false), [editor]);
  const startEditing = useCallback(() => editor.setIsEditing(true), [editor]);
  const save = useCallback(async () => { await editor.save(); }, [editor]);
  const overwriteConflict = useCallback(async () => { await editor.overwriteConflict(); }, [editor]);
  const { state } = editor;
  const saveIssue = state.saveIssue?.kind === "retry_ready"
    ? null
    : (state.saveIssue as MemoryDocumentSaveIssue | null);

  return {
    adoptLatest,
    cancelEditing: editor.cancelEditing,
    command: state.command,
    commandError: null as string | null,
    content: state.savedContent,
    dirty: editor.isDirty,
    draft: state.draftContent,
    editing: state.isEditing,
    isLoading: state.isLoading,
    isReconciling: editor.isReconciling,
    isSaving: editor.isSaving,
    overwriteConflict,
    reconcileSave: editor.reconcileSave,
    reload: editor.loadContent,
    resourceError: state.resourceFailure,
    revision: state.revision,
    save,
    saveBlocked: Boolean(saveIssue && saveIssue.kind !== "not_applied"),
    saveIssue,
    scopeKey: scopeId,
    setDraft: editor.setDraftContent,
    startEditing,
  };
}
