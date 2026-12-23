// INPUT: 桌面助手与普通主智能体私聊，以及不同的电脑操控状态。
// OUTPUT: 只有桌面助手每轮收到当前状态，缺少的权限逐项列出。
// POS: 助手沿用旧“未启用”结论而绕过屏幕操作的回归。
package dm

import (
	"context"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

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
	// 走完整启动流程：助手对话同时是常驻会话，守卫曾因此没有挂上。
	f := newMainInboxFixture(t, "desktop-assist-0adc")
	f.send(t, "写一个脚本", "client-1")
	waitForEvent(t, f.sender.events, protocol.EventTypeRoundStatus, "running")
	workspace := f.target(t).agent.WorkspacePath
	matchers := f.factory.OptionAt(0).Hooks.Matchers[sdkhook.EventPreToolUse]
	for path, denied := range map[string]bool{
		filepath.Join(workspace, "memory", "likes.md"): false,
		"MEMORY.md":                   false,
		"/home/me/Library/scratch.py": true,
		workspace + "-other/a.py":     true,
		"../a.py":                     true,
	} {
		got := false
		for _, matcher := range matchers {
			if matcher.Matcher != "Write|Edit|NotebookEdit" {
				continue
			}
			output, err := matcher.Hooks[0](context.Background(), sdkhook.Input{
				ToolName: "Write", ToolInput: map[string]any{"file_path": path},
			}, "")
			got = got || err != nil || output.SpecificOutput != nil
		}
		if got != denied {
			t.Errorf("%s denied = %v, want %v", path, got, denied)
		}
	}
	f.finishRound("desktop-assist-0adc")
}

func TestDesktopAssistNoticesANewInstructionOnce(t *testing.T) {
	f := newMainInboxFixture(t, "desktop-assist-0adc")
	f.client.runningInput = true
	f.send(t, "打开备忘录", "client-1")
	waitForEvent(t, f.sender.events, protocol.EventTypeRoundStatus, "running")
	redirected := f.service.redirectedDuring(f.sessionKey)
	if redirected() {
		t.Fatal("the instruction that started the round is not a redirect")
	}
	f.send(t, "标题改成新年快乐", "client-2")
	f.waitRunningInputs(t, 1)
	if !redirected() || redirected() {
		t.Fatal("a new instruction must be reported exactly once")
	}
	f.finishRound("desktop-assist-0adc")
}
