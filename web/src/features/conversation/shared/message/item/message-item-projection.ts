/**
 * INPUT: Assistant 内容模式与有序 ContentBlock 条目。
 * OUTPUT: 穷尽模式策略选择的正文 surface 及 direct/final 内容投影；人工介入只归 Composer。
 * POS: MessageItem 跨 controller/view 的纯模式契约与有序内容投影入口。
 */
import type { ContentBlock } from "@/types/conversation/message/content";

export type AssistantContentMode =
  | "dm_archived"
  | "dm_live"
  | "room_result"
  | "room_thread"
  | "room_thread_process";

export type AssistantResponseSurface = "direct" | "final";

const ASSISTANT_RESPONSE_SURFACES: Readonly<Record<
  AssistantContentMode,
  AssistantResponseSurface
>> = {
  dm_archived: "final",
  dm_live: "final",
  room_result: "final",
  room_thread: "direct",
  room_thread_process: "direct",
};

export function resolveAssistantResponseSurface(
  mode: AssistantContentMode,
): AssistantResponseSurface {
  return ASSISTANT_RESPONSE_SURFACES[mode];
}

export interface OrderedAssistantEntry {
  block: ContentBlock;
  mergedIndex: number;
  sourceMessageId: string;
  sourceOrder: number;
}

export interface AssistantTurnEntry {
  content: ContentBlock[];
  messageId: string;
  streamingIndexes: Set<number>;
  textContent: ContentBlock[];
  textStreamingIndexes: Set<number>;
}

export interface ContentProjection {
  content: ContentBlock[];
  streamingIndexes: Set<number>;
}

/** Provider summary bound to the exact completed tool batch it describes. */
export interface ToolUseSummaryProjection {
  precedingToolUseIds: string[];
  text: string;
}

export function projectionFromOrderedEntries(
  entries: OrderedAssistantEntry[],
  streamingBlockIndexes: ReadonlySet<number>,
): ContentProjection {
  const content: ContentBlock[] = [];
  const streamingIndexes = new Set<number>();
  entries.forEach((entry, index) => {
    content.push(entry.block);
    if (streamingBlockIndexes.has(entry.mergedIndex)) {
      streamingIndexes.add(index);
    }
  });
  return { content, streamingIndexes };
}
