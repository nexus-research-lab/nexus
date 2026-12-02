// INPUT: 持久 goja 运行时与当前调用的 cell（Host、后端专属函数、输出缓冲）。
// OUTPUT: 注入给模型代码的全局函数：goto/back/forward/reload/state/click/type/press/scroll/point/js/
//
//	waitFor/text/screenshot/cdp/sleep/print，以及后端专属函数的转发。
//
// POS: JS 世界与 page 动作之间的薄绑定：只做参数解析与结果打印，动作语义都在 page.go。
package browsercode

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/dop251/goja"
)

type binding func(c *cell, args []goja.Value) (goja.Value, error)

// install 注册内建函数；函数在调用时读取 session.cell，因此运行时可以跨调用复用。
func (s *session) install() {
	bindings := map[string]binding{
		"goto":       s.gotoURL,
		"back":       s.history("back"),
		"forward":    s.history("forward"),
		"reload":     s.history("reload"),
		"state":      s.state,
		"click":      s.click,
		"type":       s.typeText,
		"press":      s.press,
		"scroll":     s.scroll,
		"point":      s.point,
		"js":         s.js,
		"waitFor":    s.waitFor,
		"text":       s.text,
		"screenshot": s.screenshot,
		"cdp":        s.cdp,
		"sleep":      s.sleep,
		"print":      s.print,
	}
	for name, fn := range bindings {
		s.bind(name, fn)
	}
	console := s.vm.NewObject()
	for _, name := range []string{"log", "info", "warn", "error"} {
		_ = console.Set(name, s.wrap(s.print))
	}
	_ = s.vm.Set("console", console)
	_ = s.vm.Set("__nexusFinish", func(goja.FunctionCall) goja.Value {
		if s.finish != nil {
			s.finish()
		}
		return goja.Undefined()
	})
}

// installExtras 注册本次调用携带的后端专属函数；同名内建函数不会被覆盖。
func (s *session) installExtras(extras map[string]Extra) {
	for name := range extras {
		if s.extras[name] {
			continue
		}
		s.extras[name] = true
		s.bind(name, func(c *cell, args []goja.Value) (goja.Value, error) {
			extra, ok := c.env.Extras[name]
			if !ok {
				return nil, fmt.Errorf("%s() 在当前浏览器后端不可用", name)
			}
			exported := make([]any, len(args))
			for index, arg := range args {
				exported[index] = arg.Export()
			}
			result, err := extra(c.ctx, exported)
			if err != nil {
				return nil, err
			}
			c.attachments = append(c.attachments, result.Attachments...)
			c.acted = c.acted || result.MutatesPage
			return s.vm.ToValue(result.Value), nil
		})
	}
}

func (s *session) bind(name string, fn binding) {
	_ = s.vm.Set(name, s.wrap(fn))
}

// wrap 把 Go 错误变成可被 try/catch 捕获的 JS 异常。
func (s *session) wrap(fn binding) func(goja.FunctionCall) goja.Value {
	return func(call goja.FunctionCall) goja.Value {
		c := s.cell
		if c == nil {
			panic(s.vm.NewGoError(errors.New("浏览器函数只能在本次调用内同步使用")))
		}
		value, err := fn(c, call.Arguments)
		if err != nil {
			panic(s.vm.NewGoError(err))
		}
		if value == nil {
			return goja.Undefined()
		}
		return value
	}
}

// line 打印动作结果行并原样返回，作为最后一个表达式时不会重复回显。
func (s *session) line(c *cell, text string, err error) (goja.Value, error) {
	if err != nil {
		return nil, err
	}
	c.print(text)
	c.acted = true
	return s.vm.ToValue(text), nil
}

func (s *session) gotoURL(c *cell, args []goja.Value) (goja.Value, error) {
	url := stringArg(args, 0)
	if url == "" {
		return nil, errors.New("goto 需要网址，例如 goto('https://example.com')")
	}
	if !strings.Contains(url, "://") && !strings.HasPrefix(url, "about:") {
		url = "https://" + url
	}
	text, err := c.page.navigate(c.ctx, "goto", func() (PageInfo, error) { return c.env.Host.Navigate(c.ctx, url) })
	return s.line(c, text, err)
}

func (s *session) history(direction string) binding {
	return func(c *cell, _ []goja.Value) (goja.Value, error) {
		text, err := c.page.navigate(c.ctx, direction, func() (PageInfo, error) { return c.env.Host.History(c.ctx, direction) })
		return s.line(c, text, err)
	}
}

// state 返回页面状态文本（不打印）；看过页面之后不再自动附带状态。
func (s *session) state(c *cell, args []goja.Value) (goja.Value, error) {
	text, err := c.page.state(c.ctx, intOption(optionsArg(args, 0), "max"))
	if err != nil {
		return nil, err
	}
	c.acted = false
	return s.vm.ToValue(text), nil
}

func (s *session) click(c *cell, args []goja.Value) (goja.Value, error) {
	id, err := idArg(args, 0, "click")
	if err != nil {
		return nil, err
	}
	text, err := c.page.click(c.ctx, id)
	return s.line(c, text, err)
}

func (s *session) typeText(c *cell, args []goja.Value) (goja.Value, error) {
	id, err := idArg(args, 0, "type")
	if err != nil {
		return nil, err
	}
	if len(args) < 2 || goja.IsUndefined(args[1]) || goja.IsNull(args[1]) {
		return nil, errors.New("type 需要文本，例如 type(3, 'hello') 或 type(3, 'query', {enter: true})")
	}
	enter, _ := optionsArg(args, 2)["enter"].(bool)
	text, err := c.page.typeText(c.ctx, id, args[1].String(), enter)
	return s.line(c, text, err)
}

func (s *session) press(c *cell, args []goja.Value) (goja.Value, error) {
	tokens := make([]string, 0, len(args))
	for _, arg := range args {
		tokens = append(tokens, arg.String())
	}
	text, err := c.page.press(c.ctx, strings.Join(tokens, " "))
	return s.line(c, text, err)
}

// scroll() / scroll('down') 向下一屏；scroll('up') 向上一屏；scroll({dy: 600}) 按像素滚动页面；
// scroll(id) 把元素滚入视口；scroll(id, dy) 滚动该元素自身。数字永远是元素 id，像素只走 dy。
func (s *session) scroll(c *cell, args []goja.Value) (goja.Value, error) {
	var target scrollArgs
	switch {
	case len(args) == 0 || goja.IsUndefined(args[0]) || goja.IsNull(args[0]):
	case isObject(args[0]):
		options := optionsArg(args, 0)
		target.ID = intOption(options, "id")
		if _, ok := options["dy"]; ok {
			dy := float64(intOption(options, "dy"))
			target.DY = &dy
		}
	case !isNumber(args[0]) && (stringArg(args, 0) == "up" || stringArg(args, 0) == "down"):
		target.Pages = 1
		if stringArg(args, 0) == "up" {
			target.Pages = -1
		}
	default:
		id, err := idArg(args, 0, "scroll")
		if err != nil {
			return nil, err
		}
		target.ID = id
		if len(args) > 1 && isNumber(args[1]) {
			dy := args[1].ToFloat()
			target.DY = &dy
		}
	}
	text, err := c.page.scroll(c.ctx, target)
	return s.line(c, text, err)
}

// point(id) 返回元素中心的视口坐标（先滚入视口并做遮挡检查），供 chrome('hover'|'drag') 等坐标类能力使用。
func (s *session) point(c *cell, args []goja.Value) (goja.Value, error) {
	id, err := idArg(args, 0, "point")
	if err != nil {
		return nil, err
	}
	var spot struct {
		X float64 `json:"x"`
		Y float64 `json:"y"`
	}
	if err := c.page.call(c.ctx, "point", map[string]any{"id": id}, &spot); err != nil {
		return nil, err
	}
	return s.vm.ToValue(map[string]any{"x": spot.X, "y": spot.Y}), nil
}

func (s *session) js(c *cell, args []goja.Value) (goja.Value, error) {
	source := ""
	if len(args) > 0 {
		if _, isFunc := goja.AssertFunction(args[0]); isFunc {
			// 函数在页面里执行，只能用它的源码；闭包变量不会带过去。
			source = args[0].String()
		} else {
			source = stringArg(args, 0)
		}
	}
	value, err := c.page.js(c.ctx, source)
	if err != nil {
		return nil, err
	}
	return s.vm.ToValue(value), nil
}

// waitFor('css') / waitFor({text: 'Done'}) / waitFor('.spinner', {gone: true, timeout: 5000})
func (s *session) waitFor(c *cell, args []goja.Value) (goja.Value, error) {
	selector := ""
	options := map[string]any{}
	if len(args) > 0 && isObject(args[0]) {
		options = optionsArg(args, 0)
	} else {
		selector = stringArg(args, 0)
		options = optionsArg(args, 1)
	}
	if value, ok := options["selector"].(string); ok && selector == "" {
		selector = value
	}
	text, _ := options["text"].(string)
	gone, _ := options["gone"].(bool)
	timeout := defaultWaitTime
	if ms := intOption(options, "timeout"); ms > 0 {
		timeout = time.Duration(ms) * time.Millisecond
	}
	result, err := c.page.waitFor(c.ctx, selector, text, gone, timeout)
	if err != nil {
		return nil, err
	}
	c.print(result)
	return s.vm.ToValue(result), nil
}

// text() 整页正文；text(id) 某个元素的正文；text({max}) 调整长度。
func (s *session) text(c *cell, args []goja.Value) (goja.Value, error) {
	id := 0
	options := optionsArg(args, 0)
	if len(args) > 0 && !isObject(args[0]) && !goja.IsUndefined(args[0]) && !goja.IsNull(args[0]) {
		parsed, err := idArg(args, 0, "text")
		if err != nil {
			return nil, err
		}
		id = parsed
		options = optionsArg(args, 1)
	}
	text, err := c.page.text(c.ctx, id, intOption(options, "max"))
	if err != nil {
		return nil, err
	}
	return s.vm.ToValue(text), nil
}

func (s *session) screenshot(c *cell, _ []goja.Value) (goja.Value, error) {
	image, err := c.env.Host.Screenshot(c.ctx)
	if err != nil {
		return nil, err
	}
	c.attachments = append(c.attachments, image)
	text := "[ok] screenshot attached"
	if image.Width > 0 {
		text = fmt.Sprintf("[ok] screenshot %dx%d attached", image.Width, image.Height)
	}
	c.print(text)
	return s.vm.ToValue(text), nil
}

func (s *session) cdp(c *cell, args []goja.Value) (goja.Value, error) {
	method := stringArg(args, 0)
	if method == "" {
		return nil, errors.New("cdp 需要方法名，例如 cdp('Page.getLayoutMetrics')")
	}
	result, err := c.env.Host.CDP(c.ctx, method, optionsArg(args, 1))
	if err != nil {
		return nil, err
	}
	c.acted = true
	return s.vm.ToValue(result), nil
}

func (s *session) sleep(c *cell, args []goja.Value) (goja.Value, error) {
	duration := time.Duration(intArg(args, 0)) * time.Millisecond
	if duration <= 0 {
		return nil, nil
	}
	if duration > maxSleep {
		return nil, fmt.Errorf("sleep 最长 %s；等元素出现请用 waitFor()", maxSleep)
	}
	select {
	case <-c.ctx.Done():
		return nil, c.ctx.Err()
	case <-time.After(duration):
		return nil, nil
	}
}

func (s *session) print(c *cell, args []goja.Value) (goja.Value, error) {
	parts := make([]string, len(args))
	for index, arg := range args {
		parts[index] = formatValue(arg)
	}
	c.print(strings.Join(parts, " "))
	return nil, nil
}

func stringArg(args []goja.Value, index int) string {
	if index >= len(args) || goja.IsUndefined(args[index]) || goja.IsNull(args[index]) {
		return ""
	}
	return strings.TrimSpace(args[index].String())
}

func intArg(args []goja.Value, index int) int64 {
	if index >= len(args) {
		return 0
	}
	return args[index].ToInteger()
}

// idArg 接受 3、"3"、"[3]"；元素 id 来自 state() 的 [id]。
func idArg(args []goja.Value, index int, op string) (int, error) {
	raw := stringArg(args, index)
	raw = strings.TrimSuffix(strings.TrimPrefix(raw, "["), "]")
	id, err := strconv.Atoi(raw)
	if err != nil || id <= 0 {
		return 0, fmt.Errorf("%s 需要 state() 给出的元素 id（数字），收到 %q", op, raw)
	}
	return id, nil
}

func optionsArg(args []goja.Value, index int) map[string]any {
	if index >= len(args) || !isObject(args[index]) {
		return map[string]any{}
	}
	if options, ok := args[index].Export().(map[string]any); ok {
		return options
	}
	return map[string]any{}
}

func intOption(options map[string]any, name string) int {
	switch value := options[name].(type) {
	case int64:
		return int(value)
	case float64:
		return int(value)
	}
	return 0
}

func isNumber(value goja.Value) bool {
	switch value.Export().(type) {
	case int64, float64:
		return true
	}
	return false
}

func isObject(value goja.Value) bool {
	if value == nil || goja.IsUndefined(value) || goja.IsNull(value) {
		return false
	}
	_, ok := value.(*goja.Object)
	if !ok {
		return false
	}
	_, isFunc := goja.AssertFunction(value)
	return !isFunc
}
