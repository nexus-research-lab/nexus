// INPUT: Agent workspace runtime meta 与 Room SQL 身份、标题、配置投影。
// OUTPUT: 按字段所有权单调合并的 Session 视图；workspace session 的 configuration_version 用于 CAS。
// POS: Session HTTP、目录与 nexuscfg 之间的协议模型；Room 生命周期版本仍归 rooms 域。
package protocol

import (
	"strconv"
	"strings"
	"time"
)

// ContextUsageData 表示 runtime 在一轮结束后确认的上下文占用快照。
type ContextUsageData struct {
	TotalTokens int     `json:"total_tokens"`
	MaxTokens   int     `json:"max_tokens"`
	Percentage  float64 `json:"percentage"`
	Model       string  `json:"model,omitempty"`
	// Categories 是 runtime 给出的分类明细；deferred 分类不计入已用总量，只作按需加载提示。
	Categories []ContextUsageCategory `json:"categories,omitempty"`
}

// ContextUsageCategory 是上下文占用的一个分类（系统提示、工具、消息、空闲等）。
type ContextUsageCategory struct {
	Name     string `json:"name"`
	Tokens   int    `json:"tokens"`
	Deferred bool   `json:"deferred,omitempty"`
}

// ExternalSessionIdentity 是外部 IM Session 的可展示传输身份。
// AccountHint 与 LegacySessionHint 都是不可逆短指纹，不包含账号凭据、完整平台标识或原始 Session key。
type ExternalSessionIdentity struct {
	ChannelType        string `json:"channel_type"`
	AccountHint        string `json:"account_hint,omitempty"`
	LegacySessionHint  string `json:"legacy_session_hint,omitempty"`
	AccountStatus      string `json:"account_status,omitempty"`
	PeerName           string `json:"peer_name,omitempty"`
	PairingStatus      string `json:"pairing_status"`
	CurrentPairing     bool   `json:"current_pairing"`
	CanDelete          bool   `json:"can_delete"`
	TaskReferenceCount int    `json:"task_reference_count,omitempty"`
}

// Session 表示对外暴露的统一会话模型。
type Session struct {
	SessionKey           string                   `json:"session_key"`
	AgentID              string                   `json:"agent_id"`
	SessionID            *string                  `json:"session_id"`
	TranscriptSessionIDs []string                 `json:"transcript_session_ids,omitempty"`
	RoomSessionID        *string                  `json:"room_session_id"`
	RoomID               *string                  `json:"room_id"`
	ConversationID       *string                  `json:"conversation_id"`
	ChannelType          string                   `json:"channel_type"`
	ChatType             string                   `json:"chat_type"`
	Status               string                   `json:"status"`
	CreatedAt            time.Time                `json:"created_at"`
	LastActivity         time.Time                `json:"last_activity"`
	Title                string                   `json:"title"`
	MessageCount         int                      `json:"message_count"`
	Options              map[string]any           `json:"options"`
	ContextUsage         *ContextUsageData        `json:"context_usage,omitempty"`
	ExternalIdentity     *ExternalSessionIdentity `json:"external_identity,omitempty"`
	IsActive             bool                     `json:"is_active"`
	ConfigurationVersion int64                    `json:"configuration_version"`
}

// LegacySessionDirectoryIdentity 返回当前已落盘 session 目录的兼容身份。
//
// 历史编码不是单射，因此调用方必须把相同结果视为同一物理安全边界，并继续
// 用 meta.session_key 做精确身份核对。
func LegacySessionDirectoryIdentity(value string) string {
	parsed := ParseSessionKey(value)
	switch parsed.Kind {
	case SessionKeyKindRoom:
		return joinLegacySessionPathSegments("room", escapeLegacySessionPathAtom(parsed.ConversationID))
	case SessionKeyKindAgent:
		switch strings.TrimSpace(parsed.ChatType) {
		case "dm":
			parts := []string{"dm"}
			if channel := escapeLegacySessionPathAtom(parsed.Channel); channel != "" {
				parts = append(parts, channel)
			}
			if accountID := escapeLegacySessionPathAtom(parsed.AccountID); accountID != "" {
				parts = append(parts, "acct", accountID)
			}
			if ref := escapeLegacySessionPathAtom(parsed.Ref); ref != "" {
				parts = append(parts, ref)
			}
			if threadID := escapeLegacySessionPathAtom(parsed.ThreadID); threadID != "" {
				parts = append(parts, "topic", threadID)
			}
			if generation := escapeLegacySessionPathAtom(parsed.Generation); generation != "" {
				parts = append(parts, "gen", generation)
			}
			return joinLegacySessionPathSegments(parts...)
		case "group":
			parts := []string{"room"}
			if channel := strings.TrimSpace(parsed.Channel); channel != "" && channel != SessionChannelWebSocketSegment {
				parts = append(parts, escapeLegacySessionPathAtom(channel))
			}
			if accountID := escapeLegacySessionPathAtom(parsed.AccountID); accountID != "" {
				parts = append(parts, "acct", accountID)
			}
			if ref := escapeLegacySessionPathAtom(parsed.Ref); ref != "" {
				parts = append(parts, ref)
			}
			if threadID := escapeLegacySessionPathAtom(parsed.ThreadID); threadID != "" {
				parts = append(parts, "topic", threadID)
			}
			if generation := escapeLegacySessionPathAtom(parsed.Generation); generation != "" {
				parts = append(parts, "gen", generation)
			}
			return joinLegacySessionPathSegments(parts...)
		default:
			return joinLegacySessionPathSegments(
				"session",
				escapeLegacySessionPathAtom(parsed.Channel),
				escapeLegacySessionPathAtom(parsed.AccountID),
				escapeLegacySessionPathAtom(parsed.Ref),
				escapeLegacySessionPathAtom(parsed.ThreadID),
				escapeLegacySessionPathAtom(parsed.Generation),
			)
		}
	default:
		return joinLegacySessionPathSegments("session", escapeLegacySessionPathAtom(value))
	}
}

func joinLegacySessionPathSegments(parts ...string) string {
	filtered := make([]string, 0, len(parts))
	for _, part := range parts {
		part = strings.Trim(part, "-")
		if part != "" {
			filtered = append(filtered, part)
		}
	}
	return strings.Join(filtered, "-")
}

func escapeLegacySessionPathAtom(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	var builder strings.Builder
	for _, character := range value {
		isLetter := character >= 'a' && character <= 'z'
		isUpper := character >= 'A' && character <= 'Z'
		isDigit := character >= '0' && character <= '9'
		switch {
		case isLetter || isUpper || isDigit:
			builder.WriteRune(character)
		case character == '-' || character == '_' || character == '.':
			builder.WriteRune(character)
		default:
			builder.WriteString("_")
			builder.WriteString(strconv.FormatInt(int64(character), 16))
		}
	}
	return strings.Trim(builder.String(), "-")
}

const optionTranscriptSessionIDs = "transcript_session_ids"

// MergeTranscriptSessionIDs 合并并规范化 transcript lineage。
func MergeTranscriptSessionIDs(groups ...[]string) []string {
	seen := make(map[string]struct{})
	result := make([]string, 0)
	for _, group := range groups {
		for _, sessionID := range group {
			sessionID = strings.ToLower(strings.TrimSpace(sessionID))
			if sessionID == "" {
				continue
			}
			if _, exists := seen[sessionID]; exists {
				continue
			}
			seen[sessionID] = struct{}{}
			result = append(result, sessionID)
		}
	}
	return result
}

// SessionTranscriptIDs 返回 lineage 与当前 SDK session id 的完整并集。
func SessionTranscriptIDs(session Session) []string {
	current := ""
	if session.SessionID != nil {
		current = *session.SessionID
	}
	return MergeTranscriptSessionIDs(
		session.TranscriptSessionIDs,
		TranscriptSessionIDsFromOptions(session.Options),
		[]string{current},
	)
}

// RoomSessionTranscriptIDs 返回 Room session lineage 与当前 SDK session id 的完整并集。
func RoomSessionTranscriptIDs(session SessionRecord) []string {
	return MergeTranscriptSessionIDs(
		session.TranscriptSessionIDs,
		TranscriptSessionIDsFromOptions(session.Options),
		[]string{session.SDKSessionID},
	)
}

// RoomSessionCleanupTranscriptIDs 返回 Room Session 删除时应回收的读 lineage 与仅清理引用。
func RoomSessionCleanupTranscriptIDs(session SessionRecord) []string {
	return MergeTranscriptSessionIDs(
		RoomSessionTranscriptIDs(session),
		RetainedTranscriptSessionIDsFromOptions(session.Options),
	)
}

// TranscriptSessionIDsFromOptions 从现有 Session 元数据读取 transcript lineage。
func TranscriptSessionIDsFromOptions(options map[string]any) []string {
	if len(options) == 0 {
		return nil
	}
	return MergeTranscriptSessionIDs(sessionOptionStringSlice(options[optionTranscriptSessionIDs]))
}

// WithTranscriptSessionIDs 把 transcript lineage 写回现有 Session options。
func WithTranscriptSessionIDs(options map[string]any, groups ...[]string) map[string]any {
	result := make(map[string]any, len(options)+1)
	for key, value := range options {
		result[key] = value
	}
	groups = append([][]string{TranscriptSessionIDsFromOptions(options)}, groups...)
	lineage := MergeTranscriptSessionIDs(groups...)
	if len(lineage) == 0 {
		delete(result, optionTranscriptSessionIDs)
	} else {
		result[optionTranscriptSessionIDs] = lineage
	}
	return result
}

// RetainedTranscriptSessionIDsFromOptions 读取不参与历史投影的 transcript 清理所有权。
func RetainedTranscriptSessionIDsFromOptions(options map[string]any) []string {
	if len(options) == 0 {
		return nil
	}
	return MergeTranscriptSessionIDs(
		sessionOptionStringSlice(options[OptionRuntimeRetainedTranscriptSessionIDs]),
	)
}

// WithRetainedTranscriptSessionIDs 追加不参与历史投影的 transcript 清理所有权。
func WithRetainedTranscriptSessionIDs(options map[string]any, groups ...[]string) map[string]any {
	result := make(map[string]any, len(options)+1)
	for key, value := range options {
		result[key] = value
	}
	groups = append([][]string{RetainedTranscriptSessionIDsFromOptions(options)}, groups...)
	retained := MergeTranscriptSessionIDs(groups...)
	if len(retained) == 0 {
		delete(result, OptionRuntimeRetainedTranscriptSessionIDs)
	} else {
		result[OptionRuntimeRetainedTranscriptSessionIDs] = retained
	}
	return result
}
