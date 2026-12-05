// INPUT: exact Agent 的 AGENTS.md 文件 scope 与资料页编辑/保存动作。
// OUTPUT: 具名公共源码编辑器与 Agent 隔离的直接保存，保存期间继续编辑时保留较新的草稿。
// POS: Agent 身份页适配层；不绕过 workspace 文本编辑器的可靠性边界。
"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { TextFileEditorBody } from "@/features/conversation/shared/editor/text/text-file-editor-body";
import { projectTextFileEditorSurface } from "@/features/conversation/shared/editor/text/text-file-editor-model";
import { TextFileEditorReliability } from "@/features/conversation/shared/editor/text/text-file-editor-reliability";
import { useTextFileEditor } from "@/features/conversation/shared/editor/text/use-text-file-editor";
import { useI18n } from "@/shared/i18n/i18n-context";
import { UiButton } from "@/shared/ui/button/button";
import { cn } from "@/shared/ui/class-name";
import { UiField } from "@/shared/ui/form/form-control";

const AGENT_PROFILE_FILE_PATH = "AGENTS.md";

interface AgentProfileFileEditorProps {
  agentId: string;
  label: string;
}

export function AgentProfileFileEditor(props: AgentProfileFileEditorProps) {
  return <AgentProfileFileEditorScope key={props.agentId} {...props} />;
}

function AgentProfileFileEditorScope({ agentId, label }: AgentProfileFileEditorProps) {
  const { t } = useI18n();
  const editor = useTextFileEditor({
    agentId,
    fallbackLoadError: t("workspace_file.load_failed_fallback"),
    fallbackSaveError: t("workspace_file.save_failed_fallback"),
    path: AGENT_PROFILE_FILE_PATH,
  });
  const { presentation, reliabilityProps, revisionReady, saveBlocked } = projectTextFileEditorSurface(
    editor,
    "markdown",
    t,
  );
  const [submitBusy, setSubmitBusy] = useState(false);
  const editorId = useId();
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const currentEditorRef = useRef(editor);
  useLayoutEffect(() => { currentEditorRef.current = editor; }, [editor]);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const isBusy = submitBusy || !editor.hasLoadedContent || !revisionReady || editor.isLoading
    || editor.isExternalWriting || editor.isSaving || editor.isReconciling || saveBlocked;

  // 点「保存」即提交：版本冲突与结果未知仍由文本编辑器的 revision 与对账处理，不再二次确认。
  const handleSave = useCallback(async () => {
    if (isBusy || submittingRef.current) return;
    const submittedDraft = editor.draftContent;
    submittingRef.current = true;
    setSubmitBusy(true);
    try {
      const didSave = await editor.save();
      if (!mountedRef.current) return;
      const current = currentEditorRef.current;
      if (didSave && (current.draftContent === submittedDraft || !current.isDirty)) {
        current.setIsEditing(false);
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitBusy(false);
    }
  }, [editor, isBusy]);

  const handleEditAction = useCallback(() => {
    if (isBusy) return;
    if (!editor.isEditing) {
      editor.setIsEditing(true);
    } else if (!editor.isDirty) {
      editor.setIsEditing(false);
    } else {
      void handleSave();
    }
  }, [editor, handleSave, isBusy]);

  return (
    <UiField
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2"
      htmlFor={presentation.bodyMode === "editing" ? editorId : undefined}
      label={label}
      labelAction={(
        <UiButton
          disabled={isBusy}
          onClick={handleEditAction}
          size="sm"
          tone={editor.isEditing ? "primary" : "default"}
          variant="surface"
        >
          {editor.isEditing ? t("common.save") : t("common.edit")}
        </UiButton>
      )}
    >
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 overflow-hidden surface-radius-lg",
          editor.isEditing
            ? "border border-(--modal-input-border) bg-(--modal-input-background)"
            : "dialog-input",
        )}
      >
        <TextFileEditorBody
          agentId={agentId}
          content={editor.displayContent}
          editorId={editorId}
          editorLabel={label}
          exitEditingOnBlur={false}
          fileName={AGENT_PROFILE_FILE_PATH}
          fileType="markdown"
          isLoading={editor.isLoading && !editor.hasLoadedContent}
          isStreaming={editor.isExternalWriting}
          mode={presentation.bodyMode}
          setContent={editor.setDraftContent}
          setIsEditing={editor.setIsEditing}
        />
      </div>
      <TextFileEditorReliability {...reliabilityProps} />
    </UiField>
  );
}
