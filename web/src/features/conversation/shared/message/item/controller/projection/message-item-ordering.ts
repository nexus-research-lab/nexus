// INPUT: Ordered assistant blocks, visible tools, the personal-presentation pipeline switch and independent system events.
// OUTPUT: Visible message entries retaining structured file/WorkGraph evidence even without prose.
// POS: Message content visibility projection; final/process placement remains in message-item-final-projection.

import type {
  ContentBlock,
  SystemEventContent,
} from "@/types/conversation/message/content";

import {
	isRecoverableToolUse,
	isRecoverableToolResult,
  splitTextBlockByToolUseError,
  stripRoomControlMarkers,
} from "../../../message-content-model";
import { isPersonalPipelineTool } from "../../../tool-activity";
import type {
  AssistantTurnEntry,
  OrderedAssistantEntry,
} from "../../message-item-projection";

interface BlockProjectionContext {
  hiddenToolNames: ReadonlySet<string>;
  /** 主窗口本身不显示过程：思考块不进入可见内容，运行中也不漏进回复面。 */
  hideThinking: boolean;
  /** 个人助理呈现（含后台任务）不显示工具报错原文：agent 自己处理，结果由回复说明。 */
  hideToolErrors: boolean;
  hiddenToolUseIds: ReadonlySet<string>;
  showTaskProgress: boolean;
}

type BlockProjector = (
  block: ContentBlock,
  context: BlockProjectionContext,
) => ContentBlock[] | null;

const BLOCK_PROJECTORS: BlockProjector[] = [
  projectVisibleTextBlock,
  projectVisibleThinkingBlock,
  (block, context) => block.type === "tool_use"
    ? (
      context.hiddenToolNames.has(block.name)
      || context.hiddenToolUseIds.has(block.id)
        ? []
        : [block]
    )
    : null,
  (block, context) => block.type === "tool_result"
    ? (context.hiddenToolUseIds.has(block.tool_use_id) ? [] : [block])
    : null,
  (block, context) => block.type === "task_progress"
    ? (context.showTaskProgress ? [block] : [])
    : null,
  // 完整 WorkGraph 快照属于答案内容，不是 Tool 过程；保留到 final projection，
  // 由其挑选本轮最后一个版本并渲染草图卡片。
  (block) => block.type === "workgraph_artifact" ? [block] : null,
  (block) => block.type === "workspace_file_artifact" ? [block] : null,
  // 即时旁白只替换活动文案，不进入 direct/process/final 内容面。
  (block) => block.type === "progress_update" ? [] : null,
  (block, context) => block.type === "tool_use_error"
    ? (block.content.trim() && !context.hideToolErrors ? [block] : [])
    : null,
];

function projectVisibleTextBlock(block: ContentBlock): ContentBlock[] | null {
  if (block.type !== "text") {
    return null;
  }
  const text = stripRoomControlMarkers(block.text);
  return text ? splitTextBlockByToolUseError({ ...block, text }) : [];
}

// 主窗口（hideThinking）不显示过程：思考块在这里一次性移除，运行中也不会漏进最终回复面。
function projectVisibleThinkingBlock(
  block: ContentBlock,
  context: BlockProjectionContext,
): ContentBlock[] | null {
  if (block.type !== "thinking") {
    return null;
  }
  if (context.hideThinking) {
    return [];
  }
  const thinking = stripRoomControlMarkers(block.thinking);
  return thinking ? [{ ...block, thinking }] : [];
}

type ResolveSourceOrder = (sourceMessageId: string) => number;

interface SystemEventPartition {
  byToolUseId: Map<string, SystemEventContent[]>;
  unmatched: SystemEventContent[];
}

interface AttachedSystemEvents {
  entries: OrderedAssistantEntry[];
  unmatched: SystemEventContent[];
}

interface OrderedSystemEventEntry extends OrderedAssistantEntry {
  block: SystemEventContent;
}

export function buildVisibleOrderedAssistantEntries({
  hiddenToolNames,
  hiddenToolUseIds,
  hideThinking = false,
  hideToolErrors = false,
  isLoading,
  mergedContent,
  mergedContentSourceMessageIds,
  sourceMessageOrderById,
  systemEventBlocks,
}: {
  hiddenToolNames: ReadonlySet<string>;
  hiddenToolUseIds: ReadonlySet<string>;
  hideThinking?: boolean;
  hideToolErrors?: boolean;
  isLoading?: boolean;
  mergedContent: ContentBlock[];
  mergedContentSourceMessageIds: string[];
  sourceMessageOrderById: ReadonlyMap<string, number>;
  systemEventBlocks: SystemEventContent[];
}): OrderedAssistantEntry[] {
  const resolveSourceOrder: ResolveSourceOrder = (sourceMessageId) =>
    sourceMessageOrderById.get(sourceMessageId) ?? Number.MAX_SAFE_INTEGER;
  const projectionContext: BlockProjectionContext = {
    hiddenToolNames,
    hiddenToolUseIds,
    hideThinking,
    hideToolErrors,
    showTaskProgress: Boolean(isLoading) || !hasVisibleText(mergedContent),
  };
  const assistantEntries = projectAssistantEntries({
    context: projectionContext,
    mergedContent,
    mergedContentSourceMessageIds,
    resolveSourceOrder,
  });
  const visibleSystemEventBlocks = systemEventBlocks.filter(
    (block) => !block.tool_use_id || !hiddenToolUseIds.has(block.tool_use_id),
  );
  const attached = attachSystemEvents(
    assistantEntries,
    partitionSystemEvents(visibleSystemEventBlocks),
    resolveSourceOrder,
  );
  const unmatchedEntries = orderSystemEventEntries(
    attached.unmatched,
    resolveSourceOrder,
  );
  return mergeEntriesBySourceOrder(attached.entries, unmatchedEntries);
}

function hasVisibleText(content: ContentBlock[]): boolean {
  return content.some(
    (block) =>
      block.type === "text"
      && Boolean(stripRoomControlMarkers(block.text)),
  );
}

function projectAssistantEntries({
  context,
  mergedContent,
  mergedContentSourceMessageIds,
  resolveSourceOrder,
}: {
  context: BlockProjectionContext;
  mergedContent: ContentBlock[];
  mergedContentSourceMessageIds: string[];
  resolveSourceOrder: ResolveSourceOrder;
}): OrderedAssistantEntry[] {
  return mergedContent.flatMap((block, mergedIndex) => {
    const sourceMessageId = mergedContentSourceMessageIds[mergedIndex] ?? "";
    const sourceOrder = resolveSourceOrder(sourceMessageId);
    return projectVisibleBlocks(block, context).map((visibleBlock) => ({
      block: visibleBlock,
      mergedIndex,
      sourceMessageId,
      sourceOrder,
    }));
  });
}

function projectVisibleBlocks(
  block: ContentBlock,
  context: BlockProjectionContext,
): ContentBlock[] {
  for (const projectBlock of BLOCK_PROJECTORS) {
    const projected = projectBlock(block, context);
    if (projected !== null) {
      return projected;
    }
  }
  return [];
}

function partitionSystemEvents(
  blocks: SystemEventContent[],
): SystemEventPartition {
  const partition: SystemEventPartition = {
    byToolUseId: new Map(),
    unmatched: [],
  };
  for (const block of blocks) {
    if (!block.tool_use_id) {
      partition.unmatched.push(block);
      continue;
    }
    const matchedBlocks = partition.byToolUseId.get(block.tool_use_id) ?? [];
    matchedBlocks.push(block);
    partition.byToolUseId.set(block.tool_use_id, matchedBlocks);
  }
  return partition;
}

function attachSystemEvents(
  assistantEntries: OrderedAssistantEntry[],
  partition: SystemEventPartition,
  resolveSourceOrder: ResolveSourceOrder,
): AttachedSystemEvents {
  const entries: OrderedAssistantEntry[] = [];
  for (const entry of assistantEntries) {
    entries.push(entry);
    if (entry.block.type !== "tool_use") {
      continue;
    }

    const matchedBlocks = partition.byToolUseId.get(entry.block.id) ?? [];
    entries.push(...matchedBlocks.map(
      (block) => createSystemEventEntry(block, resolveSourceOrder),
    ));
    partition.byToolUseId.delete(entry.block.id);
  }

  const unmatched = [...partition.unmatched];
  partition.byToolUseId.forEach((blocks) => unmatched.push(...blocks));
  return { entries, unmatched };
}

function createSystemEventEntry(
  block: SystemEventContent,
  resolveSourceOrder: ResolveSourceOrder,
): OrderedSystemEventEntry {
  return {
    block,
    mergedIndex: -1,
    sourceMessageId: block.source_message_id,
    sourceOrder: resolveSourceOrder(block.source_message_id),
  };
}

function orderSystemEventEntries(
  blocks: SystemEventContent[],
  resolveSourceOrder: ResolveSourceOrder,
): OrderedSystemEventEntry[] {
  return blocks
    .map((block) => createSystemEventEntry(block, resolveSourceOrder))
    .sort((left, right) =>
      left.sourceOrder - right.sourceOrder
      || left.block.timestamp - right.block.timestamp,
    );
}

function mergeEntriesBySourceOrder(
  entries: OrderedAssistantEntry[],
  systemEntries: OrderedSystemEventEntry[],
): OrderedAssistantEntry[] {
  if (systemEntries.length === 0) {
    return entries;
  }

  const mergedEntries: OrderedAssistantEntry[] = [];
  let systemIndex = 0;
  for (const entry of entries) {
    while (
      systemIndex < systemEntries.length
      && systemEntries[systemIndex].sourceOrder < entry.sourceOrder
    ) {
      mergedEntries.push(systemEntries[systemIndex]);
      systemIndex += 1;
    }
    mergedEntries.push(entry);
  }
  mergedEntries.push(...systemEntries.slice(systemIndex));
  return mergedEntries;
}

// collectHiddenToolUseIds 统一收集不会进入用户时间线的工具调用。
// 恢复性工具结果仍需落盘并回灌模型，但不应被渲染成一次失败的工具执行。
// 主窗口（hidePipelineTools）另隐藏宿主管道工具：它们由回复尾部的文件卡、任务卡与跟进分隔条承接。
// 在 direct/process/final 分区之前按整轮内容收集，调用与结果无论落在哪个分区都一起消失，过程摘要与可见性随之一致。
export function collectHiddenToolUseIds(
  content: readonly ContentBlock[],
  hiddenToolNames: ReadonlySet<string>,
  hidePipelineTools = false,
): Set<string> {
  const ids = new Set<string>();
  for (const block of content) {
    if (block.type === "tool_use" && hiddenToolNames.has(block.name)) {
      ids.add(block.id);
    }
    if (hidePipelineTools && block.type === "tool_use" && isPersonalPipelineTool(block.name, block.input)) {
      ids.add(block.id);
    }
    if (block.type === "tool_use" && isRecoverableToolUse(block)) {
      ids.add(block.id);
    }
    if (block.type === "tool_result" && isRecoverableToolResult(block)) {
      ids.add(block.tool_use_id);
    }
  }
  return ids;
}

export function buildVisibleAssistantTurns({
  assistantMessages,
  streamingBlockIndexes,
  visibleOrderedAssistantEntries,
}: {
  assistantMessages: Array<{ message_id: string }>;
  streamingBlockIndexes: ReadonlySet<number>;
  visibleOrderedAssistantEntries: OrderedAssistantEntry[];
}): AssistantTurnEntry[] {
  const turnMap = new Map<string, AssistantTurnEntry>();
  assistantMessages.forEach((message) => {
    turnMap.set(message.message_id, {
      messageId: message.message_id,
      content: [],
      textContent: [],
      streamingIndexes: new Set<number>(),
      textStreamingIndexes: new Set<number>(),
    });
  });

  visibleOrderedAssistantEntries.forEach((entry) => {
    const turn = turnMap.get(entry.sourceMessageId);
    if (!turn) {
      return;
    }

    const contentIndex = turn.content.length;
    turn.content.push(entry.block);
    if (streamingBlockIndexes.has(entry.mergedIndex)) {
      turn.streamingIndexes.add(contentIndex);
    }

    if (entry.block.type === "text" && entry.block.text.trim()) {
      const textIndex = turn.textContent.length;
      turn.textContent.push(entry.block);
      if (streamingBlockIndexes.has(entry.mergedIndex)) {
        turn.textStreamingIndexes.add(textIndex);
      }
    }
  });

  return assistantMessages
    .map((message) => turnMap.get(message.message_id))
    .filter((turn): turn is AssistantTurnEntry =>
      Boolean(turn && turn.content.length > 0),
    );
}
