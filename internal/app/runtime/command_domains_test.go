package runtime

import (
	"context"
	"slices"
	"strings"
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

	// 前厅：不开 Goal / Execution / 子智能体，越界时提示用 start_thread 交给后台任务。
	for name, threads := range map[string]threadcommand.Service{
		"main window":         mainWindow,
		"project coordinator": projectCoordinator,
	} {
		scope := commandDomainScopeFor(context.Background(), threads, actor, nexusmcp.RoundContext{})
		got := scope.allowed()
		if scope != coordinatorCommandScope || slices.Contains(got, command.DomainGoal) ||
			slices.Contains(got, command.DomainExecution) || slices.Contains(got, command.DomainSubagent) {
			t.Fatalf("%s domains = %v, want coordinator domains", name, got)
		}
		for _, denied := range []string{command.DomainGoal, command.DomainExecution, command.DomainSubagent} {
			err := scope.admit(denied, denied)
			if err == nil || !strings.Contains(err.Error(), "start_thread") {
				t.Fatalf("%s admit(%s) = %v, want front-desk handoff denial", name, denied, err)
			}
		}
		if err := scope.admit(command.DomainThread, command.DomainThread); err != nil {
			t.Fatalf("%s admit(thread) = %v, want allowed", name, err)
		}
	}

	// 后台线程：保留子智能体，越界时不再提示开线程。
	for name, threads := range map[string]threadcommand.Service{
		"main thread":    mainThread,
		"project thread": projectThread,
	} {
		scope := commandDomainScopeFor(context.Background(), threads, actor, nexusmcp.RoundContext{})
		got := scope.allowed()
		if scope != threadCommandScope || slices.Contains(got, command.DomainGoal) ||
			slices.Contains(got, command.DomainExecution) || !slices.Contains(got, command.DomainSubagent) {
			t.Fatalf("%s domains = %v, want thread domains without goal/execution", name, got)
		}
		if err := scope.admit(command.DomainSubagent, command.DomainSubagent); err != nil {
			t.Fatalf("%s admit(subagent) = %v, want allowed", name, err)
		}
		err := scope.admit(command.DomainGoal, "Goal")
		if err == nil || strings.Contains(err.Error(), "start_thread") || !strings.Contains(err.Error(), "Goal") {
			t.Fatalf("%s admit(goal) = %v, want thread denial naming the requested domain", name, err)
		}
	}

	// 其余 DM 与已绑定 Goal 的续跑轮次不收窄。
	other := commandDomainScopeFor(context.Background(), scopeOnlyThreads{}, actor, nexusmcp.RoundContext{})
	if other != nil || other.allowed() != nil || other.admit(command.DomainGoal, command.DomainGoal) != nil {
		t.Fatalf("other dm scope = %+v, want all domains", other)
	}

	bound := nexusmcp.RoundContext{}
	bound.CommandContext.GoalAuthority = runtimectx.NewGoalAuthorityState("goal-1", 1, "")
	if got := commandDomainScopeFor(context.Background(), mainWindow, actor, bound); got != nil {
		t.Fatalf("goal-bound main window scope = %+v, want all", got)
	}
	if got := commandDomainScopeFor(context.Background(), projectCoordinator, actor, bound); got != nil {
		t.Fatalf("goal-bound project coordinator scope = %+v, want all", got)
	}
}
