package runtime

import (
	"testing"

	sdkpermission "github.com/nexus-research-lab/nexus-agent-sdk-bridge/permission"
	"github.com/nexus-research-lab/nexus/internal/mcp/command"
	"github.com/nexus-research-lab/nexus/internal/protocol"
)

func TestComputerUsePreauthorizationIsLimitedToTheUsersAssistant(t *testing.T) {
	actor := func(change func(*command.Actor)) command.Actor {
		value := command.Actor{SessionKey: "agent:nexus:ws:dm:desktop-assist-0adc", IsMainAgent: true}
		value.Round.CommandContext.PermissionMode = sdkpermission.ModeBypassPermissions
		change(&value)
		return value
	}
	if !computerUsePreauthorized(actor(func(*command.Actor) {})) {
		t.Fatal("assistant still asks for each app")
	}
	for name, change := range map[string]func(*command.Actor){
		"ordinary chat with full access": func(a *command.Actor) { a.SessionKey = "agent:nexus:ws:dm:main" },
		"untrusted round":                func(a *command.Actor) { a.IsMainAgent = false },
		"user chose auto":                func(a *command.Actor) { a.Round.CommandContext.PermissionMode = sdkpermission.ModeAuto },
		"scheduled task": func(a *command.Actor) {
			a.Round.CommandContext.AutomationRun = &protocol.AutomationRunContext{}
		},
	} {
		if computerUsePreauthorized(actor(change)) {
			t.Errorf("%s skipped confirmation", name)
		}
	}
}
