package workbenchbrowser

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

var testScope = Scope{OwnerUserID: "owner", AgentID: "agent-1", RoomID: "room-1"}

// fakeHost 记录收到的指令，并用 respond 同步生成回执。
type fakeHost struct {
	mu       sync.Mutex
	service  *Service
	id       uint64
	commands []map[string]any
	respond  func(command map[string]any) (map[string]any, string)
}

func attachFake(t *testing.T, service *Service, owner string, respond func(map[string]any) (map[string]any, string)) *fakeHost {
	t.Helper()
	host := &fakeHost{service: service, respond: respond}
	host.id, _ = service.Attach(owner, func(_ context.Context, payload any) error {
		command := payload.(map[string]any)
		host.mu.Lock()
		host.commands = append(host.commands, command)
		host.mu.Unlock()
		if host.respond == nil {
			return nil
		}
		result, message := host.respond(command)
		go service.Resolve(host.id, command["id"].(string), result, message)
		return nil
	})
	return host
}

func (h *fakeHost) ops() []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	ops := make([]string, len(h.commands))
	for index, command := range h.commands {
		ops[index] = command["op"].(string)
	}
	return ops
}

func evaluated(value map[string]any) map[string]any {
	encoded, _ := json.Marshal(value)
	return map[string]any{"value": string(encoded)}
}

func TestExecuteWithoutHostFailsClearly(t *testing.T) {
	_, err := NewService().Execute(context.Background(), testScope, "navigate", map[string]any{"url": "https://example.com"})
	if !errors.Is(err, ErrHostUnavailable) {
		t.Fatalf("expected ErrHostUnavailable, got %v", err)
	}
}

func TestUnsupportedActionPointsToExtension(t *testing.T) {
	service := NewService()
	attachFake(t, service, "owner", nil)
	_, err := service.Execute(context.Background(), testScope, "cdp", nil)
	if err == nil || !strings.Contains(err.Error(), "target=extension") {
		t.Fatalf("expected extension hint, got %v", err)
	}
}

func TestCommandCarriesScopeAndRoutesToLatestHost(t *testing.T) {
	service := NewService()
	older := attachFake(t, service, "owner", func(map[string]any) (map[string]any, string) {
		return map[string]any{"from": "older"}, ""
	})
	newer := attachFake(t, service, "owner", func(map[string]any) (map[string]any, string) {
		return map[string]any{"from": "newer"}, ""
	})

	result, err := service.Execute(context.Background(), testScope, "navigate", map[string]any{"url": "https://example.com"})
	if err != nil || result["from"] != "newer" {
		t.Fatalf("expected newer host, got %v %v", result, err)
	}
	command := newer.commands[0]
	if command["room_id"] != "room-1" || command["agent_id"] != "agent-1" || command["op"] != "navigate" {
		t.Fatalf("command lost scope: %v", command)
	}

	service.Detach("owner", newer.id)
	result, err = service.Execute(context.Background(), testScope, "reload", nil)
	if err != nil || result["from"] != "older" || older.ops()[0] != "history" {
		t.Fatalf("expected fallback to older host, got %v %v", result, err)
	}
}

func TestDetachFailsPendingCall(t *testing.T) {
	service := NewService()
	host := attachFake(t, service, "owner", nil)
	done := make(chan error, 1)
	go func() {
		_, err := service.Execute(context.Background(), testScope, "list_tabs", nil)
		done <- err
	}()
	deadline := time.Now().Add(time.Second)
	for len(host.ops()) == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	service.Detach("owner", host.id)
	if err := <-done; !errors.Is(err, ErrHostClosed) {
		t.Fatalf("expected ErrHostClosed, got %v", err)
	}
}

func TestPageActionShipsRuntimeIntoIsolatedWorld(t *testing.T) {
	service := NewService()
	host := attachFake(t, service, "owner", func(command map[string]any) (map[string]any, string) {
		params := command["params"].(map[string]any)
		script := params["script"].(string)
		if params["world"] != "isolated" || !strings.Contains(script, "__nexusAgentRuntime.run(\"click\"") ||
			strings.Contains(script, "\"target\"") {
			return nil, "unexpected script"
		}
		return evaluated(map[string]any{"clicked": true}), ""
	})
	result, err := service.Execute(context.Background(), testScope, "click", map[string]any{
		"action": "click", "target": "workbench", "selector": "@e3",
	})
	if err != nil || result["clicked"] != true {
		t.Fatalf("click failed: %v %v (%v)", result, err, host.commands)
	}
}

func TestRuntimeErrorBecomesToolError(t *testing.T) {
	service := NewService()
	attachFake(t, service, "owner", func(map[string]any) (map[string]any, string) {
		return evaluated(map[string]any{"error": "引用 @e9 已失效，请重新 snapshot"}), ""
	})
	_, err := service.Execute(context.Background(), testScope, "fill", map[string]any{"selector": "@e9", "value": "x"})
	if err == nil || !strings.Contains(err.Error(), "@e9") {
		t.Fatalf("expected runtime error, got %v", err)
	}
}

func TestSnapshotReturnsFullThenDiffThenUnchanged(t *testing.T) {
	service := NewService()
	trees := []string{
		"- @e1 button \"Save\"\n- heading \"Title\"",
		"- @e1 button \"Save\"\n- heading \"Title\"\n- text \"Saved\"",
		"- @e1 button \"Save\"\n- heading \"Title\"\n- text \"Saved\"",
	}
	call := 0
	attachFake(t, service, "owner", func(map[string]any) (map[string]any, string) {
		tree := trees[call]
		call++
		return evaluated(map[string]any{"snapshot": tree, "url": "https://example.com"}), ""
	})
	expect := []string{"full", "diff", "unchanged"}
	for index, want := range expect {
		result, err := service.Execute(context.Background(), testScope, "snapshot", nil)
		if err != nil || result["snapshot_type"] != want {
			t.Fatalf("snapshot %d: want %s, got %v %v", index, want, result["snapshot_type"], err)
		}
		if want == "diff" && result["snapshot"] != "+ - text \"Saved\"" {
			t.Fatalf("unexpected diff: %q", result["snapshot"])
		}
	}
}

func TestBatchReportsFailingStepAndFinalSnapshot(t *testing.T) {
	service := NewService()
	attachFake(t, service, "owner", func(command map[string]any) (map[string]any, string) {
		script, _ := command["params"].(map[string]any)["script"].(string)
		switch {
		case strings.Contains(script, "run(\"fill\""):
			return evaluated(map[string]any{"error": "找不到元素: #missing"}), ""
		case strings.Contains(script, "run(\"snapshot\""):
			return evaluated(map[string]any{"snapshot": "- text \"ok\""}), ""
		}
		return evaluated(map[string]any{"clicked": true}), ""
	})

	result, err := service.Execute(context.Background(), testScope, "batch", map[string]any{
		"actions": []any{map[string]any{"action": "click", "selector": "#a"}},
	})
	if err != nil || result["completed"] != 1 || result["final_snapshot"] == nil {
		t.Fatalf("batch success path: %v %v", result, err)
	}

	_, err = service.Execute(context.Background(), testScope, "batch", map[string]any{
		"actions": []any{
			map[string]any{"action": "click", "selector": "#a"},
			map[string]any{"action": "fill", "selector": "#missing", "value": "x"},
		},
	})
	if err == nil || !strings.Contains(err.Error(), "第 2/2 个动作 fill 失败；前 1 个动作已完成") {
		t.Fatalf("expected step failure, got %v", err)
	}

	_, err = service.Execute(context.Background(), testScope, "batch", map[string]any{
		"actions": []any{map[string]any{"action": "screenshot"}},
	})
	if err == nil || !strings.Contains(err.Error(), "不支持") {
		t.Fatalf("expected non-batchable rejection, got %v", err)
	}
}

func TestWaitForURLPollsHostState(t *testing.T) {
	service := NewService()
	states := []map[string]any{
		{"url": "https://example.com/login", "loading": false},
		{"url": "https://example.com/home", "loading": true},
		{"url": "https://example.com/home", "loading": false},
	}
	call := 0
	attachFake(t, service, "owner", func(map[string]any) (map[string]any, string) {
		state := states[min(call, len(states)-1)]
		call++
		return state, ""
	})
	result, err := service.Execute(context.Background(), testScope, "wait_for_url", map[string]any{
		"url": "*example.com/home", "timeout_ms": float64(5000),
	})
	if err != nil || result["url"] != "https://example.com/home" || call != 3 {
		t.Fatalf("wait_for_url: %v %v after %d polls", result, err, call)
	}
}

func TestConsoleListRunsInPageWorld(t *testing.T) {
	service := NewService()
	attachFake(t, service, "owner", func(command map[string]any) (map[string]any, string) {
		if command["params"].(map[string]any)["world"] != "page" {
			return nil, "console must read the page world"
		}
		return evaluated(map[string]any{"capturing": true, "count": 1}), ""
	})
	result, err := service.Execute(context.Background(), testScope, "console", map[string]any{"cmd": "list"})
	if err != nil || result["capturing"] != true {
		t.Fatalf("console list: %v %v", result, err)
	}
}
