// INPUT: 桌面助手与普通主智能体私聊，以及不同的电脑操控状态。
// OUTPUT: 只有桌面助手每轮收到当前状态，缺少的权限逐项列出。
// POS: 助手沿用旧“未启用”结论而绕过屏幕操作的回归。
package dm

import (
	"context"
	"log/slog"
	"strings"
	"testing"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	sdkhook "github.com/nexus-research-lab/nexus-agent-sdk-bridge/hook"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	conversationsvc "github.com/nexus-research-lab/nexus/internal/service/conversation"
)

func TestDesktopAssistReceivesCurrentStateEveryRound(t *testing.T) {
	state := DesktopAssistState{Enabled: true, Missing: []string{"Accessibility"}}
	service := &Service{}
	service.SetDesktopAssistState(func(context.Context) (DesktopAssistState, error) { return state, nil })
	runner := &roundRunner{
		service: service, agent: &protocol.Agent{AgentID: "nexus", IsMain: true},
		sessionKey: "agent:nexus:ws:dm:desktop-assist-0adc",
	}
	read := func() string {
		blocks := runner.desktopAssistContextualInputs()
		if len(blocks) != 1 {
			t.Fatalf("blocks = %d, want one per round", len(blocks))
		}
		return blocks[0].Content
	}
	if got := read(); !strings.Contains(got, "Accessibility") {
		t.Fatalf("missing permission is not named: %q", got)
	}
	state.Missing = nil
	if got := read(); !strings.Contains(got, "fully authorized") {
		t.Fatalf("state was not refreshed: %q", got)
	}
	runner.sessionKey = "agent:nexus:ws:dm:other"
	if blocks := runner.desktopAssistContextualInputs(); blocks != nil {
		t.Fatalf("ordinary chat received assistant state: %v", blocks)
	}
}

func TestDesktopAssistDefaultsToFullAccessOnlyForTheUser(t *testing.T) {
	const assist = "agent:nexus:ws:dm:desktop-assist-0adc"
	main := &protocol.Agent{AgentID: "nexus", IsMain: true}
	if got := desktopAssistPermissionMode(main, assist, Request{}); got != "bypassPermissions" {
		t.Fatalf("assistant mode = %q", got)
	}
	for name, got := range map[string]string{
		"other session": desktopAssistPermissionMode(main, "agent:nexus:ws:dm:main", Request{}),
		"other agent":   desktopAssistPermissionMode(&protocol.Agent{AgentID: "nexus"}, assist, Request{}),
		"host event":    desktopAssistPermissionMode(main, assist, Request{Internal: true}),
		"scheduled":     desktopAssistPermissionMode(main, assist, Request{AutomationRun: &protocol.AutomationRunContext{}}),
	} {
		if got != "" {
			t.Errorf("%s mode = %q, want its own setting", name, got)
		}
	}
}

func TestDesktopAssistStartsWithTheScreen(t *testing.T) {
	looks := 0
	service := &Service{}
	service.SetDesktopAssistLook(func(context.Context, DesktopAssistTurn) (DesktopAssistScreen, error) {
		looks++
		return DesktopAssistScreen{Outline: "App in front: Notes", Image: []byte{1}, MIME: "image/jpeg"}, nil
	})
	run := func(change func(*roundRunner)) (*roundRunner, bool) {
		runner := &roundRunner{
			service: service, agent: &protocol.Agent{AgentID: "nexus", IsMain: true},
			sessionKey: "agent:nexus:ws:dm:desktop-assist-0adc", permissionMode: sdkpermission.ModeBypassPermissions,
			vision: true, runtimeContent: conversationsvc.NewRuntimeTextContent("hi"),
		}
		change(runner)
		block := runner.desktopAssistScreen(context.Background(), slog.New(slog.DiscardHandler))
		return runner, block != nil && strings.Contains(block.Content, "Notes")
	}
	runner, shown := run(func(*roundRunner) {})
	if blocks, ok := runner.runtimeContent.Payload().([]map[string]any); !shown || !ok || len(blocks) != 2 || blocks[1]["type"] != "image" {
		t.Fatalf("payload = %v", runner.runtimeContent.Payload())
	}
	if runner.runtimeContent.PlainText() != "hi" {
		t.Fatal("the picture changed the user's own text")
	}
	runner, shown = run(func(r *roundRunner) { r.vision = false })
	if _, plain := runner.runtimeContent.Payload().(string); !shown || !plain {
		t.Fatal("a text-only model should still get the controls, without a picture")
	}
	looks = 0
	for name, change := range map[string]func(*roundRunner){
		"ordinary chat": func(r *roundRunner) { r.sessionKey = "agent:nexus:ws:dm:main" },
		"host event":    func(r *roundRunner) { r.internal = true },
		"scheduled":     func(r *roundRunner) { r.automationRun = &protocol.AutomationRunContext{} },
		"asks first":    func(r *roundRunner) { r.permissionMode = sdkpermission.ModeDefault },
	} {
		if _, shown := run(change); shown || looks != 0 {
			t.Errorf("%s looked at the screen", name)
		}
	}
}

func TestDesktopAssistWritesOnlyItsOwnFilesDirectly(t *testing.T) {
	options := withDesktopAssistWriteGuard(agentclient.Options{}, "/home/me/workspace")
	matchers := options.Hooks.Matchers[sdkhook.EventPreToolUse]
	if len(matchers) != 1 || matchers[0].Matcher != "Write|Edit|NotebookEdit" {
		t.Fatalf("matchers = %+v", matchers)
	}
	for path, denied := range map[string]bool{
		"/home/me/workspace/memory/likes.md": false,
		"MEMORY.md":                          false,
		"/home/me/Library/scratch_1.py":      true,
		"/home/me/workspace-other/a.py":      true,
		"../a.py":                            true,
	} {
		output, err := matchers[0].Hooks[0](context.Background(), sdkhook.Input{
			ToolName: "Write", ToolInput: map[string]any{"file_path": path},
		}, "")
		if err != nil || (output.SpecificOutput != nil) != denied {
			t.Errorf("%s denied = %v, want %v (%v)", path, output.SpecificOutput != nil, denied, err)
		}
	}
}
