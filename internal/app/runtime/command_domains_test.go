package runtime

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"strings"
	"testing"

	sdkmcp "github.com/nexus-research-lab/nexus-agent-sdk-bridge/mcp"
	"github.com/nexus-research-lab/nexus/internal/config"
	"github.com/nexus-research-lab/nexus/internal/infra/authctx"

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
	actor := command.Actor{OwnerUserID: "owner", MainAgentSession: true, SessionKey: "agent:nexus:ws:dm:main"}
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

	// 桌面助手：操作电脑走 act 工具，不能把工作分派出去。
	assistActor := actor
	assistActor.SessionKey = "agent:nexus:ws:dm:desktop-assist-0adc"
	assist := commandDomainScopeFor(context.Background(), scopeOnlyThreads{}, assistActor, nexusmcp.RoundContext{})
	if err := assist.admit(command.DomainAutomation, command.DomainAutomation); err != nil {
		t.Fatalf("assist admit(automation) = %v", err)
	}
	for _, denied := range []string{command.DomainComputer, command.DomainThread, command.DomainSubagent, command.DomainFollowUp} {
		if err := assist.admit(denied, denied); err == nil || strings.Contains(err.Error(), "start_thread") {
			t.Fatalf("assist admit(%s) = %v, want a denial that keeps the work here", denied, err)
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

type recordingThreads struct {
	threadcommand.Service
	started []string
}

func (s *recordingThreads) CommandScopeOf(context.Context, string, string) (*threadsvc.CommandScope, error) {
	return &threadsvc.CommandScope{OwnerUserID: "owner", Scope: protocol.MainThreadScope()}, nil
}

func (s *recordingThreads) Start(_ context.Context, _ string, _ protocol.ThreadScope, input threadsvc.StartInput) (protocol.ThreadView, error) {
	s.started = append(s.started, input.Title)
	return protocol.ThreadView{ThreadID: "thread-1", Title: input.Title}, nil
}

// TestMainWindowThreadToolsStayMountedAcrossRoundSources 主窗口的工具面只由会话拓扑决定（permission-runtime-spec §6）：
// 用户输入、宿主事件（线程回报、定时任务）与未认证的输入看到同一份 schema，工具面指纹不随来源变化，runtime 不会因此 fork；
// 可信与否只在调用时鉴权，未认证的输入 fail closed。
func TestMainWindowThreadToolsStayMountedAcrossRoundSources(t *testing.T) {
	const sessionKey = "agent:nexus:ws:dm:main"
	agent := &protocol.Agent{AgentID: "nexus", OwnerUserID: "owner", IsMain: true}
	threads := &recordingThreads{}
	build := NewServerBuilder(config.Config{}, slog.New(slog.NewTextHandler(io.Discard, nil)),
		stubRuntimeAgentResolver{record: agent}, nil, nil, nil, nil, nil, nil, threads, nil)

	call := func(t *testing.T, source string, trusted bool, method string, params map[string]any) map[string]any {
		t.Helper()
		roundID := "round-" + source
		ctx := runtimectx.WithRuntimeRoundLease(context.Background(), sessionKey, roundID)
		if trusted {
			ctx = authctx.WithPrincipal(ctx, &authctx.Principal{UserID: "owner", Role: authctx.RoleOwner})
		}
		servers, err := build(ctx, nexusmcp.RoundContext{
			SessionKey: sessionKey, RoundID: roundID, SourceContextType: source, SourceContextID: agent.AgentID,
			CommandReceipts: nexusmcp.NewCommandReceiptState(),
			CommandContext:  runtimectx.RuntimeCommandContext{Agent: agent},
		})
		if err != nil {
			t.Fatalf("%s: 构建 MCP server 失败: %v", source, err)
		}
		server, ok := servers[nexusMCPServerName].(sdkmcp.SDKServerConfig)
		if !ok {
			t.Fatalf("%s: 缺少 nexus MCP server: %+v", source, servers)
		}
		response, err := server.Instance.HandleMessage(ctx, map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
		if err != nil {
			t.Fatalf("%s: %s 失败: %v", source, method, err)
		}
		result, _ := response["result"].(map[string]any)
		return result
	}
	toolNames := func(result map[string]any) []string {
		var names []string
		tools, _ := result["tools"].([]any)
		for _, tool := range tools {
			if entry, ok := tool.(map[string]any); ok {
				names = append(names, fmt.Sprint(entry["name"]))
			}
		}
		if len(names) == 0 {
			if typed, ok := result["tools"].([]map[string]any); ok {
				for _, entry := range typed {
					names = append(names, fmt.Sprint(entry["name"]))
				}
			}
		}
		slices.Sort(names)
		return names
	}

	cases := []struct {
		source  string
		trusted bool
		allowed bool
	}{
		{source: "agent", trusted: true, allowed: true},
		{source: "agent_inbox", allowed: true},
		{source: "agent_untrusted", allowed: false},
	}
	var baseline string
	for _, tc := range cases {
		listed := call(t, tc.source, tc.trusted, "tools/list", map[string]any{})
		names := toolNames(listed)
		if !slices.Contains(names, "start_thread") || !slices.Contains(names, "message_thread") {
			t.Fatalf("%s: 主窗口应始终挂载线程工具: %v", tc.source, names)
		}
		encoded, _ := json.Marshal(listed)
		if baseline == "" {
			baseline = string(encoded)
		} else if string(encoded) != baseline {
			t.Fatalf("%s: 工具 schema 随本轮来源变化:\n%s\nwant\n%s", tc.source, encoded, baseline)
		}

		before := len(threads.started)
		result := call(t, tc.source, tc.trusted, "tools/call", map[string]any{
			"name":      "start_thread",
			"arguments": map[string]any{"title": "画鹈鹕", "task": "写一个 SVG 动画"},
		})
		started := len(threads.started) > before
		if started != tc.allowed || (result["isError"] == true) == tc.allowed {
			t.Fatalf("%s: start_thread allowed=%t started=%t result=%+v", tc.source, tc.allowed, started, result)
		}
	}
}
