/**
 * INPUT: 外部会话 session_key 或 Room 路由中的 conversation_id。
 * OUTPUT: 外部会话在 Room 路由内的 conversation_id 编码、解码与判定。
 * POS: 路由层的外部会话标识编码唯一所有者；不解析 session_key 结构，也不读取会话目录。
 */
const EXTERNAL_SESSION_CONVERSATION_PREFIX = "external-session:";

export function buildExternalSessionConversationId(sessionKey: string): string {
  return `${EXTERNAL_SESSION_CONVERSATION_PREFIX}${sessionKey.trim()}`;
}

export function getExternalSessionKeyFromConversationId(
  conversationId?: string | null,
): string | null {
  const normalized = (conversationId ?? "").trim();
  if (!normalized.startsWith(EXTERNAL_SESSION_CONVERSATION_PREFIX)) {
    return null;
  }
  return normalized.slice(EXTERNAL_SESSION_CONVERSATION_PREFIX.length).trim() || null;
}

export function isExternalSessionConversationId(
  conversationId?: string | null,
): boolean {
  return getExternalSessionKeyFromConversationId(conversationId) !== null;
}
