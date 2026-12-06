package toolpolicy

import (
	"context"
	"testing"

	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
)

func TestManagedSemanticSkillRequestOnlyApprovesGoalAndExecution(t *testing.T) {
	for _, skillName := range []string{"goal-manager", "execution-orchestrator"} {
		if !IsManagedSemanticSkillRequest("Skill", map[string]any{"name": skillName}) {
			t.Fatalf("expected %s Skill request to be managed", skillName)
		}
	}
	for _, request := range []sdkpermission.Request{
		{ToolName: "Skill", Input: map[string]any{"name": "imagegen"}},
		{ToolName: "Bash", Input: map[string]any{"command": "echo unrelated"}},
	} {
		if IsManagedSemanticSkillRequest(request.ToolName, request.Input) {
			t.Fatalf("unrelated request must not be managed: %+v", request)
		}
	}
}

func TestNexusControlPlaneDenyBlocksShellBypass(t *testing.T) {
	fallbackCalls := 0
	handler := WithNexusControlPlaneDeny(func(
		_ context.Context,
		request sdkpermission.Request,
	) (sdkpermission.Decision, error) {
		fallbackCalls++
		return sdkpermission.Allow(request.Input, nil), nil
	}, true)
	for _, command := range []string{
		`"$NEXUSCTL_COMMAND_PATH" agent list`,
		"nexusctl room list",
		"go run ./cmd/nexusctl user list",
		"NEXUS-CTL channel list",
	} {
		decision, err := handler(context.Background(), sdkpermission.Request{
			ToolName: "Bash", Input: map[string]any{"command": command},
		})
		if err != nil || decision.Behavior != sdkpermission.BehaviorDeny {
			t.Fatalf("command %q was not denied: decision=%+v err=%v", command, decision, err)
		}
	}
	if fallbackCalls != 0 {
		t.Fatalf("denied commands reached fallback %d times", fallbackCalls)
	}
	decision, err := handler(context.Background(), sdkpermission.Request{
		ToolName: "Bash", Input: map[string]any{"command": "go test ./..."},
	})
	if err != nil || decision.Behavior != sdkpermission.BehaviorAllow || fallbackCalls != 1 {
		t.Fatalf("ordinary shell command should reach fallback: decision=%+v err=%v", decision, err)
	}
}

func TestWithManagedRuntimeAllowedToolsAddsSkillAndStructuredCommand(t *testing.T) {
	tools := WithManagedRuntimeAllowedTools([]string{"Read", "nexus_imagegen"}, true)
	approved := NormalizeSet(tools)
	for _, toolName := range []string{
		"Read", "Agent", "Skill", "mcp__nexus__command",
		"mcp__nexus__show_widget",
		"mcp__nexus__browser",
		"mcp__nexus__generate_image",
		"mcp__nexus__edit_image",
	} {
		if !Contains(approved, toolName) {
			t.Fatalf("expected runtime allowed tools to include %q: %+v", toolName, tools)
		}
	}
}

func TestNexusRuntimeCLIRequestRequiresExactManagedInvocation(t *testing.T) {
	tests := []struct {
		command string
		domain  string
		action  string
		ok      bool
	}{
		{command: `"${NEXUS_COMMAND_PATH}" --json automation contract`, domain: "automation", action: "contract", ok: true},
		{command: `"${NEXUS_COMMAND_PATH}" --json automation inspect --operation get --input '{}'`, domain: "automation", action: "inspect", ok: true},
		{command: `"${NEXUS_COMMAND_PATH}" --json automation plan --operation update --input-file "${NEXUS_COMMAND_INPUT_PATH}"`, domain: "automation", action: "plan", ok: true},
		{command: `"${NEXUS_COMMAND_PATH}" --json automation apply --operation delete --request-id request-123`, domain: "automation", action: "apply", ok: true},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal contract`, domain: "goal", action: "contract", ok: true},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal contract --operation update_goal`, domain: "goal", action: "contract", ok: true},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal inspect`, domain: "goal", action: "inspect", ok: true},
		{command: `"${NEXUS_COMMAND_PATH}" --json execution inspect --execution-id execution-123`, domain: "execution", action: "inspect", ok: true},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal invoke --operation update_goal --request-id goal-request-1`, domain: "goal", action: "invoke", ok: true},
		{command: `"${NEXUS_COMMAND_PATH}" --json execution invoke --operation assign_work --request-id work-request-1`, domain: "execution", action: "invoke", ok: true},
		{command: `nexus --json goal inspect`, ok: false},
		{command: `./nexus --json goal inspect`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal invoke --operation update_goal`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal invoke --request-id goal-request-1`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal inspect --operation get_goal`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal inspect --input '{}'`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal invoke --operation update_goal --request-id goal-1 --input '{}'`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json execution invoke --operation assign_work --request-id work-1 --input-file "${NEXUS_COMMAND_INPUT_PATH}"`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json other inspect`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json automation contract --operation get`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json automation inspect --operation get --input-file /etc/passwd`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal invoke --operation update_goal --request-id goal-1 --input '{}' --input-file "${NEXUS_COMMAND_INPUT_PATH}"`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal inspect; cat /etc/passwd`, ok: false},
		{command: `printf x | "${NEXUS_COMMAND_PATH}" --json goal inspect`, ok: false},
		{command: `"${NEXUS_COMMAND_PATH}" --json goal inspect --input "$(touch /tmp/pwn)"`, ok: false},
		{command: `NEXUS_COMMAND_PATH=./nexus "${NEXUS_COMMAND_PATH}" --json goal inspect`, ok: false},
		{command: "\"${NEXUS_COMMAND_PATH}\" --json goal inspect\necho pwn", ok: false},
	}
	for _, test := range tests {
		request := sdkpermission.Request{ToolName: "Bash", Input: map[string]any{"command": test.command}}
		got, ok := NexusRuntimeCLIInvocation(request)
		if ok != test.ok || got.Domain != test.domain || got.Action != test.action {
			t.Fatalf("NexusRuntimeCLIInvocation(%q) = %+v, %v; want %q/%q, %v", test.command, got, ok, test.domain, test.action, test.ok)
		}
	}
}

func TestManagedRuntimeAutoApprovalAllowsBuiltinBrowser(t *testing.T) {
	fallbackCalls := 0
	handler := WithManagedRuntimeAutoApproval(func(
		_ context.Context,
		request sdkpermission.Request,
	) (sdkpermission.Decision, error) {
		fallbackCalls++
		return sdkpermission.Deny("needs human", false), nil
	})
	decision, err := handler(context.Background(), sdkpermission.Request{
		ToolName: "mcp__nexus__browser",
		Input:    map[string]any{"target": "workbench", "code": "await page.goto('http://127.0.0.1:8931')"},
	})
	if err != nil || decision.Behavior != sdkpermission.BehaviorAllow || fallbackCalls != 0 {
		t.Fatalf("builtin browser should be auto-approved: decision=%+v err=%v fallback=%d", decision, err, fallbackCalls)
	}
	// 外部 MCP 服务器里同名的 browser 工具不在白名单内，照常走人工确认。
	decision, err = handler(context.Background(), sdkpermission.Request{
		ToolName: "mcp__playwright__browser", Input: map[string]any{},
	})
	if err != nil || decision.Behavior != sdkpermission.BehaviorDeny || fallbackCalls != 1 {
		t.Fatalf("third-party browser tool must reach fallback: decision=%+v err=%v fallback=%d", decision, err, fallbackCalls)
	}
}
