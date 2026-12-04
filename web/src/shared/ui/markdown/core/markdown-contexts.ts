/**
 * INPUT: 流式 Markdown 区块状态，以及消费侧已绑定资源作用域的文件解析、预览 URL、打开命令与领域链接渲染槽。
 * OUTPUT: 代码块/Mermaid 读取的区块级流式态 Context，以及链接/图片/行内代码读取的能力 Context。
 * POS: 让 Markdown 组件表与流式态及能力身份解耦；状态或能力变化只重渲染读取它的元素，不替换元素类型、不重挂载正文。
 */
import { createContext, useContext, type ReactNode } from "react";

import type { ResolveWorkspaceFilePath } from "../workspace/markdown-workspace-artifact-model";

const MarkdownBlockStreamingContext = createContext(false);

export const MarkdownBlockStreamingProvider = MarkdownBlockStreamingContext.Provider;

export function useMarkdownBlockStreaming(): boolean {
  return useContext(MarkdownBlockStreamingContext);
}

export interface MarkdownCapabilities {
  getFilePreviewUrl?: (path: string) => string;
  onOpenWorkspaceFile?: (path: string) => void;
  // 返回 null/undefined 时继续通用安全链接渲染；领域协议放行由消费侧 URL transform 决定。
  renderLink?: (href: string, children: ReactNode) => ReactNode | null;
  resolveFilePath: ResolveWorkspaceFilePath;
}

const NO_MARKDOWN_CAPABILITIES: MarkdownCapabilities = {
  resolveFilePath: () => null,
};

const MarkdownCapabilitiesContext = createContext(NO_MARKDOWN_CAPABILITIES);

export const MarkdownCapabilitiesProvider = MarkdownCapabilitiesContext.Provider;

export function useMarkdownCapabilities(): MarkdownCapabilities {
  return useContext(MarkdownCapabilitiesContext);
}
