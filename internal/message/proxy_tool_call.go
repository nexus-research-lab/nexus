package message

import (
	"encoding/json"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/infra/textutil"
)

// proxyToolCallName 是 nxs proxy_call 模式下调用延迟工具的代理入口。模型输出
// CallTool{tool_name, arguments}，runtime 执行的是 tool_name 指向的真实工具，
// 权限请求和 hook 也只出现真实工具名；这里把展示投影对齐到同一个真实工具，
// 卡片、图标、todo/任务等按工具名分派的逻辑无需认识 CallTool。
const proxyToolCallName = "CallTool"

// proxyToolCallSourceNameField 记录块原本的 tool_use 名，流式增量据此继续按 CallTool 形状解析输入。
const proxyToolCallSourceNameField = "source_name"

func isProxyToolCallBlock(block map[string]any) bool {
	if textutil.AnyString(block["type"]) != "tool_use" {
		return false
	}
	return strings.TrimSpace(textutil.AnyString(block["name"])) == proxyToolCallName ||
		textutil.AnyString(block[proxyToolCallSourceNameField]) == proxyToolCallName
}

// unwrapProxyToolCall 把完整的 CallTool 块原地改写为真实工具；tool_use id 不变，结果仍按 id 配对。
// tool_name 缺失或不是字符串时保留 CallTool，原样展示模型的错误调用。
func unwrapProxyToolCall(block map[string]any) {
	if !isProxyToolCallBlock(block) || textutil.AnyString(block[proxyToolCallSourceNameField]) == proxyToolCallName {
		return
	}
	input, _ := block["input"].(map[string]any)
	target := strings.TrimSpace(textutil.AnyString(input["tool_name"]))
	if target == "" || target == proxyToolCallName {
		return
	}
	block[proxyToolCallSourceNameField] = proxyToolCallName
	block["name"] = target
	block["input"] = proxyToolCallArguments(input["arguments"])
}

// applyProxyToolCallInput 处理 CallTool 的流式输入：tool_name 闭合后先换名，arguments 在整段 JSON 完整后再落定。
func applyProxyToolCallInput(block map[string]any, partial string) {
	if target, ok := partialJSONStringField(partial, "tool_name", false); ok && strings.TrimSpace(target) != "" &&
		strings.TrimSpace(target) != proxyToolCallName {
		block[proxyToolCallSourceNameField] = proxyToolCallName
		block["name"] = strings.TrimSpace(target)
	}
	callInput := map[string]any{}
	if strings.TrimSpace(partial) != "" && json.Unmarshal([]byte(partial), &callInput) == nil {
		if textutil.AnyString(block[proxyToolCallSourceNameField]) == proxyToolCallName {
			block["input"] = proxyToolCallArguments(callInput["arguments"])
		} else {
			block["input"] = callInput
		}
		return
	}
	if block["input"] == nil {
		block["input"] = map[string]any{}
	}
}

// proxyToolCallArguments 与 SDK 解包保持一致：对象原样使用，字符串化的 JSON 对象还原一次，其余视为空对象。
func proxyToolCallArguments(value any) map[string]any {
	switch typed := value.(type) {
	case map[string]any:
		return cloneMapOrEmpty(typed)
	case string:
		decoded := map[string]any{}
		if json.Unmarshal([]byte(strings.TrimSpace(typed)), &decoded) == nil {
			return decoded
		}
	}
	return map[string]any{}
}
