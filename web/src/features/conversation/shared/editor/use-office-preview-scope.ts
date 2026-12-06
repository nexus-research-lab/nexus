// INPUT: Exact owner generation/Agent/Project/path and explicit retry intent.
// OUTPUT: Stable file/request reset keys and a fence rejecting superseded Office work.
// POS: Shared Office scope lifecycle; consumers own cancellation, parsing, DOM and resource disposal.
import { useCallback, useRef } from "react";
import { useWorkspaceFileScope } from "@/hooks/agent/workspace-file-scope";
import { isAuthOwnerScopeGenerationCurrent } from "@/shared/auth/auth-owner-generation";
import { useAuthOwnerScopeGeneration } from "@/shared/lib/react/use-owner-fenced-request";
import { useResettableState } from "@/shared/lib/react/state-hooks";

export function useOfficePreviewScope(agentId: string, path: string) {
  const ownerGeneration = useAuthOwnerScopeGeneration();
  const fileScope = useWorkspaceFileScope();
  const projectId = fileScope?.kind === "project" ? fileScope.projectId.trim() : "";
  const identity = JSON.stringify([ownerGeneration, projectId, agentId, path]);
  const scopeRef = useRef({ identity, epoch: 0 });
  if (scopeRef.current.identity !== identity) {
    scopeRef.current = { identity, epoch: scopeRef.current.epoch + 1 };
  }
  const scopeKey = scopeRef.current.epoch;
  const [retryRevision, setRetryRevision] = useResettableState(0, scopeKey);
  const requestKey = `${scopeKey}:${retryRevision}`;
  const requestRef = useRef(requestKey);
  requestRef.current = requestKey;
  const isCurrent = useCallback(() => requestRef.current === requestKey
    && isAuthOwnerScopeGenerationCurrent(ownerGeneration), [ownerGeneration, requestKey]);
  const retryPreview = useCallback(() => {
    if (isCurrent()) setRetryRevision((current) => current + 1);
  }, [isCurrent, setRetryRevision]);

  return { scopeKey, requestKey, isCurrent, retryPreview, projectId: projectId || undefined };
}
