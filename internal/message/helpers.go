// INPUT: runtime 消息中的动态标量、map 与 block。
// OUTPUT: 消息投影共用的安全归一化值和副本；block 的 input/content 优先直接复用原始 JSON 值。
// POS: message 包内无业务状态的解码辅助层。
package message

import (
	"encoding/json"
	"maps"
	"math"
	"strings"
	"unicode/utf8"

	sdkprotocol "github.com/nexus-research-lab/nexus-agent-sdk-bridge/protocol"
	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
)

const (
	noContentMessage          = "(no content)"
	interruptedToolUseMessage = "[Request interrupted by user for tool use]"
)

func rawString(value any) string {
	typed, ok := value.(string)
	if !ok {
		return ""
	}
	return typed
}

func normalizeInt(value any) int {
	switch typed := value.(type) {
	case int:
		return typed
	case int64:
		return int(typed)
	case float64:
		return int(typed)
	case json.Number:
		result, err := typed.Int64()
		if err == nil {
			return int(result)
		}
		return 0
	default:
		return 0
	}
}

func normalizeInt64Value(value any) (int64, bool) {
	switch typed := value.(type) {
	case int:
		return int64(typed), true
	case int32:
		return int64(typed), true
	case int64:
		return typed, true
	case float32:
		return int64(typed), true
	case float64:
		return int64(typed), true
	case json.Number:
		result, err := typed.Int64()
		return result, err == nil
	default:
		return 0, false
	}
}

func emptyToNil(value string) any {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return nil
	}
	return trimmed
}

func cloneMap(source map[string]any) map[string]any {
	if len(source) == 0 {
		return nil
	}
	return maps.Clone(source)
}

func cloneMapOrEmpty(source map[string]any) map[string]any {
	result := make(map[string]any, len(source))
	maps.Copy(result, source)
	return result
}

func cloneBlockSlice(blocks []map[string]any) []map[string]any {
	if len(blocks) == 0 {
		return nil
	}
	result := make([]map[string]any, 0, len(blocks))
	for _, block := range blocks {
		result = append(result, cloneMap(block))
	}
	return result
}

func nilIfEmptyMap(source map[string]any) any {
	if len(source) == 0 {
		return nil
	}
	return cloneMap(source)
}

func decodeRawJSON(raw json.RawMessage) any {
	if len(raw) == 0 {
		return nil
	}
	var result any
	if err := json.Unmarshal(raw, &result); err != nil {
		// 保留原始 JSON 解析错误，供管道下游（如 PermissionHandler）
		// 检测并拒绝执行，把错误原因反馈给大模型。
		rawStr := strings.TrimSpace(string(raw))
		input := map[string]any{
			"_nexus_parse_error": err.Error(),
		}
		if rawStr != "" {
			input["_nexus_raw_input"] = rawStr
		}
		return input
	}
	return result
}

// decodeBlockJSONField 返回与 decodeRawJSON(encoded) 相同的值。SDK 的 encoded 字段由原始
// payload[key] 序列化而来；原始值本身是 JSON 形状时直接规范化复制，免去大型工具输出
// 的一次序列化与反序列化往返，其余情况仍走原路径。
func decodeBlockJSONField(block sdkprotocol.ContentBlock, key string, encoded json.RawMessage) any {
	if raw, exists := block.RawPayload()[key]; exists {
		if value, ok := canonicalJSONValue(raw); ok {
			return value
		}
	}
	return decodeRawJSON(encoded)
}

// toolResultContentValue 返回与 decodeRawJSON(block.ContentJSON()) 相同的值。bridge 的 Content
// 已是解码值时直接规范化复制；手工构造的 json.RawMessage 等其余形态仍走编码再解码。
func toolResultContentValue(block sdkprotocol.ToolResultBlock) any {
	if value, ok := canonicalJSONValue(block.Content); ok {
		return value
	}
	return decodeRawJSON(block.ContentJSON())
}

// canonicalJSONValue 深拷贝 value，并得到与 json.Unmarshal(json.Marshal(value)) 相同的结果；
// 遇到编码会改写内容（非法 UTF-8、非有限数、float32）或未知类型时返回 false。
func canonicalJSONValue(value any) (any, bool) {
	switch typed := value.(type) {
	case nil, bool:
		return typed, true
	case string:
		return typed, utf8.ValidString(typed)
	case float64:
		return typed, !math.IsNaN(typed) && !math.IsInf(typed, 0)
	case int:
		return float64(typed), true
	case int64:
		return float64(typed), true
	case int32:
		return float64(typed), true
	case map[string]any:
		if typed == nil {
			return nil, true
		}
		result := make(map[string]any, len(typed))
		for key, item := range typed {
			if !utf8.ValidString(key) {
				return nil, false
			}
			cloned, ok := canonicalJSONValue(item)
			if !ok {
				return nil, false
			}
			result[key] = cloned
		}
		return result, true
	case []any:
		if typed == nil {
			return nil, true
		}
		result := make([]any, len(typed))
		for index, item := range typed {
			cloned, ok := canonicalJSONValue(item)
			if !ok {
				return nil, false
			}
			result[index] = cloned
		}
		return result, true
	case []map[string]any:
		if typed == nil {
			return nil, true
		}
		result := make([]any, len(typed))
		for index, item := range typed {
			if item == nil {
				result[index] = nil
				continue
			}
			cloned, ok := canonicalJSONValue(item)
			if !ok {
				return nil, false
			}
			result[index] = cloned
		}
		return result, true
	case []string:
		if typed == nil {
			return nil, true
		}
		result := make([]any, len(typed))
		for index, item := range typed {
			if !utf8.ValidString(item) {
				return nil, false
			}
			result[index] = item
		}
		return result, true
	default:
		return nil, false
	}
}

func firstNonNilMap(values ...map[string]any) map[string]any {
	for _, value := range values {
		if len(value) > 0 {
			return cloneMap(value)
		}
	}
	return nil
}

func normalizeContentBlocks(blocks []sdkprotocol.ContentBlock) []map[string]any {
	result := make([]map[string]any, 0, len(blocks))
	for _, block := range blocks {
		payload := cloneMapOrEmpty(block.RawPayload())
		sourceType := string(block.Type())
		payload["type"] = normalizeBlockType(sourceType)
		if normalizedType := textutil.AnyString(payload["type"]); sourceType != normalizedType {
			payload["source_type"] = sourceType
		}
		mergeNormalizedBlockPayload(payload, block)
		unwrapProxyToolCall(payload)
		result = append(result, payload)
	}
	return result
}

// hasPublicAssistantContent 对齐 Claude Code 的 SDK 输出门控：空 assistant
// 与内部占位文本不进入宿主消息流，非文本块和多块消息仍视为有效内容。
func hasPublicAssistantContent(blocks []map[string]any) bool {
	if len(blocks) == 0 {
		return false
	}
	if len(blocks) > 1 {
		return true
	}
	block := blocks[0]
	if textutil.AnyString(block["type"]) != "text" {
		return true
	}
	text := strings.TrimSpace(rawString(block["text"]))
	return text != "" && text != noContentMessage && text != interruptedToolUseMessage
}

func normalizeContentBlock(raw any) map[string]any {
	payload, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	result := maps.Clone(payload)
	if value := textutil.AnyString(result["type"]); value != "" {
		result["type"] = normalizeBlockType(value)
		if result["type"] != value {
			result["source_type"] = value
		}
	}
	unwrapProxyToolCall(result)
	return result
}

func normalizeBlockType(blockType string) string {
	switch blockType {
	case "server_tool_use", "mcp_tool_use":
		return "tool_use"
	case "server_tool_result",
		"web_search_tool_result",
		"web_fetch_tool_result",
		"code_execution_tool_result",
		"bash_code_execution_tool_result",
		"text_editor_code_execution_tool_result",
		"tool_search_tool_result",
		"mcp_tool_result":
		return "tool_result"
	default:
		return blockType
	}
}

func mergeNormalizedBlockPayload(payload map[string]any, block sdkprotocol.ContentBlock) {
	switch normalizeBlockType(string(block.Type())) {
	case "text":
		if value, ok := sdkprotocol.AsTextBlock(block); ok {
			payload["text"] = value.Text
		}
	case "thinking":
		if value, ok := sdkprotocol.AsThinkingBlock(block); ok {
			payload["thinking"] = value.Thinking
			payload["signature"] = emptyToNil(value.Signature)
		}
	case "image":
		if value, ok := sdkprotocol.AsImageBlock(block); ok {
			payload["data"] = value.Data
			payload["mime_type"] = emptyToNil(value.MIMEType)
		}
	case "tool_use":
		if value, ok := sdkprotocol.AsToolUseBlock(block); ok {
			payload["id"] = value.ID
			payload["name"] = value.Name
			payload["input"] = firstNonNilMap(mapValue(decodeBlockJSONField(block, "input", value.Input)), map[string]any{})
		}
	case "tool_result":
		if value, ok := sdkprotocol.AsToolResultBlock(block); ok {
			payload["tool_use_id"] = value.ToolUseID
			payload["content"] = toolResultContentValue(value)
			payload["is_error"] = value.IsError
			if value.ErrorCode != "" {
				payload["error_code"] = value.ErrorCode
			}
			payload["mime_type"] = emptyToNil(value.MimeType)
		}
	}
}
