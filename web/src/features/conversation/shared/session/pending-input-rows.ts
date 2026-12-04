/**
 * INPUT: 会话消息与服务端尚未取走的用户输入（DM 队列、Room 队列、主窗口 inbox）。
 * OUTPUT: 把还没写成用户行的待处理输入接在时间线末尾的用户行。
 * POS: 「发出即在对话里显示」的视图投影；不改会话状态，服务端用户行到达后自然收口。
 */
import type { InputQueueItem } from "@/types/agent/agent-conversation";
import type { Message, UserMessage } from "@/types/conversation/message/entity";

export function withPendingInputRows(
  messages: Message[],
  items: readonly InputQueueItem[],
): Message[] {
  if (!items.some((item) => item.source === "user")) {
    return messages;
  }
  // 同一条输入可能已以本地行或服务端用户行出现：本地行按 client_message_id，
  // 服务端行按队列派发/引导写下的 round 身份（`queue_<id>` 或原消息 id）认领。
  const shown = new Set(messages.flatMap((message) => message.role === "user"
    ? [message.client_message_id, message.message_id, message.round_id, message.source_round_id]
      .filter((value): value is string => Boolean(value))
    : []));
  const isShown = (item: InputQueueItem) => [
    item.client_message_id,
    item.source_message_id,
    item.id,
    `queue_${item.id}`,
  ].some((key) => key && shown.has(key));
  const rows = items.flatMap((item): UserMessage[] => {
    if (item.source !== "user" || isShown(item)) {
      return [];
    }
    const rowId = item.client_message_id || `queue_${item.id}`;
    return [{
      message_id: rowId,
      client_message_id: rowId,
      session_key: item.session_key,
      room_id: item.room_id,
      conversation_id: item.conversation_id,
      agent_id: item.agent_id ?? "",
      round_id: rowId,
      role: "user",
      content: item.content,
      timestamp: item.created_at,
      delivery_policy: item.delivery_policy,
      ...(item.attachments?.length ? { attachments: item.attachments } : {}),
      ...(item.target_agent_ids?.length ? { target_agent_ids: item.target_agent_ids } : {}),
    }];
  });
  return rows.length === 0 ? messages : [...messages, ...rows];
}
