// INPUT: exact owner generation + Agent + path、文件 revision API 与同 scope 实时状态。
// OUTPUT: 不丢草稿的加载、超限分段信号、条件保存、冲突选择和迟到响应栅栏。
// POS: 通用文本编辑可靠性边界；底层状态机委托 entities/document/use-revision-document-editor。
import { useCallback } from "react";

import { useRevisionDocumentEditor } from "@/entities/document/use-revision-document-editor";
import {
  getWorkspaceFileContentApi,
  updateWorkspaceFileContentApi,
} from "@/lib/api/agent/agent-api";
import {
  getCachedWorkspaceFileContent,
  invalidateCachedWorkspaceFileContent,
  setCachedWorkspaceFileContent,
} from "@/store/workspace-file-content-cache";
import { useWorkspaceLiveStore } from "@/store/workspace-live";

interface UseTextFileEditorParams {
  agentId: string;
  fallbackLoadError: string;
  fallbackSaveError: string;
  path: string;
}

export function useTextFileEditor({
  agentId,
  fallbackLoadError,
  fallbackSaveError,
  path,
}: UseTextFileEditorParams) {
  const liveState = useWorkspaceLiveStore((store) => {
    const candidate = store.file_states[`${agentId}:${path}`];
    return candidate?.agent_id === agentId && candidate.path === path ? candidate : undefined;
  });
  const isExternalWriting = Boolean(
    liveState && liveState.source !== "api" && liveState.status === "writing",
  );
  const invalidateCache = () => invalidateCachedWorkspaceFileContent(agentId, path);

  const editor = useRevisionDocumentEditor({
    clearOnAccessError: true,
    exitEditingOnSave: false,
    fallbackLoadError,
    fallbackSaveError,
    initialCached: getCachedWorkspaceFileContent(agentId, path),
    isExternalWriting,
    liveFilter: { agentId, path },
    liveState,
    onAccessError: invalidateCache,
    onLoaded: (response) => setCachedWorkspaceFileContent(agentId, response),
    onSaved: (response) => setCachedWorkspaceFileContent(agentId, response),
    onTooLargeError: invalidateCache,
    read: () => getWorkspaceFileContentApi(agentId, path),
    reconcileRetryKind: "retry_ready",
    scopeId: `${agentId}\u0000${path}`,
    strictEditGate: true,
    validateResponse: (response) => response.path === path && Boolean(response.revision.trim()),
    write: (content, expectedRevision) => updateWorkspaceFileContentApi(agentId, path, content, expectedRevision),
  });

  const adoptLatest = useCallback(() => editor.adoptLatest(true), [editor]);
  const toggleEditing = useCallback(
    () => editor.setIsEditing(!editor.state.isEditing),
    [editor],
  );

  const { state } = editor;
  const displayContent = isExternalWriting
    && state.hasLoadedContent
    && !editor.isDirty
    && !state.isEditing
    && !state.saveIssue
    && typeof liveState?.live_content === "string"
    ? liveState.live_content
    : state.draftContent;

  return {
    adoptLatest,
    displayContent,
    draftContent: state.draftContent,
    hasLoadedContent: state.hasLoadedContent,
    isDirty: editor.isDirty,
    isEditing: state.isEditing,
    isExternalWriting,
    isLoading: state.isLoading,
    isReconciling: editor.isReconciling,
    isSaving: editor.isSaving,
    liveState,
    loadContent: editor.loadContent,
    overwriteConflict: editor.overwriteConflict,
    reconcileSave: editor.reconcileSave,
    requiresChunkedPreview: state.requiresChunkedPreview,
    resourceFailure: state.resourceFailure,
    revision: state.revision,
    save: editor.save,
    saveIssue: state.saveIssue,
    setDraftContent: editor.setDraftContent,
    setIsEditing: editor.setIsEditing,
    toggleEditing,
  };
}
