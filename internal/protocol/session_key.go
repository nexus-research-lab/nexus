package protocol

import (
	"errors"
	"fmt"
	"strings"
)

const (
	// SessionChannelWebSocketSegment 表示 session_key 中的 WebSocket 通道段。
	SessionChannelWebSocketSegment = "ws"
	// SessionChannelDiscordSegment 表示 session_key 中的 Discord 通道段。
	SessionChannelDiscordSegment = "dg"
	// SessionChannelTelegramSegment 表示 session_key 中的 Telegram 通道段。
	SessionChannelTelegramSegment = "tg"
	// SessionChannelDingTalkSegment 表示 session_key 中的钉钉通道段。
	SessionChannelDingTalkSegment = "dt"
	// SessionChannelWeChatSegment 表示 session_key 中的微信通道段。
	SessionChannelWeChatSegment = "wx"
	// SessionChannelWeixinPersonalSegment 表示个人微信 iLink 通道段。
	SessionChannelWeixinPersonalSegment = "weixin-personal"
	// SessionChannelFeishuSegment 表示 session_key 中的飞书通道段。
	SessionChannelFeishuSegment = "fs"
	// SessionChannelInternalSegment 表示 session_key 中的内部通道段。
	SessionChannelInternalSegment = "internal"

	// SessionChannelWebSocket 表示持久化后的 WebSocket 通道类型。
	SessionChannelWebSocket = "websocket"
	// SessionChannelDiscord 表示持久化后的 Discord 通道类型。
	SessionChannelDiscord = "discord"
	// SessionChannelTelegram 表示持久化后的 Telegram 通道类型。
	SessionChannelTelegram = "telegram"
	// SessionChannelDingTalk 表示持久化后的钉钉通道类型。
	SessionChannelDingTalk = "dingtalk"
	// SessionChannelWeChat 表示持久化后的微信通道类型。
	SessionChannelWeChat = "wechat"
	// SessionChannelWeixinPersonal 表示持久化后的个人微信 iLink 通道类型。
	SessionChannelWeixinPersonal = "weixin-personal"
	// SessionChannelFeishu 表示持久化后的飞书通道类型。
	SessionChannelFeishu = "feishu"

	// AutomationInboxSessionRef 仅识别旧版定时任务合成收件箱；新任务必须绑定真实 Session。
	AutomationInboxSessionRef = "automation-inbox"
)

// SessionKeyKind 表示协议族。
type SessionKeyKind string

const (
	// SessionKeyKindAgent 表示 agent 私有运行时。
	SessionKeyKindAgent SessionKeyKind = "agent"
	// SessionKeyKindRoom 表示共享 room 流。
	SessionKeyKindRoom SessionKeyKind = "room"
	// SessionKeyKindUnknown 表示无法识别。
	SessionKeyKindUnknown SessionKeyKind = "unknown"

	roomSharedChatType = "group"
	topicSegment       = "topic"
	accountSegment     = "acct"
	generationSegment  = "gen"
)

// SessionKey 表示结构化会话键。
type SessionKey struct {
	Raw            string         `json:"raw"`
	Kind           SessionKeyKind `json:"kind"`
	IsStructured   bool           `json:"is_structured"`
	IsShared       bool           `json:"is_shared"`
	AgentID        string         `json:"agent_id,omitempty"`
	Channel        string         `json:"channel,omitempty"`
	ChatType       string         `json:"chat_type,omitempty"`
	AccountID      string         `json:"account_id,omitempty"`
	Ref            string         `json:"ref,omitempty"`
	ThreadID       string         `json:"thread_id,omitempty"`
	Generation     string         `json:"generation,omitempty"`
	ConversationID string         `json:"conversation_id,omitempty"`
	RoomRef        string         `json:"room_ref,omitempty"`
}

// ErrInvalidSessionKey 表示 session_key 不符合结构化协议。
var ErrInvalidSessionKey = errors.New("invalid structured session_key")

// StructuredSessionKeyError 对齐前端 HTTP 入口的 422 校验错误。
type StructuredSessionKeyError struct {
	Message string
}

func (e StructuredSessionKeyError) Error() string {
	return e.Message
}

func findSegmentIndex(parts []string, segment string, minIndex int) int {
	for index, value := range parts {
		if value == segment && index >= minIndex {
			return index
		}
	}
	return -1
}

func findTopicIndex(parts []string, minIndex int) int {
	return findSegmentIndex(parts, topicSegment, minIndex)
}

func findGenerationIndex(parts []string, minIndex int) int {
	return findSegmentIndex(parts, generationSegment, minIndex)
}

func splitAgentRefParts(parts []string) (string, int, string) {
	if len(parts) > 4 && parts[4] == accountSegment {
		if len(parts) < 7 {
			return "", 0, "session_key must match agent:<agent_id>:<channel>:<chat_type>[:acct:<account_id>]:<ref>[:topic:<thread_id>][:gen:<generation>]"
		}
		accountID := strings.TrimSpace(parts[5])
		if accountID == "" {
			return "", 0, "session_key account_id is required after acct segment"
		}
		return accountID, 6, ""
	}
	return "", 4, ""
}

func agentSessionKeyShapeError() string {
	return "session_key must match agent:<agent_id>:<channel>:<chat_type>[:acct:<account_id>]:<ref>[:topic:<thread_id>][:gen:<generation>]"
}

// GetSessionKeyValidationError 返回结构化 session_key 校验错误。
func GetSessionKeyValidationError(raw string) string {
	normalized := strings.TrimSpace(raw)
	if normalized == "" {
		return "session_key is required"
	}

	if strings.HasPrefix(normalized, string(SessionKeyKindAgent)+":") {
		return validateAgentSessionKey(normalized)
	}

	if strings.HasPrefix(normalized, string(SessionKeyKindRoom)+":") {
		return validateRoomSessionKey(normalized)
	}

	return "session_key must use structured session_key format"
}

func validateAgentSessionKey(sessionKey string) string {
	parts := strings.Split(sessionKey, ":")
	if len(parts) < 5 || strings.TrimSpace(parts[1]) == "" || strings.TrimSpace(parts[2]) == "" || strings.TrimSpace(parts[3]) == "" {
		return agentSessionKeyShapeError()
	}
	_, refStart, splitErr := splitAgentRefParts(parts)
	if splitErr != "" {
		return splitErr
	}
	topicIndex := findTopicIndex(parts, refStart)
	generationIndex := findGenerationIndex(parts, refStart)
	if topicIndex >= 0 && generationIndex >= 0 && generationIndex < topicIndex {
		return agentSessionKeyShapeError()
	}
	refEnd := len(parts)
	if topicIndex >= 0 {
		refEnd = topicIndex
	}
	if generationIndex >= 0 && generationIndex < refEnd {
		refEnd = generationIndex
	}
	if strings.TrimSpace(strings.Join(parts[refStart:refEnd], ":")) == "" {
		return agentSessionKeyShapeError()
	}
	if generationIndex >= 0 && strings.TrimSpace(strings.Join(parts[generationIndex+1:], ":")) == "" {
		return agentSessionKeyShapeError()
	}
	if topicIndex < 0 {
		return ""
	}
	threadEnd := len(parts)
	if generationIndex > topicIndex {
		threadEnd = generationIndex
	}
	if strings.TrimSpace(strings.Join(parts[topicIndex+1:threadEnd], ":")) == "" {
		return agentSessionKeyShapeError()
	}
	return ""
}

func validateRoomSessionKey(sessionKey string) string {
	parts := strings.Split(sessionKey, ":")
	if len(parts) < 3 || parts[1] != roomSharedChatType || strings.TrimSpace(strings.Join(parts[2:], ":")) == "" {
		return "session_key must match room:group:<conversation_id>"
	}
	return ""
}

// RequireStructuredSessionKey 要求必须是结构化 session_key。
func RequireStructuredSessionKey(raw string) (string, error) {
	if message := GetSessionKeyValidationError(raw); message != "" {
		return "", StructuredSessionKeyError{Message: message}
	}
	return strings.TrimSpace(raw), nil
}

// desktopAssistRefPrefix 由桌面端按组织、账号和主智能体派生，见 desktop-assist-host.tsx。
const desktopAssistRefPrefix = "desktop-assist-"

// IsDesktopAssist 表示桌面助手的专用私聊：智能体在用户眼前直接操作，不是分派工作的前厅。
func (k SessionKey) IsDesktopAssist() bool {
	return k.IsStructured && k.Kind == SessionKeyKindAgent && k.Channel == SessionChannelWebSocketSegment &&
		k.ChatType == RoomTypeDM && strings.HasPrefix(k.Ref, desktopAssistRefPrefix)
}

// ParseSessionKey 解析 session_key。
func ParseSessionKey(raw string) SessionKey {
	normalized := strings.TrimSpace(raw)
	validationError := GetSessionKeyValidationError(normalized)
	result := SessionKey{
		Raw:          normalized,
		Kind:         SessionKeyKindUnknown,
		IsStructured: validationError == "",
	}

	if strings.HasPrefix(normalized, string(SessionKeyKindAgent)+":") {
		parts := strings.Split(normalized, ":")
		result.Kind = SessionKeyKindAgent
		if len(parts) > 1 {
			result.AgentID = strings.TrimSpace(parts[1])
		}
		if len(parts) > 2 {
			result.Channel = strings.TrimSpace(parts[2])
		}
		result.ChatType = "dm"
		if len(parts) > 3 {
			if chatType := strings.TrimSpace(parts[3]); chatType != "" {
				result.ChatType = chatType
			}
		}

		// `:topic:` 是保留边界，ref 允许带冒号，但不能跨过这个边界。
		accountID, refStart, splitErr := splitAgentRefParts(parts)
		if splitErr != "" {
			return result
		}
		result.AccountID = accountID
		topicIndex := findTopicIndex(parts, refStart)
		generationIndex := findGenerationIndex(parts, refStart)
		refEnd := len(parts)
		if topicIndex >= 0 {
			refEnd = topicIndex
		}
		if generationIndex >= 0 && generationIndex < refEnd {
			refEnd = generationIndex
		}
		if len(parts) > refStart {
			result.Ref = strings.TrimSpace(strings.Join(parts[refStart:refEnd], ":"))
		}
		if topicIndex >= 0 {
			threadEnd := len(parts)
			if generationIndex > topicIndex {
				threadEnd = generationIndex
			}
			result.ThreadID = strings.TrimSpace(strings.Join(parts[topicIndex+1:threadEnd], ":"))
		}
		if generationIndex >= 0 {
			result.Generation = strings.TrimSpace(strings.Join(parts[generationIndex+1:], ":"))
		}
		return result
	}

	if strings.HasPrefix(normalized, string(SessionKeyKindRoom)+":") {
		parts := strings.Split(normalized, ":")
		conversationID := ""
		if len(parts) > 2 {
			conversationID = strings.TrimSpace(strings.Join(parts[2:], ":"))
		}
		result.Kind = SessionKeyKindRoom
		result.IsShared = validationError == ""
		result.ChatType = roomSharedChatType
		if len(parts) > 1 {
			if chatType := strings.TrimSpace(parts[1]); chatType != "" {
				result.ChatType = chatType
			}
		}
		result.Ref = conversationID
		result.RoomRef = conversationID
		result.ConversationID = conversationID
		return result
	}

	return result
}

// BuildAgentSessionKey 构建 agent 作用域 key。
func BuildAgentSessionKey(agentID string, channel string, chatType string, ref string, threadID string) string {
	return BuildAgentAccountSessionKey(agentID, channel, chatType, "", ref, threadID)
}

// BuildAgentAccountSessionKey 构建带外部通道账号作用域的 agent key。
func BuildAgentAccountSessionKey(agentID string, channel string, chatType string, accountID string, ref string, threadID string) string {
	return BuildAgentAccountSessionKeyWithGeneration(agentID, channel, chatType, accountID, ref, threadID, "")
}

// BuildAgentAccountSessionKeyWithGeneration 构建带持久化会话代次的外部 Agent key。
// generation 不参与外部平台路由，只用于在旧 Session 删除后隔离新的运行时身份。
func BuildAgentAccountSessionKeyWithGeneration(agentID string, channel string, chatType string, accountID string, ref string, threadID string, generation string) string {
	accountID = strings.TrimSpace(accountID)
	ref = strings.TrimSpace(ref)
	threadID = strings.TrimSpace(threadID)
	generation = strings.TrimSpace(generation)
	base := fmt.Sprintf(
		"agent:%s:%s:%s:%s",
		strings.TrimSpace(agentID),
		NormalizeSessionKeyChannelSegment(channel),
		NormalizeSessionChatType(chatType),
		ref,
	)
	if accountID != "" {
		base = fmt.Sprintf(
			"agent:%s:%s:%s:%s:%s:%s",
			strings.TrimSpace(agentID),
			NormalizeSessionKeyChannelSegment(channel),
			NormalizeSessionChatType(chatType),
			accountSegment,
			accountID,
			ref,
		)
	}
	if threadID != "" {
		base += ":" + topicSegment + ":" + threadID
	}
	if generation != "" {
		base += ":" + generationSegment + ":" + generation
	}
	return base
}

// BuildRoomSharedSessionKey 构建共享 Room 流 key。
// `group` 是冻结的共享流协议段，不代表 room_type，也不能作为 runtime/resume 身份。
func BuildRoomSharedSessionKey(conversationID string) string {
	return "room:" + roomSharedChatType + ":" + strings.TrimSpace(conversationID)
}

// BuildRoomAgentSessionKey 构建 Room 成员侧的 Agent 执行 session_key。
// 该 key 才是 SDK runtime 与 resume 的所有权边界。
func BuildRoomAgentSessionKey(conversationID string, agentID string, roomType string) string {
	chatType := "group"
	if strings.TrimSpace(roomType) == "dm" {
		chatType = "dm"
	}
	return BuildAgentSessionKey(strings.TrimSpace(agentID), SessionChannelWebSocketSegment, chatType, strings.TrimSpace(conversationID), "")
}

// IsRoomSharedSessionKey 判断是否为 Room 共享消息流 key。
func IsRoomSharedSessionKey(raw string) bool {
	parsed := ParseSessionKey(raw)
	return parsed.Kind == SessionKeyKindRoom && parsed.IsStructured && parsed.ConversationID != ""
}

// ParseRoomConversationID 读取 Room 共享流里的 conversation_id。
func ParseRoomConversationID(raw string) string {
	parsed := ParseSessionKey(raw)
	if parsed.Kind != SessionKeyKindRoom {
		return ""
	}
	return parsed.ConversationID
}

// NormalizeSessionKeyChannelSegment 把外部输入统一成 session_key 使用的 channel 段。
func NormalizeSessionKeyChannelSegment(channel string) string {
	switch strings.ToLower(strings.TrimSpace(channel)) {
	case SessionChannelWebSocketSegment, SessionChannelWebSocket:
		return SessionChannelWebSocketSegment
	case SessionChannelDiscordSegment, SessionChannelDiscord:
		return SessionChannelDiscordSegment
	case SessionChannelTelegramSegment, SessionChannelTelegram:
		return SessionChannelTelegramSegment
	case SessionChannelDingTalkSegment, SessionChannelDingTalk:
		return SessionChannelDingTalkSegment
	case SessionChannelWeChatSegment, SessionChannelWeChat:
		return SessionChannelWeChatSegment
	case SessionChannelWeixinPersonalSegment:
		return SessionChannelWeixinPersonalSegment
	case SessionChannelFeishuSegment, SessionChannelFeishu:
		return SessionChannelFeishuSegment
	case SessionChannelInternalSegment:
		return SessionChannelInternalSegment
	default:
		return strings.TrimSpace(channel)
	}
}

// NormalizeStoredChannelType 把 channel 归一成持久化和运行时使用的名称。
func NormalizeStoredChannelType(channel string) string {
	switch strings.ToLower(strings.TrimSpace(channel)) {
	case SessionChannelWebSocketSegment, SessionChannelWebSocket:
		return SessionChannelWebSocket
	case SessionChannelDiscordSegment, SessionChannelDiscord:
		return SessionChannelDiscord
	case SessionChannelTelegramSegment, SessionChannelTelegram:
		return SessionChannelTelegram
	case SessionChannelDingTalkSegment, SessionChannelDingTalk:
		return SessionChannelDingTalk
	case SessionChannelWeChatSegment, SessionChannelWeChat:
		return SessionChannelWeChat
	case SessionChannelWeixinPersonalSegment:
		return SessionChannelWeixinPersonal
	case SessionChannelFeishuSegment, SessionChannelFeishu:
		return SessionChannelFeishu
	case SessionChannelInternalSegment:
		return SessionChannelInternalSegment
	default:
		return strings.TrimSpace(channel)
	}
}

// NormalizeSessionChatType 统一 chat_type 的默认值和枚举。
func NormalizeSessionChatType(chatType string) string {
	switch strings.ToLower(strings.TrimSpace(chatType)) {
	case "", "dm":
		return "dm"
	case "group":
		return "group"
	default:
		return strings.TrimSpace(chatType)
	}
}
