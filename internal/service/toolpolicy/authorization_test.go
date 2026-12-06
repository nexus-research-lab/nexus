package toolpolicy_test

import (
	"testing"

	"github.com/nexus-research-lab/nexus/internal/mcp/channelauthorization"
	connectorsvc "github.com/nexus-research-lab/nexus/internal/service/connectors"
	"github.com/nexus-research-lab/nexus/internal/service/toolpolicy"
)

func TestRequiresUserConfirmationOnlyForAuthorizationStarts(t *testing.T) {
	// matcher 里的工具名必须与两个授权 MCP 工具在 nexus server 下的真实名字一致。
	for _, name := range []string{
		"mcp__nexus__" + connectorsvc.ConnectorAuthorizationToolName,
		"mcp__nexus__" + channelauthorization.ToolName,
	} {
		if !toolpolicy.RequiresUserConfirmation(name, map[string]any{"action": "start"}) {
			t.Fatalf("%s start must require the user", name)
		}
		if toolpolicy.RequiresUserConfirmation(name, map[string]any{"action": "status"}) {
			t.Fatalf("%s status must not require the user", name)
		}
	}
	if !toolpolicy.RequiresUserConfirmation("mcp__nexus__channel_authorization", map[string]any{"action": "request_verification_code"}) {
		t.Fatal("verification code request must require the user")
	}
	if toolpolicy.RequiresUserConfirmation("mcp__other__connector_authorization", map[string]any{"action": "start"}) {
		t.Fatal("third-party tool with the same leaf name must not match")
	}
}
