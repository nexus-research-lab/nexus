package message

import (
	"encoding/json"
	"reflect"
	"testing"

	sdkprotocol "github.com/nexus-research-lab/nexus-agent-sdk-bridge/protocol"
)

func durableToolUseBlock(t *testing.T, output Output, id string) map[string]any {
	t.Helper()
	encoded, err := json.Marshal(output.DurableMessages)
	if err != nil {
		t.Fatal(err)
	}
	var rows []map[string]any
	if err := json.Unmarshal(encoded, &rows); err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		blocks, _ := row["content"].([]any)
		for _, raw := range blocks {
			block, _ := raw.(map[string]any)
			if block["type"] == "tool_use" && block["id"] == id {
				return block
			}
		}
	}
	t.Fatalf("durable messages %s have no tool_use %s", encoded, id)
	return nil
}

func TestProcessorUnwrapsProxyToolCallInDurableAssistant(t *testing.T) {
	for _, test := range []struct {
		name      string
		input     string
		wantName  string
		wantInput map[string]any
	}{
		{"object arguments", `{"tool_name":"mcp__github__create_issue","arguments":{"title":"bug"}}`,
			"mcp__github__create_issue", map[string]any{"title": "bug"}},
		{"stringified arguments", `{"tool_name":"mcp__github__create_issue","arguments":"{\"title\":\"bug\"}"}`,
			"mcp__github__create_issue", map[string]any{"title": "bug"}},
		{"missing tool name keeps CallTool", `{"arguments":{"title":"bug"}}`,
			"CallTool", map[string]any{"arguments": map[string]any{"title": "bug"}}},
	} {
		t.Run(test.name, func(t *testing.T) {
			processor := NewProcessor(MessageContext{RoundID: "round-proxy-call"}, "")
			output := processor.Process(sdkprotocol.ReceivedMessage{
				Type: sdkprotocol.MessageTypeAssistant,
				Assistant: &sdkprotocol.AssistantMessage{Message: sdkprotocol.ConversationEnvelope{Content: []sdkprotocol.ContentBlock{
					sdkprotocol.ToolUseBlock{ID: "call-1", Name: "CallTool", Input: json.RawMessage(test.input)},
				}}},
			})
			block := durableToolUseBlock(t, output, "call-1")
			if block["name"] != test.wantName || !reflect.DeepEqual(block["input"], test.wantInput) {
				t.Fatalf("tool_use = %s %#v, want %s %#v", block["name"], block["input"], test.wantName, test.wantInput)
			}
			wantSource := test.wantName != "CallTool"
			if (block["source_name"] == "CallTool") != wantSource {
				t.Fatalf("source_name = %#v, want CallTool marker %t", block["source_name"], wantSource)
			}
		})
	}
}

func TestProcessorStreamsProxyToolCallAsTargetTool(t *testing.T) {
	processor := NewProcessor(MessageContext{RoundID: "round-proxy-stream"}, "")
	stream := func(event map[string]any) map[string]any {
		output := processor.Process(sdkprotocol.ReceivedMessage{Type: sdkprotocol.MessageTypeStreamEvent, Stream: &sdkprotocol.StreamEvent{Event: event}})
		if len(output.StreamEvents) == 0 {
			return nil
		}
		block, _ := output.StreamEvents[0].Data["content_block"].(map[string]any)
		return block
	}
	stream(map[string]any{"type": "message_start", "message": map[string]any{"id": "assistant-proxy"}})
	start := stream(map[string]any{"type": "content_block_start", "index": 0, "content_block": map[string]any{
		"type": "tool_use", "id": "call-1", "name": "CallTool", "input": map[string]any{},
	}})
	if start["name"] != "CallTool" {
		t.Fatalf("start block name = %v, want CallTool until tool_name streams in", start["name"])
	}
	delta := func(partial string) map[string]any {
		return stream(map[string]any{"type": "content_block_delta", "index": 0,
			"delta": map[string]any{"type": "input_json_delta", "partial_json": partial}})
	}
	if block := delta(`{"tool_name":"mcp__github__cre`); block["name"] != "CallTool" {
		t.Fatalf("half-streamed tool_name renamed block to %v", block["name"])
	}
	if block := delta(`ate_issue","arguments":{"ti`); block["name"] != "mcp__github__create_issue" || !reflect.DeepEqual(block["input"], map[string]any{}) {
		t.Fatalf("block after tool_name closed = %v %#v, want target name and empty input", block["name"], block["input"])
	}
	final := delta(`tle":"bug"}}`)
	if final["name"] != "mcp__github__create_issue" || !reflect.DeepEqual(final["input"], map[string]any{"title": "bug"}) {
		t.Fatalf("final block = %v %#v, want unwrapped arguments", final["name"], final["input"])
	}
}
