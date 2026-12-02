package workbenchbrowser

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nexus-research-lab/nexus/internal/service/browsercode"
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

func paneFor(t *testing.T, service *Service) browsercode.Host {
	t.Helper()
	host, err := service.Host(testScope)
	if err != nil {
		t.Fatal(err)
	}
	return host
}

func TestHostWithoutDesktopFailsClearly(t *testing.T) {
	_, err := paneFor(t, NewService()).Navigate(context.Background(), "https://example.com")
	if !errors.Is(err, ErrHostUnavailable) {
		t.Fatalf("expected ErrHostUnavailable, got %v", err)
	}
	if _, err := NewService().Host(Scope{OwnerUserID: "owner"}); err == nil {
		t.Fatal("scope without agent accepted")
	}
}

func TestCommandCarriesScopeAndRoutesToLatestHost(t *testing.T) {
	service := NewService()
	older := attachFake(t, service, "owner", func(map[string]any) (map[string]any, string) {
		return map[string]any{"url": "https://older.test/"}, ""
	})
	newer := attachFake(t, service, "owner", func(map[string]any) (map[string]any, string) {
		return map[string]any{"url": "https://example.com/", "title": "Example", "loading": true}, ""
	})
	pane := paneFor(t, service)

	info, err := pane.Navigate(context.Background(), "https://example.com")
	if err != nil || info != (browsercode.PageInfo{URL: "https://example.com/", Title: "Example", Loading: true}) {
		t.Fatalf("expected newer host, got %+v %v", info, err)
	}
	command := newer.commands[0]
	if command["room_id"] != "room-1" || command["agent_id"] != "agent-1" || command["op"] != "navigate" {
		t.Fatalf("command lost scope: %v", command)
	}

	service.Detach("owner", newer.id)
	info, err = pane.History(context.Background(), "reload")
	if err != nil || info.URL != "https://older.test/" || older.ops()[0] != "history" {
		t.Fatalf("expected fallback to older host, got %+v %v", info, err)
	}
}

func TestDetachFailsPendingCall(t *testing.T) {
	service := NewService()
	host := attachFake(t, service, "owner", nil)
	done := make(chan error, 1)
	go func() {
		done <- paneFor(t, service).Click(context.Background(), 1, 2)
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

func TestPrimitivesMapToHostOps(t *testing.T) {
	service := NewService()
	host := attachFake(t, service, "owner", func(command map[string]any) (map[string]any, string) {
		params := command["params"].(map[string]any)
		switch command["op"] {
		case "evaluate":
			if params["world"] != "page" || params["script"] != "return '1'" {
				return nil, "unexpected evaluate"
			}
			return map[string]any{"value": "1"}, ""
		case "screenshot":
			return map[string]any{"data": "AAAA", "mime_type": "image/png", "width": 800.0, "height": 600.0}, ""
		case "key":
			if params["key"].(browsercode.KeySpec).Token != "Mod+A" {
				return nil, "unexpected key"
			}
		case "cdp":
			return nil, "当前浏览器后端不支持该能力"
		}
		return map[string]any{}, ""
	})
	pane := paneFor(t, service)
	ctx := context.Background()
	if value, err := pane.Evaluate(ctx, "return '1'", browsercode.WorldPage); err != nil || value != "1" {
		t.Fatalf("evaluate = %q %v", value, err)
	}
	image, err := pane.Screenshot(ctx)
	if err != nil || image.Width != 800 || image.Data != "AAAA" {
		t.Fatalf("screenshot = %+v %v", image, err)
	}
	key, _ := browsercode.ParseKey("Mod+A")
	if err := pane.Key(ctx, key); err != nil {
		t.Fatal(err)
	}
	if err := pane.InsertText(ctx, "hi"); err != nil {
		t.Fatal(err)
	}
	if _, err := pane.CDP(ctx, "Page.reload", nil); err == nil || !strings.Contains(err.Error(), "不支持") {
		t.Fatalf("cdp error = %v", err)
	}
	if got := strings.Join(host.ops(), ","); got != "evaluate,screenshot,key,text,cdp" {
		t.Fatalf("ops = %s", got)
	}
}

func TestLogsReadsConsoleBuffer(t *testing.T) {
	service := NewService()
	attachFake(t, service, "owner", func(command map[string]any) (map[string]any, string) {
		if command["op"] == "close" {
			return map[string]any{"closed": true}, ""
		}
		script := command["params"].(map[string]any)["script"].(string)
		if !strings.Contains(script, `const filter = "error";`) {
			return nil, "filter not applied"
		}
		return map[string]any{"value": `{"entries":[{"level":"error","text":"boom"}]}`}, ""
	})
	raw, err := service.Extras(testScope)["logs"](context.Background(), []any{"Error"})
	if err != nil {
		t.Fatalf("logs = %v %v", raw, err)
	}
	extra, ok := raw.(browsercode.ExtraResult)
	if !ok || extra.MutatesPage || len(extra.Value.([]map[string]any)) != 1 {
		t.Fatalf("logs = %#v", raw)
	}
	closeRaw, err := service.Extras(testScope)["close"](context.Background(), nil)
	if err != nil {
		t.Fatalf("close = %v", err)
	}
	if closeExtra, ok := closeRaw.(browsercode.ExtraResult); !ok || closeExtra.MutatesPage {
		t.Fatalf("close should not trigger auto-state: %#v", closeRaw)
	}
}

func TestResolveTrimsRequestIDAndCleansPending(t *testing.T) {
	service := NewService()
	var hostID uint64
	hostID, _ = service.Attach("owner", func(_ context.Context, payload any) error {
		cmd := payload.(map[string]any)
		go service.Resolve(hostID, "  "+cmd["id"].(string)+"  ", map[string]any{"url": "https://example.com/"}, "")
		return nil
	})
	if _, err := paneFor(t, service).Navigate(context.Background(), "https://example.com/"); err != nil {
		t.Fatal(err)
	}
	service.mu.Lock()
	remaining := len(service.pending)
	service.mu.Unlock()
	if remaining != 0 {
		t.Fatalf("expected pending map empty, got %d", remaining)
	}
}
