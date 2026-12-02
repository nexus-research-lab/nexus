package browser

import (
	"context"
	"strings"
	"testing"

	browsersvc "github.com/nexus-research-lab/nexus/internal/service/browser"
	"github.com/nexus-research-lab/nexus/internal/service/browsercode"
	workbenchsvc "github.com/nexus-research-lab/nexus/internal/service/workbenchbrowser"
)

var workbenchScope = workbenchsvc.Scope{OwnerUserID: "owner", AgentID: "agent", RoomID: "room"}

func connectWorkbench(service *workbenchsvc.Service) *[]map[string]any {
	var commands []map[string]any
	var hostID uint64
	hostID, _ = service.Attach("owner", func(_ context.Context, payload any) error {
		command := payload.(map[string]any)
		commands = append(commands, command)
		result := map[string]any{"url": "https://example.com/", "title": "Example"}
		message := ""
		if command["op"] == "evaluate" {
			// 页面运行时不可用：动作后的自动 state 失败也不能让导航本身失败。
			message = "evaluate unavailable in test"
		}
		go service.Resolve(hostID, command["id"].(string), result, message)
		return nil
	})
	return &commands
}

func desktopContext(workbench *workbenchsvc.Service) Context {
	return Context{
		Runtime: browsercode.NewManager(), Extension: browsersvc.NewService(), Workbench: workbench,
		SessionKey: "session", RoundID: "round", WorkbenchScope: workbenchScope,
	}
}

func resultText(t *testing.T, content []map[string]any) string {
	t.Helper()
	text, _ := content[0]["text"].(string)
	return text
}

func TestWorkbenchIsDefaultTargetOnDesktop(t *testing.T) {
	workbench := workbenchsvc.NewService()
	commands := connectWorkbench(workbench)
	tools := BuildTools(desktopContext(workbench))
	if len(tools) != 1 {
		t.Fatalf("expected one browser tool, got %d", len(tools))
	}
	tool := tools[0]
	for _, want := range []string{"省略时用 workbench", "当前：已连接", "不要自行改用另一个后端", "chrome(action, params)", "state()"} {
		if !strings.Contains(tool.Description, want) {
			t.Fatalf("description lacks %q: %s", want, tool.Description)
		}
	}
	properties := tool.InputSchema["properties"].(map[string]any)
	if enum := properties["target"].(map[string]any)["enum"].([]string); len(enum) != 2 || enum[0] != TargetWorkbench {
		t.Fatalf("unexpected target enum: %v", enum)
	}
	if _, ok := properties["code"]; !ok {
		t.Fatal("schema lacks code")
	}

	result, err := tool.Handler(context.Background(), map[string]any{"code": "goto('example.com')"})
	if err != nil || result.IsError {
		t.Fatalf("goto failed: %+v %v", result, err)
	}
	if text := resultText(t, result.Content); !strings.HasPrefix(text, "[ok] goto -> https://example.com/") {
		t.Fatalf("unexpected output: %q", text)
	}
	if (*commands)[0]["op"] != "navigate" || (*commands)[0]["params"].(map[string]any)["url"] != "https://example.com" {
		t.Fatalf("expected workbench navigate, got %v", *commands)
	}
}

func TestVariablesPersistPerTarget(t *testing.T) {
	workbench := workbenchsvc.NewService()
	connectWorkbench(workbench)
	tool := BuildTools(desktopContext(workbench))[0]
	if result, _ := tool.Handler(context.Background(), map[string]any{"code": "const seen = 41"}); result.IsError {
		t.Fatalf("declare failed: %+v", result)
	}
	result, _ := tool.Handler(context.Background(), map[string]any{"code": "seen + 1"})
	if text := resultText(t, result.Content); text != "42" {
		t.Fatalf("variable not kept: %q", text)
	}
	result, _ = tool.Handler(context.Background(), map[string]any{"code": "typeof seen", "target": "extension"})
	if text := resultText(t, result.Content); text != "undefined" {
		t.Fatalf("targets must not share variables: %q", text)
	}
}

func TestExplicitExtensionTargetNeverFallsBack(t *testing.T) {
	workbench := workbenchsvc.NewService()
	commands := connectWorkbench(workbench)
	tool := BuildTools(desktopContext(workbench))[0]
	result, _ := tool.Handler(context.Background(), map[string]any{
		"code": "goto('https://example.com')", "target": "extension",
	})
	if !result.IsError || len(*commands) != 0 {
		t.Fatalf("extension failure must not reach workbench: %+v commands=%v", result, *commands)
	}
	result, _ = tool.Handler(context.Background(), map[string]any{"code": "1", "target": "nope"})
	if !result.IsError {
		t.Fatal("unknown target accepted")
	}
}

func TestDisconnectedWorkbenchIsDescribed(t *testing.T) {
	tool := BuildTools(desktopContext(workbenchsvc.NewService()))[0]
	if !strings.Contains(tool.Description, "未连接") {
		t.Fatalf("disconnected workbench must be described: %s", tool.Description)
	}
	result, _ := tool.Handler(context.Background(), map[string]any{"code": "goto('https://example.com')"})
	if !result.IsError || !strings.Contains(resultText(t, result.Content), "桌面 App") {
		t.Fatalf("expected host unavailable error: %+v", result)
	}
}

func TestExtensionOnlyDeploymentKeepsExtensionDefault(t *testing.T) {
	tools := BuildTools(Context{
		Runtime: browsercode.NewManager(), Extension: browsersvc.NewService(), SessionKey: "session", RoundID: "round",
	})
	if len(tools) != 1 || !strings.Contains(tools[0].Description, "省略时用 extension") {
		t.Fatalf("extension-only tool: %+v", tools)
	}
	if strings.Contains(tools[0].Description, "不要自行改用另一个后端") {
		t.Fatal("single-backend description should not mention switching")
	}
	if tools := BuildTools(Context{Runtime: browsercode.NewManager()}); tools != nil {
		t.Fatalf("no backend must mount no tool, got %d", len(tools))
	}
}

func TestDescribeProfilesListsMultipleChromeProfiles(t *testing.T) {
	if got := describeProfiles(map[string]any{}); !strings.Contains(got, "未连接") {
		t.Fatalf("disconnected = %q", got)
	}
	got := describeProfiles(map[string]any{"profiles": []map[string]any{{"label": "工作"}, {"label": "个人"}}})
	if !strings.Contains(got, "2 个 Chrome 配置：工作（用户最近在用）、个人") || !strings.Contains(got, "use_profile") {
		t.Fatalf("profiles = %q", got)
	}
}

func TestRenderAttachmentsAsImageOrResource(t *testing.T) {
	got := render(browsercode.Result{Text: "ok", Attachments: []browsercode.Attachment{
		{Data: "PNG", MimeType: "image/png"},
		{Data: "PDF", MimeType: "application/pdf", Name: "报告 1.pdf"},
	}})
	if len(got.Content) != 3 || got.Content[1]["type"] != "image" || got.Content[2]["type"] != "resource" {
		t.Fatalf("content = %#v", got.Content)
	}
	resource := got.Content[2]["resource"].(map[string]any)
	if resource["blob"] != "PDF" || !strings.HasPrefix(resource["uri"].(string), "nexus://browser/file/") {
		t.Fatalf("resource = %#v", resource)
	}
}
