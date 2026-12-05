"use client";

import { useCallback, useRef, useState } from "react";

import { projectMutationFailure, type MutationFailureEffect } from "@/lib/error-message";
import { useResettableState } from "@/shared/lib/react/state-hooks";
import type { AgentNameValidationResult } from "@/types/agent/agent";

import type {
  AgentEditorInitialOptions,
  AgentOptionsFormProps,
  AgentOptionsMode,
} from "../agent-options-editor-model";
import { buildAgentOptionsSubmission, type AgentOptionsDraft } from "./agent-options-draft";
import {
  isAgentOptionsSaveCurrent,
  type AgentOptionsSaveToken,
} from "./agent-options-save-transaction";
import type { useAgentNameValidation } from "./use-agent-name-validation";
import type { useAgentSaveFeedback } from "./use-agent-save-feedback";

interface SaveFailureCopy {
  impact: string;
  title: string;
}

interface UseAgentOptionsSaveCommandOptions {
  commandScopeKey: string;
  draft: AgentOptionsDraft;
  draftRevisionRef: { current: number };
  feedback: ReturnType<typeof useAgentSaveFeedback>;
  hasTitleChanged: boolean;
  labels: {
    failed: string;
    failures: Record<MutationFailureEffect, SaveFailureCopy>;
    success: string;
  };
  mode: AgentOptionsMode;
  onSave: AgentOptionsFormProps["onSave"];
  onSaveSuccess?: () => void;
  onValidateName?: AgentOptionsFormProps["onValidateName"];
  sourceScopeKey: string;
  sourceOptions: AgentEditorInitialOptions;
  validation: ReturnType<typeof useAgentNameValidation>;
}

// 作用域切换和名称拒绝会终止当前事务，但不应伪装成保存失败。
const SAVE_ABORT = {
  invalidName: Symbol("invalid-agent-name"),
  stale: Symbol("stale-agent-options-save"),
} as const;

function isInvalidNameValidation(result: AgentNameValidationResult | null): boolean {
  return Boolean(result && (!result.is_valid || !result.is_available));
}

export function useAgentOptionsSaveCommand({
  commandScopeKey,
  draft,
  draftRevisionRef,
  feedback,
  hasTitleChanged,
  labels,
  mode,
  onSave,
  onSaveSuccess,
  onValidateName,
  sourceScopeKey,
  sourceOptions,
  validation,
}: UseAgentOptionsSaveCommandOptions) {
  const title = draft.title.trim();
  const commandScopeKeyRef = useRef(commandScopeKey);
  commandScopeKeyRef.current = commandScopeKey;
  const sourceScopeKeyRef = useRef(sourceScopeKey);
  sourceScopeKeyRef.current = sourceScopeKey;
  const saveSequenceRef = useRef(0);
  const saveTokenRef = useRef<AgentOptionsSaveToken | null>(null);
  const [savingScopeKey, setSavingScopeKey] = useState<string | null>(null);
  const [repeatBlocked, setRepeatBlocked] = useResettableState(false, sourceScopeKey);
  const isSaving = savingScopeKey === commandScopeKey;
  const canSave = Boolean(title)
    && !validation.isValidating
    && !isInvalidNameValidation(validation.result)
    && !isSaving
    && !repeatBlocked;

  const isCurrentToken = useCallback((expected: AgentOptionsSaveToken, requireSourceScope: boolean) => (
    isAgentOptionsSaveCurrent(expected, {
      commandScopeKey: commandScopeKeyRef.current,
      draftRevision: draftRevisionRef.current,
      sourceScopeKey: sourceScopeKeyRef.current,
      token: saveTokenRef.current,
    }, requireSourceScope)
  ), [draftRevisionRef]);

  const save = useCallback(async () => {
    if (!canSave || saveTokenRef.current?.commandScopeKey === commandScopeKey) return;
    const token: AgentOptionsSaveToken = {
      commandScopeKey,
      draftRevision: draftRevisionRef.current,
      id: ++saveSequenceRef.current,
      sourceScopeKey,
    };
    saveTokenRef.current = token;
    setSavingScopeKey(commandScopeKey);
    feedback.clear();

    try {
      const requiresValidation = Boolean(onValidateName) && (mode === "create" || hasTitleChanged);
      const validationResult = requiresValidation
        ? validation.result?.name === title
          ? validation.result
          : await validation.validateNow(title)
        : validation.result;
      if (!isCurrentToken(token, true)) throw SAVE_ABORT.stale;
      if (requiresValidation && isInvalidNameValidation(validationResult)) throw SAVE_ABORT.invalidName;

      const submission = buildAgentOptionsSubmission(draft, sourceOptions);
      await onSave(submission.title, submission.options, submission.identity);
      if (!isCurrentToken(token, false)) throw SAVE_ABORT.stale;

      if (onSaveSuccess) onSaveSuccess();
      else feedback.showSuccess(labels.success);
    } catch (error) {
      if (error !== SAVE_ABORT.stale && error !== SAVE_ABORT.invalidName && isCurrentToken(token, false)) {
        const failure = projectMutationFailure(error, labels.failed);
        const blocksRepeat = failure.effect !== "not_applied" && sourceScopeKeyRef.current === token.sourceScopeKey;
        feedback.showFailure({
          ...labels.failures[failure.effect],
          blocksRepeat,
          tone: failure.effect === "accepted" || failure.effect === "committed" ? "warning" : "error",
        });
        if (blocksRepeat) setRepeatBlocked(true);
      }
    } finally {
      if (saveTokenRef.current?.id === token.id) {
        saveTokenRef.current = null;
        setSavingScopeKey(null);
      }
    }
  }, [
    canSave, commandScopeKey, draft, draftRevisionRef, feedback, hasTitleChanged,
    isCurrentToken, labels.failed, labels.failures, labels.success, mode, onSave,
    onSaveSuccess, onValidateName, setRepeatBlocked, sourceOptions, sourceScopeKey, title, validation,
  ]);

  return { canSave, isSaving, save };
}
