/**
 * INPUT: 会话消息与服务端待处理的用户输入（主窗口 inbox）。
 * OUTPUT: 把尚未写成用户行的待处理输入接在时间线末尾的待发送用户行。
 * POS: 主智能体会话「发出即在对话里显示」的视图投影；不改会话状态，服务端用户行到达后自然收口。
 */
import type { InputQueueItem } from "@/types/agent/agent-conversation";
import type { Message, UserMessage } from "@/types/conversation/message/entity";

export function withPendingInputRows(
  messages: Message[],
  items: readonly InputQueueItem[],
): Message[] {
  if (items.length === 0) {
    return messages;
  }
  const shown = new Set(messages.flatMap((message) => (
    message.role === "user" && message.client_message_id ? [message.client_message_id] : []
  )));
  const rows = items.flatMap((item): UserMessage[] => {
    if (item.source !== "user" || (item.client_message_id && shown.has(item.client_message_id))) {
      return [];
    }
    const rowId = item.client_message_id || `inbox:${item.id}`;
    return [{
      message_id: rowId,
      client_message_id: rowId,
      session_key: item.session_key,
      agent_id: item.agent_id ?? "",
      round_id: rowId,
      role: "user",
      content: item.content,
      timestamp: item.created_at,
      delivery_policy: item.delivery_policy,
      ...(item.attachments?.length ? { attachments: item.attachments } : {}),
    }];
  });
  return rows.length === 0 ? messages : [...messages, ...rows];
}
