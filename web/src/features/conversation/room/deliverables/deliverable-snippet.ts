/**
 * INPUT: 交付文件（agent、路径、交付时间）与 workspace 文件开头读取。
 * OUTPUT: useDeliverableSnippet：文档与文本开头的摘要（标题与开头几行）、网页的 `<title>`，其他类型为 null。
 * POS: 「产出」缩略图与行标题共用的摘要源；只读文件开头 2 KiB，按交付版本缓存 64 份，owner 切换时清空。
 */
import { useEffect, useState } from "react";

import { useWorkspaceFileScope } from "@/hooks/agent/workspace-file-scope";
import { getWorkspaceFileHeadTextApi } from "@/lib/api/agent/agent-api";
import { getProjectWorkDirFileHeadTextApi } from "@/lib/api/project/project-api";
import { subscribeAuthOwnerScopeGeneration } from "@/shared/auth/auth-owner-generation";
import type { DeliveryView } from "@/types/conversation/conversation";

import { type DeliverableSnippet, deliverableReadsHead, deliverableSnippet } from "./deliverables-model";

const SNIPPET_BYTES = 2048;
const SNIPPET_CACHE_LIMIT = 64;
const EMPTY_SNIPPET: DeliverableSnippet = { heading: null, lines: [] };
const snippetCache = new Map<string, Promise<DeliverableSnippet>>();
subscribeAuthOwnerScopeGeneration(() => snippetCache.clear());

function loadSnippet(delivery: DeliveryView, projectId: string): Promise<DeliverableSnippet> {
  const scopePrefix = projectId ? `project:${projectId}` : delivery.agent_id;
  const key = `${scopePrefix}\u0000${delivery.path}\u0000${delivery.delivered_at}`;
  let pending = snippetCache.get(key);
  if (!pending) {
    const readHead = projectId
      ? getProjectWorkDirFileHeadTextApi(projectId, delivery.path, SNIPPET_BYTES)
      : getWorkspaceFileHeadTextApi(delivery.agent_id, delivery.path, SNIPPET_BYTES);
    pending = readHead
      .then((text) => deliverableSnippet(delivery.path, text))
      .catch(() => EMPTY_SNIPPET);
    snippetCache.set(key, pending);
    if (snippetCache.size > SNIPPET_CACHE_LIMIT) {
      snippetCache.delete(snippetCache.keys().next().value as string);
    }
  }
  return pending;
}

/** 文档、文本与网页的开头摘要；其他类型与读取中为 null。 */
export function useDeliverableSnippet(delivery: DeliveryView): DeliverableSnippet | null {
  const fileScope = useWorkspaceFileScope();
  const projectId = fileScope?.kind === "project" ? fileScope.projectId.trim() : "";
  const [snippet, setSnippet] = useState<DeliverableSnippet | null>(null);
  const wantsSnippet = deliverableReadsHead(delivery.path);
  useEffect(() => {
    if (!wantsSnippet) return undefined;
    let active = true;
    void loadSnippet(delivery, projectId).then((next) => {
      if (active) setSnippet(next);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [delivery.agent_id, delivery.delivered_at, delivery.path, projectId, wantsSnippet]);
  return wantsSnippet ? snippet : null;
}
