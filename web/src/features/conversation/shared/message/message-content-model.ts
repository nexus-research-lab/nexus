/**
 * INPUT: Assistant 内容块、结果文本、Room 内部控制标记、时间戳、工具名与 handoff 回执。
 * OUTPUT: 用户可见输出判定、控制标记清理、内容提取、稳定工具标识、消息时间格式化与 handoff 回执校验。
 * POS: DM/Room 消息内容与轻量辅助语义的共享纯模型。
 */
import type {
  ContentBlock,
  ToolResultContent,
  TextContent,
} from "@/types/conversation/message/content";
import type { AssistantMessage, PublicHandoffReply } from "@/types/conversation/message/entity";

const TOOL_USE_ERROR_TAG_PATTERN =
  /<tool_use_error>([\s\S]*?)<\/tool_use_error>/g;

// 这些标记只控制 Room 编排；历史、流式、结果与复制投影必须共用同一清理入口。
const ROOM_CONTROL_MARKER_PATTERN =
  /<nexus_room_(?:fanout|no_reply)\s*\/>/gi;
const EMPTY_HIDDEN_TOOL_NAMES = new Set<string>();
const NON_VISUAL_ASSISTANT_BLOCK_TYPES = new Set<ContentBlock["type"]>([
  "document",
  "redacted_thinking",
  "resource_link",
  "search_result",
  "task_progress",
  "thinking",
  "tool_result",
  "unsupported",
]);

// SDK 用内部元数据标记可恢复的工具结果，模型仍能看到 is_error，用户界面不应把它当成异常。
export const INTERNAL_TOOL_RESULT_KIND_KEY = "_nexus_internal_kind";
export const MALFORMED_TOOL_INPUT_RESULT_KIND = "malformed_tool_input";

export function isRecoverableToolResult(
  block: ToolResultContent,
): boolean {
  return block.metadata?.[INTERNAL_TOOL_RESULT_KIND_KEY] ===
    MALFORMED_TOOL_INPUT_RESULT_KIND;
}

export function isRecoverableToolUse(
  block: Extract<ContentBlock, { type: "tool_use" }>,
): boolean {
  return block.metadata?.[INTERNAL_TOOL_RESULT_KIND_KEY] ===
    MALFORMED_TOOL_INPUT_RESULT_KIND;
}

export function splitTextBlockByToolUseError(
  block: TextContent,
): ContentBlock[] {
  if (!block.text.includes("<tool_use_error>")) {
    return [block];
  }

  const blocks: ContentBlock[] = [];
  let cursor = 0;
  for (const match of block.text.matchAll(TOOL_USE_ERROR_TAG_PATTERN)) {
    const index = match.index ?? 0;
    appendTextBlock(blocks, block.text.slice(cursor, index));
    appendToolUseErrorBlock(blocks, match[1] ?? "");
    cursor = index + match[0].length;
  }

  appendTextBlock(blocks, block.text.slice(cursor));
  return blocks;
}

function appendTextBlock(blocks: ContentBlock[], text: string): void {
  if (text.trim()) {
    blocks.push({ type: "text", text });
  }
}

function appendToolUseErrorBlock(
  blocks: ContentBlock[],
  rawContent: string,
): void {
  const content = rawContent.trim();
  if (content) {
    blocks.push({ type: "tool_use_error", content });
  }
}

export function stripRoomControlMarkers(text: string): string {
  return text.replace(ROOM_CONTROL_MARKER_PATTERN, "").trim();
}

export function hasVisibleAssistantOutput(
  message: AssistantMessage,
  hiddenToolNames: ReadonlySet<string> = EMPTY_HIDDEN_TOOL_NAMES,
): boolean {
  const result = message.result_summary?.result ?? "";
  return message.content.some((block) => hasVisibleAssistantBlock(
    block,
    hiddenToolNames,
  ))
    || Boolean(stripRoomControlMarkers(result));
}

function hasVisibleAssistantBlock(
  block: ContentBlock,
  hiddenToolNames: ReadonlySet<string>,
): boolean {
  switch (block.type) {
    case "text":
      return Boolean(stripRoomControlMarkers(block.text));
    case "tool_use":
      return !hiddenToolNames.has(block.name) && !isRecoverableToolUse(block);
    case "system_event":
      return true;
    default:
      return !NON_VISUAL_ASSISTANT_BLOCK_TYPES.has(block.type);
  }
}

export function extractTextFromContentBlocks(
  content?: ContentBlock[] | null,
): string {
  if (!content?.length) {
    return "";
  }

  return stripRoomControlMarkers(
    content
      .filter((block): block is TextContent => block.type === "text")
      .map((block) => block.text)
      .filter((text) => text.trim())
      .join("\n\n"),
  );
}

/** 与宿主持久摘要一致，只使用工具/思考之后的末尾正文。 */
export function extractAssistantReplyPreview(message: AssistantMessage): string {
  if (message.result_summary?.subtype === "interrupted") return "";
  const blocks = message.content;
  let start = blocks.length;
  while (start > 0) {
    const block = blocks[start - 1];
    if (block.type !== "workspace_file_artifact"
      && (block.type !== "text" || !block.text.trim())) break;
    start--;
  }
  const text = extractTextFromContentBlocks(blocks.slice(start))
    || stripRoomControlMarkers(message.result_summary?.result ?? "");
  const runes = Array.from(text.trim().replace(/\s+/g, " "));
  return runes.length <= 160 ? runes.join("") : `${runes.slice(0, 159).join("")}…`;
}

// ── Message Tool Names ─────────────────────────────────────────────────────

export const ASK_USER_QUESTION_TOOL_NAME = "AskUserQuestion";

const SUBAGENT_TOOL_NAMES = new Set(["Agent", "Task"]);

export function isSubagentToolName(toolName: string): boolean {
  return SUBAGENT_TOOL_NAMES.has(toolName.trim());
}

// ── Message Time Formatting ────────────────────────────────────────────────

export function formatMessageTime(timestamp?: number | null): string {
  if (!timestamp) {
    return "-- --:--";
  }

  const messageDate = new Date(timestamp);
  const currentYear = new Date().getFullYear();
  return messageDate.toLocaleString("zh-CN", {
    ...(messageDate.getFullYear() === currentYear ? {} : { year: "numeric" }),
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

// ── Public Handoff Reply Validation ────────────────────────────────────────

function normalizeHandoffIdentity(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function normalizePublicHandoffReply(
  value: unknown,
): PublicHandoffReply | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const candidate = value as Partial<Record<keyof PublicHandoffReply, unknown>>;
  const handoffId = normalizeHandoffIdentity(candidate.handoff_id);
  const sourceMessageId = normalizeHandoffIdentity(candidate.source_message_id);
  const sourceAgentId = normalizeHandoffIdentity(candidate.source_agent_id);
  if (!handoffId || !sourceMessageId || !sourceAgentId) {
    return null;
  }
  return {
    handoff_id: handoffId,
    source_message_id: sourceMessageId,
    source_agent_id: sourceAgentId,
  };
}
