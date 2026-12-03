// INPUT: 一段会话的历史消息、最多条数与最多字符数。
// OUTPUT: 只含用户可见的用户 / Agent 正文、按时间顺序、保留最近部分的纯文本对话摘录。
// POS: 宿主后台模型（Echo 判断、项目目标草拟）读取对话的唯一摘录口径；不含工具过程与隐藏消息。
package message

import (
	"strings"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

// RecentVisibleTranscript 从末尾向前取最多 limit 条可见正文，超出 maxRunes 时保留最近部分。
func RecentVisibleTranscript(messages []protocol.Message, limit int, maxRunes int) string {
	lines := make([]string, 0, limit)
	for index := len(messages) - 1; index >= 0 && len(lines) < limit; index-- {
		message := messages[index]
		role := protocol.MessageRole(message)
		if role != "user" && role != "assistant" || message["hidden_from_user"] == true {
			continue
		}
		content := visibleText(message)
		if content == "" {
			continue
		}
		label := "用户"
		if role == "assistant" {
			label = "Agent"
		}
		lines = append(lines, label+"："+content)
	}
	for left, right := 0, len(lines)-1; left < right; left, right = left+1, right-1 {
		lines[left], lines[right] = lines[right], lines[left]
	}
	value := strings.Join(lines, "\n")
	runes := []rune(value)
	if len(runes) > maxRunes {
		value = string(runes[len(runes)-maxRunes:])
	}
	return value
}

func visibleText(message protocol.Message) string {
	if value, ok := message["content"].(string); ok {
		return strings.TrimSpace(value)
	}
	var parts []string
	appendText := func(block map[string]any) {
		if text, _ := block["text"].(string); strings.TrimSpace(text) != "" {
			parts = append(parts, strings.TrimSpace(text))
		}
	}
	switch content := message["content"].(type) {
	case []map[string]any:
		for _, block := range content {
			appendText(block)
		}
	case []any:
		for _, raw := range content {
			if block, ok := raw.(map[string]any); ok {
				appendText(block)
			}
		}
	}
	return strings.TrimSpace(strings.Join(parts, "\n"))
}
