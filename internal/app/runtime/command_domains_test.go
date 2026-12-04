package runtime

import (
	"context"
	"slices"
	"testing"

	nexusmcp "github.com/nexus-research-lab/nexus/internal/mcp"
	"github.com/nexus-research-lab/nexus/internal/mcp/command"
	threadcommand "github.com/nexus-research-lab/nexus/internal/mcp/command/thread"
	"github.com/nexus-research-lab/nexus/internal/protocol"
	runtimectx "github.com/nexus-research-lab/nexus/internal/runtime"
	threadsvc "github.com/nexus-research-lab/nexus/internal/service/thread"
)

type scopeOnlyThreads struct {
	threadcommand.Service
	scope *threadsvc.CommandScope
}

func (s scopeOnlyThreads) CommandScopeOf(context.Context, string, string) (*threadsvc.CommandScope, error) {
	return s.scope, nil
}

func TestCommandDomainsNarrowOnlyTheMainWindow(t *testing.T) {
	actor := command.Actor{OwnerUserID: "owner", IsMainAgent: true, SessionKey: "agent:nexus:ws:dm:main"}
	mainWindow := scopeOnlyThreads{scope: &threadsvc.CommandScope{Scope: protocol.MainThreadScope()}}

	got := commandDomainsFor(context.Background(), mainWindow, actor, nexusmcp.RoundContext{})
	if !slices.Equal(got, mainWindowCommandDomains) || slices.Contains(got, command.DomainGoal) ||
		slices.Contains(got, command.DomainExecution) || slices.Contains(got, command.DomainSubagent) {
		t.Fatalf("main window domains = %v", got)
	}

	for name, threads := range map[string]threadcommand.Service{
		"main thread":         scopeOnlyThreads{scope: &threadsvc.CommandScope{Scope: protocol.MainThreadScope(), ThreadID: "thread-1"}},
		"project coordinator": scopeOnlyThreads{scope: &threadsvc.CommandScope{Scope: protocol.ProjectThreadScope("project-1")}},
		"other dm":            scopeOnlyThreads{},
	} {
		if got := commandDomainsFor(context.Background(), threads, actor, nexusmcp.RoundContext{}); got != nil {
			t.Fatalf("%s domains = %v, want all", name, got)
		}
	}

	bound := nexusmcp.RoundContext{}
	bound.CommandContext.GoalAuthority = runtimectx.NewGoalAuthorityState("goal-1", 1, "")
	if got := commandDomainsFor(context.Background(), mainWindow, actor, bound); got != nil {
		t.Fatalf("goal-bound main window domains = %v, want all", got)
	}
}
