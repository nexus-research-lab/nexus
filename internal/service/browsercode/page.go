// INPUT: Host 原语与嵌入的 page_runtime.js。
// OUTPUT: 代码模式的页面动作：state、click、type、press、scroll、等待与正文，每个动作给出一行结果。
// POS: 动作语义的唯一实现，三个宿主共用；页面「何时稳定」按事件判断（DOM 安静 + 文档就绪），不靠固定睡眠。
package browsercode

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"
)

//go:embed page_runtime.js
var pageRuntimeSource string

const (
	settleQuiet      = 80 * time.Millisecond
	settleActionCap  = 1500 * time.Millisecond
	settleLoadingCap = 5 * time.Second
	settleStateCap   = 3 * time.Second
	defaultStateMax  = 6000
)

type probeResult struct {
	Doc   float64 `json:"doc"`
	N     int     `json:"n"`
	Idle  float64 `json:"idle"`
	Ready string  `json:"ready"`
	URL   string  `json:"url"`
	Title string  `json:"title"`
}

// page 把 Host 原语组合成模型可见的动作。
type page struct {
	host Host
}

// call 在隔离 world 加载页面运行时并调用一个 op；运行时报错原样变成 Go 错误。
func (p page) call(ctx context.Context, op string, args any, out any) error {
	opJSON, _ := json.Marshal(op)
	argsJSON, err := json.Marshal(args)
	if err != nil {
		return err
	}
	body := pageRuntimeSource + "\nreturn JSON.stringify(__nexusPage.call(" + string(opJSON) + ", " + string(argsJSON) + "));"
	raw, err := p.host.Evaluate(ctx, body, WorldIsolated)
	if err != nil {
		return err
	}
	var envelope struct {
		Value json.RawMessage `json:"value"`
		Error string          `json:"error"`
	}
	if err := json.Unmarshal([]byte(raw), &envelope); err != nil {
		return fmt.Errorf("页面运行时返回了无法解析的结果: %w", err)
	}
	if envelope.Error != "" {
		return errors.New(envelope.Error)
	}
	if out == nil || len(envelope.Value) == 0 {
		return nil
	}
	return json.Unmarshal(envelope.Value, out)
}

func (p page) probe(ctx context.Context) (*probeResult, error) {
	var result probeResult
	if err := p.call(ctx, "probe", nil, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// settle 等页面安静：文档不在 loading 且 DOM 至少 quiet 没有变化；导航中探针失败视为「新文档还没就绪」继续等。
func (p page) settle(ctx context.Context, capacity time.Duration, since time.Time) *probeResult {
	start := time.Now()
	if since.IsZero() {
		since = start
	}
	limit := capacity
	var last *probeResult
	for time.Since(start) < limit {
		probe, err := p.probe(ctx)
		if ctx.Err() != nil {
			return last
		}
		wait := 40 * time.Millisecond
		if err == nil {
			last = probe
			if probe.Ready == "loading" {
				limit = max(capacity, settleLoadingCap)
			} else {
				// 安静必须在本次动作开始之后观察到。
				idle := min(time.Duration(probe.Idle*float64(time.Millisecond)), time.Since(since))
				if idle >= settleQuiet {
					return probe
				}
				wait = max(20*time.Millisecond, settleQuiet-idle)
			}
		}
		select {
		case <-ctx.Done():
			return last
		case <-time.After(wait):
		}
	}
	return last
}

// change 比较动作前后的探针，给出一行可读的结果。
func change(before, after *probeResult) string {
	switch {
	case before == nil || after == nil:
		return "page changed"
	case after.Doc != before.Doc || after.URL != before.URL:
		return "navigated to " + after.URL
	case after.N != before.N:
		return "page changed"
	default:
		return "no change"
	}
}

func (p page) describe(ctx context.Context, id int) string {
	var label string
	if err := p.call(ctx, "describe", map[string]any{"id": id}, &label); err != nil {
		return fmt.Sprintf("[%d]", id)
	}
	return label
}

// act 执行一个会改变页面的动作：前后各取一次探针，动作后按事件等待稳定，返回一行结果。
func (p page) act(ctx context.Context, op string, id int, body func() (string, error)) (string, error) {
	label := ""
	if id > 0 {
		label = " " + p.describe(ctx, id)
	}
	before, _ := p.probe(ctx)
	detail, err := body()
	if err != nil {
		return "", fmt.Errorf("%s%s 失败: %w", op, label, err)
	}
	after := p.settle(ctx, settleActionCap, time.Now())
	return fmt.Sprintf("[ok] %s%s%s -> %s", op, label, detail, change(before, after)), nil
}

func (p page) state(ctx context.Context, maxChars int) (string, error) {
	if maxChars <= 0 {
		maxChars = defaultStateMax
	}
	p.settle(ctx, settleStateCap, time.Time{})
	var result struct {
		URL   string `json:"url"`
		Title string `json:"title"`
		Text  string `json:"text"`
		Empty bool   `json:"empty"`
	}
	if err := p.call(ctx, "state", map[string]any{"max": maxChars}, &result); err != nil {
		return "", err
	}
	body := result.Text
	if result.Empty {
		body = "（页面没有可见内容：可能是空白页、仍在加载，或内容在跨源 iframe 里；用 screenshot() 查看）"
	}
	return fmt.Sprintf("[state] %s | %s\n%s\n[/state]", result.Title, result.URL, body), nil
}

func (p page) click(ctx context.Context, id int) (string, error) {
	return p.act(ctx, "click", id, func() (string, error) {
		var spot struct{ X, Y float64 }
		if err := p.call(ctx, "point", map[string]any{"id": id}, &spot); err != nil {
			return "", err
		}
		return "", p.host.Click(ctx, spot.X, spot.Y)
	})
}

// typeText 替换控件里的文本：原生 select 与日期控件直接设值，其余先真实点击聚焦，再插入文本。
// 最后一个字母数字作为真实按键发送，自动补全与日期选择器只响应按键事件。
func (p page) typeText(ctx context.Context, id int, text string, enter bool) (string, error) {
	return p.act(ctx, "type", id, func() (string, error) {
		var kind struct {
			Tag      string `json:"tag"`
			Password bool   `json:"password"`
			Date     bool   `json:"date"`
		}
		if err := p.call(ctx, "kind", map[string]any{"id": id}, &kind); err != nil {
			return "", err
		}
		shown := func(value string) string {
			if kind.Password {
				return fmt.Sprintf("<%d characters, hidden>", utf8.RuneCountInString(value))
			}
			return quoteClip(value, 60)
		}
		if kind.Tag == "SELECT" {
			var label string
			if err := p.call(ctx, "select", map[string]any{"id": id, "want": text}, &label); err != nil {
				return "", err
			}
			return " = " + quoteClip(label, 60), nil
		}
		if kind.Date {
			if err := p.call(ctx, "setDate", map[string]any{"id": id, "value": text}, nil); err != nil {
				return "", err
			}
			return " = " + quoteClip(text, 60), nil
		}
		var spot struct{ X, Y float64 }
		if err := p.call(ctx, "point", map[string]any{"id": id, "editableCover": true}, &spot); err != nil {
			return "", err
		}
		if err := p.host.Click(ctx, spot.X, spot.Y); err != nil {
			return "", err
		}
		var moved bool
		_ = p.call(ctx, "focusMoved", map[string]any{"id": id}, &moved)
		target := map[string]any{"id": id}
		if moved {
			target = map[string]any{}
		}
		if err := p.call(ctx, "selectAll", target, nil); err != nil {
			return "", err
		}
		if err := p.insert(ctx, text); err != nil {
			return "", err
		}
		var after struct {
			Moved bool   `json:"moved"`
			Value string `json:"value"`
		}
		_ = p.call(ctx, "typed", map[string]any{"id": id}, &after)
		if enter {
			enterKey, _ := ParseKey("Enter")
			if err := p.host.Key(ctx, enterKey); err != nil {
				return "", err
			}
		}
		detail := " = " + shown(text)
		if after.Moved {
			detail += " (into the focused overlay input)"
		}
		if after.Value != text {
			detail += " (field now shows " + shown(after.Value) + ")"
		}
		if enter {
			detail += " +Enter"
		}
		return detail, nil
	})
}

// insert 选区已覆盖原值时插入文本；空文本即删除选区。
func (p page) insert(ctx context.Context, text string) error {
	if text == "" {
		key, _ := ParseKey("Backspace")
		return p.host.Key(ctx, key)
	}
	last, size := utf8.DecodeLastRuneInString(text)
	alnum := last < utf8.RuneSelf && (last >= 'a' && last <= 'z' || last >= 'A' && last <= 'Z' || last >= '0' && last <= '9')
	if !alnum {
		return p.host.InsertText(ctx, text)
	}
	if head := text[:len(text)-size]; head != "" {
		if err := p.host.InsertText(ctx, head); err != nil {
			return err
		}
	}
	key, err := ParseKey(string(last))
	if err != nil {
		return err
	}
	return p.host.Key(ctx, key)
}

func (p page) press(ctx context.Context, keys string) (string, error) {
	tokens := strings.Fields(keys)
	if len(tokens) == 0 {
		return "", errors.New("press 需要按键，例如 press('Enter') 或 press('Mod+A')")
	}
	specs := make([]KeySpec, len(tokens))
	for index, token := range tokens {
		spec, err := ParseKey(token)
		if err != nil {
			return "", err
		}
		specs[index] = spec
	}
	return p.act(ctx, "press", 0, func() (string, error) {
		for _, spec := range specs {
			if err := p.host.Key(ctx, spec); err != nil {
				return "", err
			}
		}
		return " " + strings.Join(tokens, " "), nil
	})
}

// scrollArgs 描述一次滚动：ID 为 0 时滚动页面；DY 为空时按 Pages 屏滚动（元素则滚入视口）。
type scrollArgs struct {
	ID    int      `json:"id,omitempty"`
	DY    *float64 `json:"dy,omitempty"`
	Pages float64  `json:"pages,omitempty"`
}

func (p page) scroll(ctx context.Context, args scrollArgs) (string, error) {
	return p.act(ctx, "scroll", args.ID, func() (string, error) {
		var result struct {
			Top       float64 `json:"top"`
			Moved     *bool   `json:"moved"`
			Bottom    bool    `json:"bottom"`
			Container string  `json:"container"`
		}
		if err := p.call(ctx, "scroll", args, &result); err != nil {
			return "", err
		}
		detail := fmt.Sprintf(" to y=%d", int(result.Top))
		if result.Container != "" {
			detail += " in " + result.Container
		}
		if result.Moved != nil && !*result.Moved {
			detail += " (did not move)"
		}
		if result.Bottom {
			detail += " (at bottom)"
		}
		return detail, nil
	})
}

func (p page) navigate(ctx context.Context, op string, run func() (PageInfo, error)) (string, error) {
	info, err := run()
	if err != nil {
		return "", fmt.Errorf("%s 失败: %w", op, err)
	}
	p.settle(ctx, settleActionCap, time.Time{})
	line := fmt.Sprintf("[ok] %s -> %s", op, info.URL)
	if info.Title != "" {
		line += " " + quoteClip(info.Title, 80)
	}
	if info.Loading {
		line += " (still loading)"
	}
	return line, nil
}

// waitFor 在服务端轮询页面：导航会销毁页面脚本上下文，等待不能放在页面里。
func (p page) waitFor(ctx context.Context, selector, text string, gone bool, timeout time.Duration) (string, error) {
	if selector == "" && text == "" {
		return "", errors.New("waitFor 需要 CSS 选择器或 {text}")
	}
	deadline := time.Now().Add(timeout)
	what := selector
	if what == "" {
		what = "text " + quoteClip(text, 60)
	}
	for {
		var result struct {
			Found   bool `json:"found"`
			Visible bool `json:"visible"`
			ID      int  `json:"id"`
		}
		err := p.call(ctx, "query", map[string]any{"selector": selector, "text": text}, &result)
		if err == nil && result.Visible != gone {
			if gone {
				return "[ok] waitFor " + what + " -> gone", nil
			}
			if result.ID > 0 {
				return fmt.Sprintf("[ok] waitFor %s -> [%d]", what, result.ID), nil
			}
			return "[ok] waitFor " + what + " -> visible", nil
		}
		if err != nil && strings.Contains(err.Error(), "is not a valid selector") {
			return "", err
		}
		if time.Now().After(deadline) {
			return "", fmt.Errorf("waitFor %s 超时（%s）", what, timeout)
		}
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-time.After(150 * time.Millisecond):
		}
	}
}

func (p page) text(ctx context.Context, id int, maxChars int) (string, error) {
	if maxChars <= 0 {
		maxChars = 20000
	}
	args := map[string]any{"max": maxChars}
	if id > 0 {
		args["id"] = id
	}
	var result struct {
		Text  string `json:"text"`
		Total int    `json:"total"`
	}
	if err := p.call(ctx, "text", args, &result); err != nil {
		return "", err
	}
	if result.Total > len([]rune(result.Text)) {
		result.Text += fmt.Sprintf("\n... (%d of %d characters; pass a larger max)", len([]rune(result.Text)), result.Total)
	}
	return result.Text, nil
}

// js 在页面 world 执行模型的表达式或函数，返回可 JSON 序列化的值。
// 源码直接拼进函数体而不是 eval：宿主注入的脚本不受页面 CSP 限制，eval 会受。
func (p page) js(ctx context.Context, source string) (any, error) {
	if strings.TrimSpace(source) == "" {
		return nil, errors.New("js() 需要一个表达式或函数")
	}
	body := "let __v = (\n" + source + "\n);\n" +
		"if (typeof __v === 'function') __v = __v();\n" +
		"__v = await __v;\n" +
		"try { return JSON.stringify({ v: __v === undefined ? null : __v }); }\n" +
		"catch (error) { return JSON.stringify({ v: String(__v) }); }"
	raw, err := p.host.Evaluate(ctx, body, WorldPage)
	if err != nil {
		return nil, err
	}
	var envelope struct {
		V any `json:"v"`
	}
	if err := json.Unmarshal([]byte(raw), &envelope); err != nil {
		return nil, fmt.Errorf("js() 的结果无法解析: %w", err)
	}
	return envelope.V, nil
}

func quoteClip(value string, limit int) string {
	if utf8.RuneCountInString(value) > limit {
		value = string([]rune(value)[:limit]) + "…"
	}
	encoded, _ := json.Marshal(value)
	return string(encoded)
}
