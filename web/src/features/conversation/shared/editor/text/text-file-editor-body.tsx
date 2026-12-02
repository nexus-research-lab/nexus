// INPUT: exact Agent 与文件正文、模式和编辑命令。
// OUTPUT: 保留文件归属的具名可键盘滚动预览或公共源码编辑，透传可选字段身份。
// POS: 文本编辑器正文装配；所有渲染模式透传同一 Agent scope。
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  type ComponentType,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

import { useI18n } from "@/shared/i18n/i18n-context";
import { cn } from "@/shared/ui/class-name";
import { TypewriterFileView } from "@/shared/ui/feedback/typewriter-file-view";
import { UiSourceEditor } from "@/shared/ui/form/source-editor";
import { UI_PREVIEW_VIEWPORT_CLASS_NAME } from "@/shared/ui/layout/preview-viewport-styles";

import {
  getWorkspaceFileCodeLanguage,
  LARGE_PLAIN_TEXT_VIRTUALIZE_CHARS,
  type WorkspaceFilePreviewKind,
} from "../workspace-file-preview-kind";
import { TextFileContent } from "./text-file-content";
import type { TextEditorBodyMode } from "./text-file-editor-model";

const LazyCodeMirrorSourceEditor = lazy(async () => {
  const module = await import("./codemirror-source-editor");
  return { default: module.CodeMirrorSourceEditor };
});

interface TextEditorBodyViewProps {
  agentId: string;
  content: string;
  exitEditingOnBlur: boolean;
  editorId?: string;
  editorLabel?: string;
  fileName: string;
  fileType: WorkspaceFilePreviewKind;
  isLoading: boolean;
  isStreaming: boolean;
  setContent: Dispatch<SetStateAction<string>>;
  setIsEditing: (value: boolean) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

interface TextFileEditorBodyProps extends Omit<
  TextEditorBodyViewProps,
  "exitEditingOnBlur" | "textareaRef"
> {
  exitEditingOnBlur?: boolean;
  mode: TextEditorBodyMode;
}

function StreamingBody({
  content,
}: TextEditorBodyViewProps) {
  return (
    <TypewriterFileView
      className="h-full min-h-0"
      content={content}
    />
  );
}

function HtmlPreviewBody(props: TextEditorBodyViewProps) {
  return (
    <TextFileContent
      agentId={props.agentId}
      content={props.content}
      fileName={props.fileName}
      fileType={props.fileType}
      isLoading={props.isLoading}
      isStreaming={props.isStreaming}
    />
  );
}

function PreviewBody(props: TextEditorBodyViewProps) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- This named read-only scroll region needs a Tab stop for native keyboard scrolling.
    <div aria-label={props.fileName} className={cn("h-full", UI_PREVIEW_VIEWPORT_CLASS_NAME)} role="region" tabIndex={0}>
      <TextFileContent
        agentId={props.agentId}
        content={props.content}
        fileName={props.fileName}
        fileType={props.fileType}
        isLoading={props.isLoading}
        isStreaming={false}
      />
    </div>
  );
}

function EditingBody({
  content,
  editorId,
  editorLabel,
  exitEditingOnBlur,
  fileName,
  fileType,
  isLoading,
  setContent,
  setIsEditing,
  textareaRef,
}: TextEditorBodyViewProps) {
  const { t } = useI18n();
  const codeLanguage = fileType === "text" ? getWorkspaceFileCodeLanguage(fileName) : null;
  const shouldUseCodeMirror = Boolean(codeLanguage)
    || (fileType === "text" && content.length >= LARGE_PLAIN_TEXT_VIRTUALIZE_CHARS);
  const fallbackTextarea = (
    <UiSourceEditor
      aria-label={editorLabel ?? t("workspace_file.edit_content")}
      className="h-full"
      disabled={isLoading}
      id={editorId}
      onBlur={exitEditingOnBlur ? () => setIsEditing(false) : undefined}
      onChange={(event) => setContent(event.target.value)}
      ref={textareaRef}
      value={isLoading ? t("workspace_file.loading") : content}
    />
  );

  // 已识别的源码文件及大体积纯文本（>= 64 KiB）使用 CodeMirror 6（支持行号、虚拟化、撤销与 Cmd+F 搜索）；
  // 小型 Markdown/纯文本及 AGENTS.md/记忆文件继续共用无边框 UiSourceEditor。
  if (shouldUseCodeMirror && !isLoading) {
    return (
      <Suspense fallback={fallbackTextarea}>
        <LazyCodeMirrorSourceEditor
          ariaLabel={editorLabel ?? t("workspace_file.edit_content")}
          className="h-full"
          disabled={isLoading}
          focusOnMount
          id={editorId}
          language={codeLanguage}
          onBlur={exitEditingOnBlur ? () => setIsEditing(false) : undefined}
          onChange={(nextValue) => setContent(nextValue)}
          value={content}
        />
      </Suspense>
    );
  }

  return fallbackTextarea;
}

const TEXT_EDITOR_BODIES: Record<
  TextEditorBodyMode,
  ComponentType<TextEditorBodyViewProps>
> = {
  editing: EditingBody,
  html: HtmlPreviewBody,
  preview: PreviewBody,
  streaming: StreamingBody,
};

export function TextFileEditorBody({
  exitEditingOnBlur = true,
  mode,
  ...props
}: TextFileEditorBodyProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const Body = TEXT_EDITOR_BODIES[mode];

  useEffect(() => {
    if (mode === "editing") {
      textareaRef.current?.focus();
    }
  }, [mode]);

  return (
    <div
      className={cn(
        "h-full min-h-0 min-w-0 flex-1 overflow-hidden",
        mode === "html" ? "p-0" : "px-4 py-4",
      )}
    >
      <Body
        {...props}
        exitEditingOnBlur={exitEditingOnBlur}
        textareaRef={textareaRef}
      />
    </div>
  );
}
