package browser

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	browsersvc "github.com/nexus-research-lab/nexus/internal/service/browser"
	workbenchsvc "github.com/nexus-research-lab/nexus/internal/service/workbenchbrowser"
)

var workbenchScope = workbenchsvc.Scope{OwnerUserID: "owner", AgentID: "agent", RoomID: "room"}

func connectWorkbench(service *workbenchsvc.Service) *[]map[string]any {
	var commands []map[string]any
	var hostID uint64
	hostID, _ = service.Attach("owner", func(_ context.Context, payload any) error {
		command := payload.(map[string]any)
		commands = append(commands, command)
		go service.Resolve(hostID, command["id"].(string), map[string]any{"url": "https://example.com", "title": "Example"}, "")
		return nil
	})
	return &commands
}

func TestWorkbenchIsDefaultTargetOnDesktop(t *testing.T) {
	workbench := workbenchsvc.NewService()
	commands := connectWorkbench(workbench)
	tools := BuildTools(Context{
		Extension: browsersvc.NewService(), Workbench: workbench,
		SessionKey: "session", RoundID: "round", WorkbenchScope: workbenchScope,
	})
	if len(tools) != 1 {
		t.Fatalf("expected one browser tool, got %d", len(tools))
	}
	tool := tools[0]
	if !strings.Contains(tool.Description, "省略时用 workbench") || !strings.Contains(tool.Description, "当前：已连接") ||
		!strings.Contains(tool.Description, "不要自行改用另一个后端") {
		t.Fatalf("description lacks backend guidance: %s", tool.Description)
	}
	if !strings.Contains(tool.Description, "workbench 不支持：") || !strings.Contains(tool.Description, "cdp") {
		t.Fatalf("description lacks workbench gaps: %s", tool.Description)
	}
	target := tool.InputSchema["properties"].(map[string]any)["target"].(map[string]any)
	if enum := target["enum"].([]string); len(enum) != 2 || enum[0] != TargetWorkbench {
		t.Fatalf("unexpected target enum: %v", enum)
	}

	result, err := tool.Handler(context.Background(), map[string]any{"action": "navigate", "url": "https://example.com"})
	if err != nil || result.IsError {
		t.Fatalf("navigate failed: %+v %v", result, err)
	}
	if len(*commands) != 1 || (*commands)[0]["op"] != "navigate" {
		t.Fatalf("expected workbench navigate, got %v", *commands)
	}
}

func TestExplicitExtensionTargetNeverFallsBack(t *testing.T) {
	workbench := workbenchsvc.NewService()
	commands := connectWorkbench(workbench)
	tool := BuildTools(Context{
		Extension: browsersvc.NewService(), Workbench: workbench,
		SessionKey: "session", RoundID: "round", WorkbenchScope: workbenchScope,
	})[0]
	result, _ := tool.Handler(context.Background(), map[string]any{
		"action": "navigate", "target": "extension", "url": "https://example.com",
	})
	if !result.IsError || len(*commands) != 0 {
		t.Fatalf("extension failure must not reach workbench: %+v commands=%v", result, *commands)
	}
}

func TestStatusReportsBothBackends(t *testing.T) {
	tool := BuildTools(Context{
		Extension: browsersvc.NewService(), Workbench: workbenchsvc.NewService(),
		SessionKey: "session", RoundID: "round", WorkbenchScope: workbenchScope,
	})[0]
	if !strings.Contains(tool.Description, "未连接") {
		t.Fatalf("disconnected workbench must be described: %s", tool.Description)
	}
	result, err := tool.Handler(context.Background(), map[string]any{"action": "status"})
	if err != nil || result.IsError {
		t.Fatalf("status failed: %+v %v", result, err)
	}
	payload, _ := json.Marshal(result.StructuredContent)
	for _, want := range []string{`"default_target":"workbench"`, `"workbench":{`, `"extension":{`} {
		if !strings.Contains(string(payload), want) {
			t.Fatalf("status %s lacks %s", payload, want)
		}
	}
}

func TestExtensionOnlyDeploymentKeepsExtensionDefault(t *testing.T) {
	tools := BuildTools(Context{Extension: browsersvc.NewService(), SessionKey: "session", RoundID: "round"})
	if len(tools) != 1 || !strings.Contains(tools[0].Description, "省略时用 extension") {
		t.Fatalf("extension-only tool: %+v", tools)
	}
	if strings.Contains(tools[0].Description, "不要自行改用另一个后端") {
		t.Fatal("single-backend description should not mention switching")
	}
	if tools := BuildTools(Context{}); tools != nil {
		t.Fatalf("no backend must mount no tool, got %d", len(tools))
	}
}
