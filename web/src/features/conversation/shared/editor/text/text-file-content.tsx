// INPUT: exact Agent、文件类型及已加载正文。
// OUTPUT: 共享加载、绑定文件归属的 Markdown/专用渲染器与共享源码度量的纯文本。
// POS: Workspace 文本预览消费侧；文件资源经窄能力注入共享 Markdown。
import {
  lazy,
  Suspense,
  type ComponentType,
} from "react";

import { useWorkspaceMarkdown } from "@/hooks/agent/use-workspace-markdown";
import { cn } from "@/shared/ui/class-name";
import { UI_SOURCE_TEXT_CLASS_NAME } from "@/shared/ui/form/source-text-styles";
import { UiMarkdownContent } from "@/shared/ui/markdown/markdown-content";
import { LazyMermaidView } from "@/shared/ui/markdown/mermaid/lazy-mermaid-view";

import { HtmlFilePreview } from "../media/html-file-preview";
import { WorkspaceFilePreviewLoading } from "../workspace-file-preview-loading";
import {
  getWorkspaceFileCodeLanguage,
  LARGE_PLAIN_TEXT_VIRTUALIZE_CHARS,
  type WorkspaceFilePreviewKind,
} from "../workspace-file-preview-kind";

interface TextRendererProps {
  agentId: string;
  content: string;
  fileName: string;
  isStreaming: boolean;
}

interface TextFileContentProps extends TextRendererProps {
  fileType: WorkspaceFilePreviewKind;
  isLoading: boolean;
}

function MarkdownContent({ agentId, content }: TextRendererProps) {
  const { resolveFilePath, getFilePreviewUrl } = useWorkspaceMarkdown(agentId);
  return (
    <UiMarkdownContent
      className="nexus-workspace-file-markdown min-h-full"
      content={content}
      getFilePreviewUrl={getFilePreviewUrl}
      resolveFilePath={resolveFilePath}
      mermaidShowHeader={false}
    />
  );
}

function MermaidContent({ content }: TextRendererProps) {
  return (
    <LazyMermaidView
      chart={content}
      className="min-h-full"
      constrainHeight={false}
      showHeader={false}
    />
  );
}

function HtmlContent({ content, fileName, isStreaming }: TextRendererProps) {
  return (
    <HtmlFilePreview
      content={content}
      isStreaming={isStreaming}
      title={fileName}
    />
  );
}

function PlainTextContent({ content }: TextRendererProps) {
  return (
    <pre className={cn("min-h-full whitespace-pre-wrap break-words text-(--text-strong)", UI_SOURCE_TEXT_CLASS_NAME)}>
      {content}
    </pre>
  );
}

const LazyCodeMirrorSourceEditor = lazy(async () => {
  const module = await import("./codemirror-source-editor");
  return { default: module.CodeMirrorSourceEditor };
});

function SourceCodeContent(props: TextRendererProps) {
  const { content, fileName } = props;
  const language = getWorkspaceFileCodeLanguage(fileName);
  const shouldVirtualize = Boolean(language) || content.length >= LARGE_PLAIN_TEXT_VIRTUALIZE_CHARS;
  if (!shouldVirtualize) {
    return <PlainTextContent {...props} />;
  }
  return (
    <Suspense
      fallback={(
        <WorkspaceFilePreviewLoading className="h-full" />
      )}
    >
      <LazyCodeMirrorSourceEditor
        ariaLabel={fileName}
        language={language}
        readOnly
        value={content}
      />
    </Suspense>
  );
}

const TEXT_RENDERERS: Partial<
  Record<WorkspaceFilePreviewKind, ComponentType<TextRendererProps>>
> = {
  html: HtmlContent,
  markdown: MarkdownContent,
  mermaid: MermaidContent,
};

export function TextFileContent({
  agentId,
  content,
  fileName,
  fileType,
  isLoading,
  isStreaming,
}: TextFileContentProps) {
  if (isLoading) {
    return <WorkspaceFilePreviewLoading className="h-full" />;
  }
  const Renderer = fileType === "text"
    ? SourceCodeContent
    : (TEXT_RENDERERS[fileType] ?? PlainTextContent);
  return (
    <Renderer
      agentId={agentId}
      content={content}
      fileName={fileName}
      isStreaming={isStreaming}
    />
  );
}
