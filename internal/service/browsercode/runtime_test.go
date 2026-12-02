package browsercode

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeHost 模拟一个页面：页面运行时的 op 由 ops 应答，其余原语记录调用。
type fakeHost struct {
	calls  []string
	ops    map[string]func(args map[string]any) (any, error)
	pageJS func(body string) (string, error)
	doc    float64
}

var opPattern = regexp.MustCompile(`__nexusPage\.call\(("[a-zA-Z]+"), (.*)\)\);$`)

func newFakeHost() *fakeHost {
	host := &fakeHost{doc: 1}
	host.ops = map[string]func(map[string]any) (any, error){
		"probe": func(map[string]any) (any, error) {
			return map[string]any{"doc": host.doc, "n": len(host.calls), "idle": 500, "ready": "complete", "url": "https://example.com/"}, nil
		},
		"describe": func(args map[string]any) (any, error) { return `[3] button "Go"`, nil },
		"point":    func(map[string]any) (any, error) { return map[string]any{"x": 10, "y": 20}, nil },
		"state": func(map[string]any) (any, error) {
			return map[string]any{"url": "https://example.com/", "title": "Example", "text": `[3] button "Go"`}, nil
		},
	}
	return host
}

func (h *fakeHost) Navigate(_ context.Context, url string) (PageInfo, error) {
	h.calls = append(h.calls, "navigate "+url)
	h.doc++
	return PageInfo{URL: url, Title: "Example"}, nil
}

func (h *fakeHost) History(_ context.Context, direction string) (PageInfo, error) {
	h.calls = append(h.calls, direction)
	return PageInfo{URL: "https://example.com/"}, nil
}

func (h *fakeHost) Evaluate(_ context.Context, body string, world World) (string, error) {
	if world == WorldPage {
		return h.pageJS(body)
	}
	match := opPattern.FindStringSubmatch(body)
	if match == nil {
		return "", errors.New("unexpected isolated body")
	}
	var op string
	var args map[string]any
	_ = json.Unmarshal([]byte(match[1]), &op)
	_ = json.Unmarshal([]byte(match[2]), &args)
	handler, ok := h.ops[op]
	if !ok {
		return `{"error":"no op ` + op + `"}`, nil
	}
	value, err := handler(args)
	if err != nil {
		encoded, _ := json.Marshal(map[string]any{"error": err.Error()})
		return string(encoded), nil
	}
	encoded, _ := json.Marshal(map[string]any{"value": value})
	return string(encoded), nil
}

func (h *fakeHost) Click(_ context.Context, x, y float64) error {
	h.calls = append(h.calls, "click")
	return nil
}

func (h *fakeHost) Key(_ context.Context, key KeySpec) error {
	h.calls = append(h.calls, "key "+key.Token)
	return nil
}

func (h *fakeHost) InsertText(_ context.Context, text string) error {
	h.calls = append(h.calls, "insert "+text)
	return nil
}

func (h *fakeHost) Screenshot(context.Context) (Attachment, error) {
	return Attachment{Data: "AAAA", MimeType: "image/png", Width: 800, Height: 600}, nil
}

func (h *fakeHost) CDP(context.Context, string, map[string]any) (map[string]any, error) {
	return nil, ErrUnsupported
}

func run(t *testing.T, m *Manager, env Env, code string) Result {
	t.Helper()
	return m.Run(context.Background(), "k", env, code, 5*time.Second)
}

func TestRunPersistsVariablesAndEchoes(t *testing.T) {
	m := NewManager()
	env := Env{Host: newFakeHost()}
	if got := run(t, m, env, "let n = 2; const xs = [1, 2]"); got.Text != "(no output)" {
		t.Fatalf("declaration cell = %q", got.Text)
	}
	if got := run(t, m, env, "let n = 5; n * xs.length"); got.Text != "10" || got.Failed {
		t.Fatalf("persisted = %+v", got)
	}
	if got := run(t, m, env, "print('a', {b: 1}); console.log([1])"); got.Text != "a {\"b\":1}\n[1]" {
		t.Fatalf("print = %q", got.Text)
	}
}

func TestRunActionsAppendState(t *testing.T) {
	m := NewManager()
	host := newFakeHost()
	got := run(t, m, Env{Host: host}, "goto('example.com'); click(3)")
	if got.Failed {
		t.Fatalf("failed: %s", got.Text)
	}
	lines := strings.Split(got.Text, "\n")
	if !strings.HasPrefix(lines[0], "[ok] goto -> https://example.com") || !strings.HasPrefix(lines[1], `[ok] click [3] button "Go" -> `) {
		t.Fatalf("action lines = %q", got.Text)
	}
	if !strings.Contains(got.Text, "[state] Example | https://example.com/") || strings.Count(got.Text, "[ok] click") != 1 {
		t.Fatalf("auto state missing or echo duplicated: %q", got.Text)
	}
	// 读过 state() 之后不再自动附带第二份。
	got = run(t, m, Env{Host: host}, "click(3); state()")
	if strings.Count(got.Text, "[state]") != 1 {
		t.Fatalf("state twice: %q", got.Text)
	}
}

func TestRunErrorsAreCatchableAndReported(t *testing.T) {
	m := NewManager()
	host := newFakeHost()
	host.ops["point"] = func(map[string]any) (any, error) { return nil, errors.New("[9] 已不在页面上") }
	env := Env{Host: host}
	got := run(t, m, env, "try { click(9) } catch (e) { 'caught: ' + e.message }")
	if got.Text != "caught: click [3] button \"Go\" 失败: [9] 已不在页面上" {
		t.Fatalf("catch = %q", got.Text)
	}
	got = run(t, m, env, "click(9)")
	if !got.Failed || !strings.HasPrefix(got.Text, "Error: click") {
		t.Fatalf("uncaught = %+v", got)
	}
	got = run(t, m, env, "await Promise.reject(new Error('boom'))")
	if !got.Failed || !strings.Contains(got.Text, "boom") {
		t.Fatalf("rejected = %+v", got)
	}
	got = run(t, m, env, "cdp('Page.reload')")
	if !got.Failed || !strings.Contains(got.Text, ErrUnsupported.Error()) {
		t.Fatalf("cdp = %+v", got)
	}
}

func TestRunAwaitStyleAndJS(t *testing.T) {
	m := NewManager()
	host := newFakeHost()
	host.pageJS = func(body string) (string, error) {
		if !strings.Contains(body, "document.title") {
			return "", errors.New("source not inlined")
		}
		return `{"v":"Example"}`, nil
	}
	env := Env{Host: host}
	got := run(t, m, env, "const title = await js('document.title'); title.toUpperCase()")
	if got.Text != "EXAMPLE" {
		t.Fatalf("await js = %+v", got)
	}
	if got := run(t, m, env, "title"); got.Text != "Example" {
		t.Fatalf("hoisted = %q", got.Text)
	}
	got = run(t, m, env, "js(() => document.title)")
	if got.Text != "Example" {
		t.Fatalf("function js = %+v", got)
	}
}

func TestRunTypeAndScreenshot(t *testing.T) {
	m := NewManager()
	host := newFakeHost()
	host.ops["kind"] = func(map[string]any) (any, error) { return map[string]any{"tag": "INPUT"}, nil }
	host.ops["focusMoved"] = func(map[string]any) (any, error) { return false, nil }
	host.ops["selectAll"] = func(map[string]any) (any, error) { return nil, nil }
	host.ops["typed"] = func(map[string]any) (any, error) { return map[string]any{"value": "hi 42"}, nil }
	got := run(t, m, Env{Host: host}, "type(3, 'hi 42', {enter: true}); screenshot()")
	if got.Failed || len(got.Attachments) != 1 {
		t.Fatalf("type/screenshot = %+v", got)
	}
	want := []string{"click", "insert hi 4", "key 2", "key Enter"}
	if strings.Join(host.calls, "|") != strings.Join(want, "|") {
		t.Fatalf("calls = %q", host.calls)
	}
}

func TestRunExtrasAndTimeout(t *testing.T) {
	m := NewManager()
	env := Env{Host: newFakeHost(), Extras: map[string]Extra{
		"chrome": func(_ context.Context, args []any) (ExtraResult, error) {
			return ExtraResult{Value: map[string]any{"tabs": args[0]}}, nil
		},
	}}
	if got := run(t, m, env, "chrome('list_tabs').tabs; state()"); got.Failed {
		t.Fatalf("extra = %+v", got)
	}
	if got := run(t, m, Env{Host: newFakeHost()}, "chrome('x')"); !got.Failed || !strings.Contains(got.Text, "不可用") {
		t.Fatalf("missing extra = %+v", got)
	}
	start := time.Now()
	got := m.Run(context.Background(), "k", env, "while (true) {}", 100*time.Millisecond)
	if !got.Failed || !strings.Contains(got.Text, "超时") || time.Since(start) > 2*time.Second {
		t.Fatalf("timeout = %+v", got)
	}
	// 被打断之后运行时仍可用。
	if got := run(t, m, env, "1 + 1"); got.Text != "2" {
		t.Fatalf("after interrupt = %+v", got)
	}
}

func TestRunExtraResultAndConcurrency(t *testing.T) {
	m := NewManager()
	stateCalls := 0
	host := newFakeHost()
	host.ops["state"] = func(map[string]any) (any, error) {
		stateCalls++
		return map[string]any{"url": "https://example.com/", "title": "Example", "text": `[3] button "Go"`}, nil
	}
	env := Env{Host: host, Extras: map[string]Extra{
		"readonly": func(context.Context, []any) (ExtraResult, error) {
			return ExtraResult{Value: map[string]any{"ok": true}, MutatesPage: false}, nil
		},
		"snap": func(context.Context, []any) (ExtraResult, error) {
			return ExtraResult{
				Value:       map[string]any{"attached": true},
				MutatesPage: false,
				Attachments: []Attachment{{Data: "BBBB", MimeType: "image/png"}},
			}, nil
		},
	}}
	got := run(t, m, env, "readonly()")
	if got.Failed || stateCalls != 0 || strings.Contains(got.Text, "[state]") {
		t.Fatalf("readonly extra should not auto-state: %+v stateCalls=%d", got, stateCalls)
	}
	got = run(t, m, env, "snap()")
	if got.Failed || len(got.Attachments) != 1 || got.Attachments[0].Data != "BBBB" || stateCalls != 0 {
		t.Fatalf("extra image = %+v stateCalls=%d", got, stateCalls)
	}

	// 多会话并发执行不得触发数据竞争（go test -race 验证）。
	var wg sync.WaitGroup
	for index := range 8 {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			key := "concurrent-" + string(rune('a'+i))
			res := m.Run(context.Background(), key, Env{Host: newFakeHost()}, "1 + 2", 2*time.Second)
			if res.Failed || res.Text != "3" {
				t.Errorf("concurrent %s = %+v", key, res)
			}
		}(index)
	}
	wg.Wait()
}

func TestParseKey(t *testing.T) {
	cases := []struct {
		token    string
		key      string
		code     string
		text     string
		mods     string
		mac      int
		macChars string
	}{
		{"Enter", "Enter", "Enter", "\r", "", 36, "\r"},
		{"Mod+A", "a", "KeyA", "", "mod", 0, "a"},
		{"Mod+Shift+A", "A", "KeyA", "", "mod+shift", 0, "A"},
		{"Shift+Tab", "Tab", "Tab", "", "shift", 48, "\t"},
		{"a", "a", "KeyA", "a", "", 0, "a"},
		{"A", "A", "KeyA", "A", "", 0, "A"},
		{"7", "7", "Digit7", "7", "", 26, "7"},
		{"Ctrl++", "+", "", "", "ctrl", 0, "+"},
		{"esc", "Escape", "Escape", "", "", 53, "\x1b"},
	}
	for _, c := range cases {
		spec, err := ParseKey(c.token)
		if err != nil {
			t.Fatalf("%s: %v", c.token, err)
		}
		if spec.Key != c.key || spec.Code != c.code || spec.Text != c.text || strings.Join(spec.Modifiers, "+") != c.mods || spec.MacKeyCode != c.mac || spec.MacChars != c.macChars {
			t.Errorf("%s = %+v", c.token, spec)
		}
	}
	if _, err := ParseKey("Hyper+X"); err == nil {
		t.Error("unknown modifier accepted")
	}
	if _, err := ParseKey("hello"); err == nil {
		t.Error("word accepted as key")
	}
}

// 结果对象的 getter 是模型代码：导出与格式化同样受超时约束，抛错变成普通错误而不是 Go panic。
func TestRunGuardsResultExport(t *testing.T) {
	m := NewManager()
	env := Env{Host: newFakeHost()}
	start := time.Now()
	got := m.Run(context.Background(), "g", env, "({ get x() { const t = Date.now(); while (Date.now() - t < 300) {} return 1 } })", 20*time.Millisecond)
	if !got.Failed || !strings.Contains(got.Text, "超时") || time.Since(start) > 200*time.Millisecond {
		t.Fatalf("slow getter = %+v after %v", got, time.Since(start))
	}
	got = m.Run(context.Background(), "g", env, "({ get x() { while (true) {} } })", 50*time.Millisecond)
	if !got.Failed || !strings.Contains(got.Text, "超时") {
		t.Fatalf("endless getter = %+v", got)
	}
	got = run(t, m, env, "({ get x() { throw new Error('boom') } })")
	if !got.Failed || !strings.Contains(got.Text, "boom") {
		t.Fatalf("throwing getter = %+v", got)
	}
	got = run(t, m, env, "const v = await Promise.resolve({ get y() { throw new Error('late') } }); v")
	if !got.Failed || !strings.Contains(got.Text, "late") {
		t.Fatalf("throwing getter after await = %+v", got)
	}
	// 运行时仍可用，Promise 结算照常。
	if got := run(t, m, env, "await Promise.resolve(41) + 1"); got.Failed || got.Text != "42" {
		t.Fatalf("after guarded failures = %+v", got)
	}
}
