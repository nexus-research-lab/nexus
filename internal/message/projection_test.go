// projection_test.go 覆盖消息投影、归约、中断原因、权限审核、唤醒、规范 JSON 与密钥脱敏测试。
package message

import (
	"encoding/json"
	"math"
	"math/rand/v2"
	"reflect"
	"testing"

	sdkprotocol "github.com/nexus-research-lab/nexus-agent-sdk-bridge/protocol"

	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func TestProcessorPreservesResultPermissionDenials(t *testing.T) {
	processor := NewProcessor(MessageContext{
		SessionKey: "agent:nexus:ws:dm:test",
		AgentID:    "nexus",
		RoundID:    "round-denied",
		ParentID:   "round-denied",
	}, "sdk-session-denied")

	output := processor.Process(sdkprotocol.ReceivedMessage{
		Type: sdkprotocol.MessageTypeResult,
		UUID: "result-denied",
		Result: &sdkprotocol.ResultMessage{
			Subtype: "success",
			Result:  "无法完成搜索：WebSearch 未被允许",
			PermissionDenials: []sdkprotocol.PermissionDenial{{
				ToolName:  "WebSearch",
				ToolUseID: "tool-1",
				ToolInput: map[string]any{"query": "AI news"},
			}},
		},
	})
	if len(output.DurableMessages) != 1 {
		t.Fatalf("result durable 消息数量不正确: %+v", output.DurableMessages)
	}
	denials, ok := output.DurableMessages[0]["permission_denials"].([]map[string]any)
	if !ok || len(denials) != 1 {
		t.Fatalf("permission_denials 未保留: %+v", output.DurableMessages[0])
	}
	if denials[0]["tool_name"] != "WebSearch" || denials[0]["tool_use_id"] != "tool-1" {
		t.Fatalf("permission_denials 内容不正确: %+v", denials)
	}
	input, ok := denials[0]["tool_input"].(map[string]any)
	if !ok || input["query"] != "AI news" {
		t.Fatalf("permission_denials.tool_input 未保留: %+v", denials)
	}
}

func TestProcessorNormalizesHookStoppedResultError(t *testing.T) {
	processor := NewProcessor(MessageContext{RoundID: "round-hook-stopped"}, "")
	output := processor.Process(sdkprotocol.ReceivedMessage{
		Type: sdkprotocol.MessageTypeResult,
		Result: &sdkprotocol.ResultMessage{
			Subtype:    "error_hook_stopped",
			IsError:    true,
			StopReason: "hook_stopped",
			Errors:     []string{"Tool execution stopped by hook"},
		},
	})
	if output.ResultSubtype != "error" || output.TerminalStatus != "error" {
		t.Fatalf("hook stopped terminal = (%q, %q), want error", output.ResultSubtype, output.TerminalStatus)
	}
	result := output.DurableMessages[0]
	if result["runtime_subtype"] != "error_hook_stopped" {
		t.Fatalf("runtime subtype 未保留: %+v", result)
	}
	errors, ok := result["errors"].([]string)
	if !ok || len(errors) != 1 || errors[0] != hookStoppedDisplayText {
		t.Fatalf("hook stopped 错误未使用友好文案: %+v", result)
	}
	if result["result"] != hookStoppedDisplayText {
		t.Fatalf("hook stopped 应以 result 正文说明终止原因: %+v", result)
	}
	projected := ProjectResultMessage(nil, result)
	if projected == nil || ExtractAssistantDisplayText(projected) != hookStoppedDisplayText {
		t.Fatalf("hook stopped result 未投影为 assistant 正文: %+v", projected)
	}
}

func TestRoundResultClosesProcessOnlyAssistant(t *testing.T) {
	for _, block := range []map[string]any{
		{"type": "thinking", "thinking": "Checking the workspace"},
		{"type": "tool_use", "id": "tool-1", "name": "Bash", "input": map[string]any{"command": "pwd"}},
	} {
		for _, outcome := range []struct {
			subtype, stopReason string
		}{
			{"success", "end_turn"},
			{"interrupted", "cancelled"},
			{"error", "error"},
		} {
			t.Run(block["type"].(string)+"/"+outcome.subtype, func(t *testing.T) {
				assistant := protocol.Message{
					"role": "assistant", "round_id": "round-1", "message_id": "assistant-1",
					"content": []map[string]any{block},
				}
				result := protocol.Message{
					"role": "result", "round_id": "round-1", "message_id": "result-1",
					"subtype": outcome.subtype, "is_error": outcome.subtype == "error",
				}

				history := MergeHistoryResultSummaries([]protocol.Message{assistant, result})
				if len(history) != 1 {
					t.Fatalf("history should attach the result to the existing message: %v", history)
				}
				for _, projection := range []struct {
					name string
					row  protocol.Message
				}{
					{"live", ProjectResultMessage(assistant, result)},
					{"history", history[0]},
				} {
					row := projection.row
					if row["message_id"] != assistant["message_id"] || row["is_complete"] != true || row["stop_reason"] != outcome.stopReason {
						t.Errorf("%s projection did not close the original message: %v", projection.name, row)
					}
					if !reflect.DeepEqual(row["content"], assistant["content"]) {
						t.Errorf("%s projection did not preserve process content: %v", projection.name, row["content"])
					}
					summary, _ := row["result_summary"].(map[string]any)
					if summary["subtype"] != outcome.subtype || summary["message_id"] != result["message_id"] {
						t.Errorf("%s projection lost the round outcome: %v", projection.name, summary)
					}
				}
			})
		}
	}
}

// TestPermissionReviewProjection 保证结构化审批事件生成独立审计消息。
func TestPermissionReviewProjection(t *testing.T) {
	p := &Processor{}
	message := sdkprotocol.SystemMessage{Subtype: "permission_review", Data: map[string]any{"tool_use_id": "tool-1", "review": map[string]any{"status": "approved", "risk": "low", "authorization": "high", "rationale": "已授权"}}}
	result := p.projectPermissionReviewSystemMessage(message)
	if result == nil || (*result)["content"] != "已自动批准：已授权" {
		t.Fatalf("message=%v", result)
	}
	for status, want := range map[string]string{
		"needs_approval": "需要你批准：原因",
		"denied":         "已自动拦截：原因",
		"unavailable":    "审核未完成，已拦截：原因",
		"future_status":  "自动审核：原因",
	} {
		message.Data["review"] = map[string]any{"status": status, "rationale": "原因"}
		if result := p.projectPermissionReviewSystemMessage(message); result == nil || (*result)["content"] != want {
			t.Fatalf("status=%s message=%v", status, result)
		}
	}
	if got := p.projectPermissionReviewSystemMessage(sdkprotocol.SystemMessage{Subtype: "permission_review"}); got != nil {
		t.Fatal("malformed review became a message")
	}
}

func TestIsRuntimeTurnStartOnlyMatchesTopLevelInit(t *testing.T) {
	parent := "toolu_parent"
	cases := []struct {
		name    string
		message sdkprotocol.ReceivedMessage
		want    bool
	}{
		{"top-level init", sdkprotocol.ReceivedMessage{Type: sdkprotocol.MessageTypeSystem, Subtype: "init"}, true},
		{"decoded init", sdkprotocol.ReceivedMessage{Type: sdkprotocol.MessageTypeSystem, System: &sdkprotocol.SystemMessage{Subtype: "init"}}, true},
		{"child init", sdkprotocol.ReceivedMessage{Type: sdkprotocol.MessageTypeSystem, Subtype: "init", ParentToolUseID: &parent}, false},
		{"task notification", sdkprotocol.ReceivedMessage{Type: sdkprotocol.MessageTypeSystem, Subtype: "task_notification"}, false},
		{"assistant", sdkprotocol.ReceivedMessage{Type: sdkprotocol.MessageTypeAssistant}, false},
	}
	for _, tc := range cases {
		if got := IsRuntimeTurnStart(tc.message); got != tc.want {
			t.Fatalf("%s: IsRuntimeTurnStart = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func roundTripJSON(t *testing.T, value any) any {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return decodeRawJSON(encoded)
}

func TestCanonicalJSONValueMatchesRoundTrip(t *testing.T) {
	cases := []any{
		nil, true, "text <&>  ", float64(1.5), int(7), int64(1<<53 + 1), int32(-3),
		map[string]any(nil), []any(nil), []map[string]any(nil), []string(nil),
		map[string]any{"a": []any{1, "x", nil, map[string]any{"b": false}}, "c": []map[string]any{{"d": 2.25}, nil}},
		[]string{"a", "b"},
	}
	random := rand.New(rand.NewPCG(3, 4))
	var build func(depth int) any
	build = func(depth int) any {
		switch kind := random.IntN(8); {
		case depth > 3 || kind < 3:
			return []any{"s", float64(random.IntN(100)) / 8, int64(random.Int64()), true, nil}[random.IntN(5)]
		case kind < 5:
			value := map[string]any{}
			for i := range random.IntN(4) {
				value[string(rune('a'+i))] = build(depth + 1)
			}
			return value
		case kind < 7:
			value := []any{}
			for range random.IntN(4) {
				value = append(value, build(depth+1))
			}
			return value
		default:
			return []map[string]any{{"k": build(depth + 1)}}
		}
	}
	for range 300 {
		cases = append(cases, build(0))
	}
	for _, value := range cases {
		got, ok := canonicalJSONValue(value)
		if !ok {
			t.Fatalf("%#v unexpectedly rejected", value)
		}
		if want := roundTripJSON(t, value); !reflect.DeepEqual(got, want) {
			t.Fatalf("%#v: got %#v want %#v", value, got, want)
		}
	}
	for _, value := range []any{"bad\xff", map[string]any{"\xff": 1}, math.NaN(), math.Inf(1), float32(0.1), []string{"\xc3"}, struct{}{}} {
		if _, ok := canonicalJSONValue(value); ok {
			t.Fatalf("%#v must fall back to the encoding round trip", value)
		}
	}
}
