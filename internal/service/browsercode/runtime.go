// INPUT: 一次 browser 工具调用的代码、运行时键（后端 + 会话身份）、当前 Host 与后端专属函数。
// OUTPUT: 文本输出（print、动作结果行、错误、自动附带的页面状态）与截图。
// POS: 代码模式的持久 REPL：每个键一个 goja 运行时，变量跨调用保留；同一运行时串行执行，
//
//	超时/取消同时打断 JS 循环（Interrupt）与阻塞中的宿主调用（context）。
package browsercode

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"time"

	"github.com/dop251/goja"
)

const (
	// DefaultTimeout 是单次调用的默认预算。
	DefaultTimeout = 60 * time.Second
	// MaxTimeout 是单次调用可请求的上限。
	MaxTimeout = 170 * time.Second
	// idleTTL 之后空闲的运行时被回收，变量随之丢失。
	idleTTL         = 30 * time.Minute
	maxOutputChars  = 30_000
	maxSleep        = 10 * time.Second
	defaultWaitTime = 10 * time.Second
)

// Extra 是某个后端独有的函数（如扩展的 chrome()、工作台的 logs()）；参数是 JS 实参导出后的 Go 值。
// 返回值显式声明是否改动了页面，避免只读调用触发自动 state。
type Extra func(ctx context.Context, args []any) (ExtraResult, error)

// ExtraResult 是后端专属函数的结果：Value 回到 JS，MutatesPage 决定结束后是否自动附带 state，
// Attachments 以图片/资源呈现给模型，不以 base64 文本进入输出。
type ExtraResult struct {
	Value       any
	MutatesPage bool
	Attachments []Attachment
}

// Env 是一次调用的执行环境；Host 与 Extras 的闭包可以携带本轮身份，因此每次调用都重新传入。
type Env struct {
	Host   Host
	Extras map[string]Extra
}

// Result 是一次调用的模型可见结果。
type Result struct {
	Text        string
	Attachments []Attachment
	Failed      bool
}

// Manager 持有全部持久运行时。
type Manager struct {
	mu       sync.Mutex
	sessions map[string]*session
}

// NewManager 创建运行时管理器。
func NewManager() *Manager {
	return &Manager{sessions: make(map[string]*session)}
}

type session struct {
	vm       *goja.Runtime
	gate     chan struct{}
	active   int // 正在等待或执行中的调用数，由 Manager.mu 保护
	lastUsed time.Time
	cell     *cell
	extras   map[string]bool
	finish   func() // 本次调用的结果处理，由 __nexusFinish 在受保护的程序里执行
}

// cell 是一次调用的可变状态；运行时上注册的函数通过 session.cell 读取它。
type cell struct {
	ctx         context.Context
	env         Env
	page        page
	out         strings.Builder
	attachments []Attachment
	acted       bool
	last        string
}

func (c *cell) print(line string) {
	c.out.WriteString(line)
	c.out.WriteByte('\n')
	c.last = line
}

// Run 在 key 对应的持久运行时里执行一段代码。
func (m *Manager) Run(ctx context.Context, key string, env Env, code string, timeout time.Duration) Result {
	if strings.TrimSpace(code) == "" {
		return Result{Text: "code 不能为空", Failed: true}
	}
	if timeout <= 0 {
		timeout = DefaultTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, min(timeout, MaxTimeout))
	defer cancel()

	s := m.acquire(key)
	defer m.release(s)
	select {
	case s.gate <- struct{}{}:
	case <-ctx.Done():
		return Result{Text: "上一段代码仍在这个浏览器会话里运行，等待超时", Failed: true}
	}
	defer func() {
		s.cell = nil
		<-s.gate
	}()

	current := &cell{ctx: ctx, env: env, page: page{host: env.Host}}
	s.cell = current
	s.installExtras(env.Extras)
	echo, err := s.execute(ctx, code)
	failed := err != nil
	if err != nil {
		current.print("Error: " + errorText(err))
	} else if echo != "" && echo != current.last {
		current.print(echo)
	}
	// 动作之后没有再看页面时自动附上最新状态，模型不必为确认结果多一轮调用。
	if current.acted && ctx.Err() == nil {
		if text, stateErr := current.page.state(ctx, 0); stateErr == nil {
			current.print(text)
		} else {
			current.print("(state unavailable: " + stateErr.Error() + ")")
		}
	}
	text := strings.TrimRight(current.out.String(), "\n")
	if text == "" {
		text = "(no output)"
	}
	return Result{Text: clipOutput(text), Attachments: current.attachments, Failed: failed}
}

// Forget 丢弃一个运行时（例如会话结束）。
func (m *Manager) Forget(key string) {
	m.mu.Lock()
	delete(m.sessions, key)
	m.mu.Unlock()
}

func (m *Manager) acquire(key string) *session {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now()
	for other, s := range m.sessions {
		if other != key && s.active == 0 && now.Sub(s.lastUsed) > idleTTL {
			delete(m.sessions, other)
		}
	}
	s, ok := m.sessions[key]
	if !ok {
		s = newSession()
		m.sessions[key] = s
	}
	s.active++
	s.lastUsed = now
	return s
}

func (m *Manager) release(s *session) {
	m.mu.Lock()
	s.active--
	s.lastUsed = time.Now()
	m.mu.Unlock()
}

func newSession() *session {
	s := &session{vm: goja.New(), gate: make(chan struct{}, 1), extras: map[string]bool{}}
	s.vm.SetFieldNameMapper(goja.UncapFieldNameMapper())
	s.install()
	return s
}

// finishProgram 在受保护的 RunProgram 里调用 settle：结算 Promise、导出并格式化结果都可能执行模型代码
// （getter、toJSON、Proxy trap），必须和代码本身一样可被超时打断，抛出的异常也要变成普通错误。
var finishProgram = goja.MustCompile("finish", "__nexusFinish()", false)

var promiseType = reflect.TypeOf((*goja.Promise)(nil))

// execute 改写并运行代码，返回要回显的文本；await 模式返回的 Promise 在运行结束时已结算（宿主函数是同步的）。
func (s *session) execute(ctx context.Context, code string) (string, error) {
	prepared, err := prepareCell(code)
	if err != nil {
		return "", fmt.Errorf("语法错误: %w", err)
	}
	program, err := goja.Compile("cell", prepared, false)
	if err != nil {
		return "", fmt.Errorf("语法错误: %w", err)
	}
	value, err := s.run(ctx, program)
	if err != nil {
		return "", err
	}
	var echo string
	var failure error
	s.finish = func() { echo, failure = s.settle(value) }
	defer func() { s.finish = nil }()
	if _, err := s.run(ctx, finishProgram); err != nil {
		return "", err
	}
	return echo, failure
}

// run 执行一个程序；ctx 结束时打断 JS（包括 JS 调回宿主、宿主再触发的 getter）。
func (s *session) run(ctx context.Context, program *goja.Program) (goja.Value, error) {
	done, watcher := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(watcher)
		select {
		case <-ctx.Done():
			s.vm.Interrupt(ctx.Err())
		case <-done:
		}
	}()
	value, err := s.vm.RunProgram(program)
	close(done)
	<-watcher // 打断协程退出后再清除，避免它在清除之后才打断下一次调用
	s.vm.ClearInterrupt()
	if err != nil {
		var interrupted *goja.InterruptedError
		if errors.As(err, &interrupted) {
			return nil, fmt.Errorf("执行超时或被取消（%v）；页面上已完成的动作不会回滚", interrupted.Value())
		}
		return nil, err
	}
	return value, nil
}

// settle 把代码的结果变成回显文本；只能经 finishProgram 调用。
func (s *session) settle(value goja.Value) (string, error) {
	// 先按导出类型识别 Promise：ExportType 不读属性，普通对象的 getter 只在格式化时执行一次。
	if object, ok := value.(*goja.Object); ok && object.ExportType() == promiseType {
		promise, _ := object.Export().(*goja.Promise)
		switch promise.State() {
		case goja.PromiseStateFulfilled:
			value = promise.Result()
		case goja.PromiseStateRejected:
			return "", rejection(promise.Result())
		default:
			return "", errors.New("代码在等待一个永远不会完成的 Promise：这里没有事件循环与定时器，浏览器函数都是同步的，不需要 await")
		}
	}
	return s.echo(value), nil
}

func (s *session) echo(value goja.Value) string {
	if value == nil || goja.IsUndefined(value) || goja.IsNull(value) {
		return ""
	}
	return formatValue(value)
}

func formatValue(value goja.Value) string {
	if value == nil {
		return "undefined"
	}
	exported := value.Export()
	if text, ok := exported.(string); ok {
		return text
	}
	if _, isFunc := goja.AssertFunction(value); isFunc {
		return value.String()
	}
	encoded, err := json.Marshal(exported)
	if err != nil {
		return value.String()
	}
	return string(encoded)
}

// errorText 把 JS 异常与宿主错误整理成一行：宿主错误只保留消息，脚本错误保留位置。
func errorText(err error) string {
	var exception *goja.Exception
	if !errors.As(err, &exception) {
		return err.Error()
	}
	if goErr := exception.Unwrap(); goErr != nil {
		return goErr.Error()
	}
	return strings.TrimPrefix(exception.Error(), "Error: ")
}

// rejection 把 async 包装里被拒绝的 Promise 原因转成错误。
func rejection(reason goja.Value) error {
	if goErr, ok := exportedError(reason); ok {
		return goErr
	}
	if object, ok := reason.(*goja.Object); ok {
		if stack := object.Get("stack"); stack != nil && !goja.IsUndefined(stack) {
			return errors.New(strings.TrimPrefix(stack.String(), "Error: "))
		}
	}
	return errors.New(strings.TrimPrefix(formatValue(reason), "Error: "))
}

// exportedError 取出宿主错误（NewGoError 把原始 Go 错误放在 value 属性上）。
func exportedError(value goja.Value) (error, bool) {
	object, ok := value.(*goja.Object)
	if !ok {
		return nil, false
	}
	inner := object.Get("value")
	if inner == nil {
		return nil, false
	}
	goErr, ok := inner.Export().(error)
	return goErr, ok
}

func clipOutput(text string) string {
	runes := []rune(text)
	if len(runes) <= maxOutputChars {
		return text
	}
	head := maxOutputChars * 3 / 4
	tail := maxOutputChars - head
	return string(runes[:head]) + fmt.Sprintf("\n... %d characters cut ...\n", len(runes)-head-tail) + string(runes[len(runes)-tail:])
}
