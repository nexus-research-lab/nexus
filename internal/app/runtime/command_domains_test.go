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

func TestCommandDomainsNarrowResidentMainAgentSessions(t *testing.T) {
	actor := command.Actor{OwnerUserID: "owner", IsMainAgent: true, SessionKey: "agent:nexus:ws:dm:main"}
	mainWindow := scopeOnlyThreads{scope: &threadsvc.CommandScope{Scope: protocol.MainThreadScope()}}
	projectCoordinator := scopeOnlyThreads{scope: &threadsvc.CommandScope{Scope: protocol.ProjectThreadScope("project-1")}}
	mainThread := scopeOnlyThreads{scope: &threadsvc.CommandScope{Scope: protocol.MainThreadScope(), ThreadID: "thread-1"}}
	projectThread := scopeOnlyThreads{scope: &threadsvc.CommandScope{Scope: protocol.ProjectThreadScope("project-1"), ThreadID: "thread-2"}}

	for name, threads := range map[string]threadcommand.Service{
		"main window":         mainWindow,
		"project coordinator": projectCoordinator,
	} {
		got := commandDomainsFor(context.Background(), threads, actor, nexusmcp.RoundContext{})
		if !slices.Equal(got, coordinatorCommandDomains) || slices.Contains(got, command.DomainGoal) ||
			slices.Contains(got, command.DomainExecution) || slices.Contains(got, command.DomainSubagent) {
			t.Fatalf("%s domains = %v, want coordinator domains", name, got)
		}
	}

	for name, threads := range map[string]threadcommand.Service{
		"main thread":    mainThread,
		"project thread": projectThread,
	} {
		got := commandDomainsFor(context.Background(), threads, actor, nexusmcp.RoundContext{})
		if !slices.Equal(got, threadCommandDomains) || slices.Contains(got, command.DomainGoal) ||
			slices.Contains(got, command.DomainExecution) || !slices.Contains(got, command.DomainSubagent) {
			t.Fatalf("%s domains = %v, want thread domains without goal/execution", name, got)
		}
	}

	if got := commandDomainsFor(context.Background(), scopeOnlyThreads{}, actor, nexusmcp.RoundContext{}); got != nil {
		t.Fatalf("other dm domains = %v, want all", got)
	}

	bound := nexusmcp.RoundContext{}
	bound.CommandContext.GoalAuthority = runtimectx.NewGoalAuthorityState("goal-1", 1, "")
	if got := commandDomainsFor(context.Background(), mainWindow, actor, bound); got != nil {
		t.Fatalf("goal-bound main window domains = %v, want all", got)
	}
	if got := commandDomainsFor(context.Background(), projectCoordinator, actor, bound); got != nil {
		t.Fatalf("goal-bound project coordinator domains = %v, want all", got)
	}
}
