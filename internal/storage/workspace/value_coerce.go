package workspace

import (
	"encoding/json"
	"errors"
	"os"
	"strconv"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func intFromAny(value any) int {
	switch typed := value.(type) {
	case float64:
		return int(typed)
	case float32:
		return int(typed)
	case int:
		return typed
	case int64:
		return int(typed)
	case json.Number:
		parsed, _ := typed.Int64()
		return int(parsed)
	case string:
		parsed, _ := strconv.Atoi(strings.TrimSpace(typed))
		return parsed
	default:
		return 0
	}
}

func stringFromAny(value any) string {
	switch typed := value.(type) {
	case string:
		return strings.TrimSpace(typed)
	case json.Number:
		return typed.String()
	default:
		return ""
	}
}

func stringPointer(value string) *string {
	copyValue := value
	return &copyValue
}

func boolValueAny(value any) bool {
	typed, ok := value.(bool)
	return ok && typed
}

func stringMapFromAny(value any) map[string]string {
	typed, ok := value.(map[string]any)
	if !ok || len(typed) == 0 {
		return nil
	}
	result := make(map[string]string, len(typed))
	for key, rawValue := range typed {
		if trimmedKey := strings.TrimSpace(key); trimmedKey != "" {
			result[trimmedKey] = stringFromAny(rawValue)
		}
	}
	if len(result) == 0 {
		return nil
	}
	return result
}

// RoomConversationArtifactsExist 判断 Room conversation 的共享持久化目录是否存在。
//
// 目录即证据：即使目录内只有附件、directed message 或未完整写入的历史，
// 维护命令也必须把该 conversation 视为已经使用，不能自动删除。
func (s *SessionFileStore) RoomConversationArtifactsExist(ownerUserID string, conversationID string) (bool, error) {
	root, err := s.openRoomRoot(ownerUserID, false)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer root.Close()

	if _, err = root.Lstat(encodeConversationDirName(conversationID)); errors.Is(err, os.ErrNotExist) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	return true, nil
}

// SessionArtifactsExist 判断指定 Agent session 的持久化目录是否存在。
//
// 不只检查 meta.json；overlay 或 input queue 可以先于 meta 出现。
func (s *SessionFileStore) SessionArtifactsExist(workspacePath string, sessionKey string) (bool, error) {
	home, err := s.home(workspacePath, sessionKey)
	if err != nil {
		return false, err
	}
	root, err := s.openWorkspaceRoot(home.root, false)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer root.Close()

	sessionsRoot, err := root.OpenRootNoSymlink(home.sessions)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer sessionsRoot.Close()

	if _, err = sessionsRoot.Lstat(home.name); errors.Is(err, os.ErrNotExist) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	return true, nil
}

// HasCanonicalUserInput 判断 Room 共享历史是否包含用户输入。
//
// Room 用户输入本身就是 inline overlay；assistant transcript ref 不可能提供
// 用户输入，因此无需解析 transcript，也不会触发 transcript cache 写入。
func (s *RoomHistoryStore) HasCanonicalUserInput(ownerUserID string, conversationID string) (bool, error) {
	rows, err := s.files.readRoomJSONL(
		ownerUserID,
		s.paths.RoomConversationOverlayPath(ownerUserID, conversationID),
	)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	for _, row := range rows {
		if stringFromAny(row[overlayKindField]) == overlayKindTranscriptRef {
			continue
		}
		if protocol.MessageRole(protocol.Message(row)) == "user" &&
			!boolFromAny(row["hidden_from_user"]) &&
			!boolFromAny(row["is_synthetic"]) {
			return true, nil
		}
	}
	return false, nil
}

// HasCanonicalUserInput 判断 Agent session overlay 是否包含真实、可见的用户输入。
//
// DM 的用户输入由 round marker 持久化。internal/synthetic marker 不代表用户
// 开始了会话；兼容旧 overlay 时也接受直接持久化的 user message。
func (s *AgentHistoryStore) HasCanonicalUserInput(workspacePath string, sessionKey string) (bool, error) {
	state, err := s.readOverlayHistoryState(workspacePath, sessionKey)
	if err != nil {
		return false, err
	}
	for _, marker := range state.RoundMarkers {
		if !marker.HiddenFromUser && !marker.Synthetic {
			return true, nil
		}
	}
	for _, message := range state.MessageRows {
		if protocol.MessageRole(message) == "user" &&
			!boolFromAny(message["hidden_from_user"]) &&
			!boolFromAny(message["is_synthetic"]) {
			return true, nil
		}
	}
	return false, nil
}
