/**
 * INPUT: 一条回复的内容块（`start_thread` 工具调用及其结果）。
 * OUTPUT: 本条回复开出的后台任务引用（thread_id、标题、开出时的状态），按出现顺序、同一任务只留一条。
 * POS: 流内任务卡的纯投影；只认已应用的 `start_thread` 结果，被拒绝或还没结果的调用不生成任务卡。
 */
import { getSemanticToolName } from "@/features/conversation/shared/message/tool-activity";
import type { ContentBlock, ToolResultContent } from "@/types/conversation/message/content";
import type { ThreadStatus } from "@/types/conversation/thread";

export interface ThreadReference {
  status: ThreadStatus;
  threadId: string;
  title: string;
}

export function collectThreadReferences(content: readonly ContentBlock[]): ThreadReference[] {
  const results = new Map<string, ToolResultContent>();
  for (const block of content) {
    if (block.type === "tool_result") results.set(block.tool_use_id, block);
  }
  const references: ThreadReference[] = [];
  const seen = new Set<string>();
  for (const block of content) {
    if (block.type !== "tool_use" || getSemanticToolName(block.name, block.input) !== "start_thread") continue;
    const result = results.get(block.id);
    const reference = result && !result.is_error ? parseStartThreadResult(result) : null;
    if (reference && !seen.has(reference.threadId)) {
      seen.add(reference.threadId);
      references.push(reference);
    }
  }
  return references;
}

// 命令结果是 `{outcome: "applied", thread: ThreadView}`：结构化输出优先，否则解析文本块里的 JSON。
function parseStartThreadResult(result: ToolResultContent): ThreadReference | null {
  const payload = asRecord(result.structured_output) ?? parseJsonRecord(resultText(result.content));
  const data = asRecord(payload?.result)?.data ? asRecord(asRecord(payload?.result)?.data) : payload;
  if (data?.outcome !== "applied") return null;
  const thread = asRecord(data.thread);
  const threadId = typeof thread?.thread_id === "string" ? thread.thread_id : "";
  const title = typeof thread?.title === "string" ? thread.title : "";
  if (!threadId || !title) return null;
  return { status: (thread?.status as ThreadStatus | undefined) ?? "queued", threadId, title };
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => (asRecord(item)?.type === "text" && typeof asRecord(item)?.text === "string" ? String(asRecord(item)?.text) : ""))
    .join("");
}

function parseJsonRecord(text: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
