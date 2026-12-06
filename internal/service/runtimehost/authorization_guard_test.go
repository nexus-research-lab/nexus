package runtimehost

import (
	"context"
	"testing"

	agentclient "github.com/nexus-research-lab/nexus-agent-sdk-bridge/client"
	sdkhook "github.com/nexus-research-lab/nexus-agent-sdk-bridge/hook"
	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	"github.com/nexus-research-lab/nexus/internal/service/toolpolicy"
)

// TestAuthorizationStartsAlwaysAskTheUser 锁定授权类调用经 PreToolUse ask 交给本人：auto 模型审核不能代答，
// 只读的 status 与其他工具不受影响，hook 只挂在两个授权工具上。
func TestAuthorizationStartsAlwaysAskTheUser(t *testing.T) {
	options := runtimectx.WithPreToolUseGuardFor(agentclient.Options{}, toolpolicy.HumanOnlyToolMatcher, humanOnlyAuthorizationGuard)
	matchers := options.Hooks.Matchers[sdkhook.EventPreToolUse]
	if len(matchers) != 1 || matchers[0].Matcher != toolpolicy.HumanOnlyToolMatcher {
		t.Fatalf("guard must be scoped to the authorization tools: %+v", matchers)
	}
	call := func(tool string, input map[string]any) sdkhook.Output {
		output, err := humanOnlyAuthorizationGuard(context.Background(), sdkhook.Input{ToolName: tool, ToolInput: input}, "")
		if err != nil {
			t.Fatal(err)
		}
		return output
	}
	start := call("mcp__nexus__connector_authorization", map[string]any{"action": "start", "connector_id": "gmail"})
	if start.SpecificOutput == nil || start.SpecificOutput.PermissionDecision != sdkpermission.BehaviorAsk {
		t.Fatalf("connector start must ask the user: %+v", start)
	}
	for _, tc := range []struct {
		tool  string
		input map[string]any
	}{
		{"mcp__nexus__connector_authorization", map[string]any{"action": "status"}},
		{"mcp__nexus__browser", map[string]any{"code": "1"}},
	} {
		if output := call(tc.tool, tc.input); output.SpecificOutput != nil {
			t.Fatalf("%s %v must pass through: %+v", tc.tool, tc.input, output)
		}
	}
}
