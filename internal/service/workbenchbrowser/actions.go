// INPUT: mcp/browser 透传的模型 action 与参数、当前 Agent Scope。
// OUTPUT: 与扩展后端尽量同形的结果（快照/正文/截图/状态），不支持的 action 给出改用 target=extension 的明确错误。
// POS: 工作台浏览器的动作表；所有页面交互都折叠成「下发 agent_runtime.js + 调用 run(action, params)」一条统一路径。
package workbenchbrowser

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
	"time"
)

// MaxBatchActions 与扩展后端保持一致。
const MaxBatchActions = 20

const (
	defaultWaitTimeout = 10 * time.Second
	waitPollInterval   = 250 * time.Millisecond
	// runtimeSlack 让页面侧等待先于传输预算结束，返回明确错误而不是「结果未知」。
	runtimeSlack = 500 * time.Millisecond
)

//go:embed agent_runtime.js
var agentRuntimeSource string

type actionHandler func(ctx context.Context, s *Service, scope Scope, input map[string]any) (map[string]any, error)

// pageActions 由 agent_runtime.js 的 run(action, params) 在页面内完成，Go 侧只负责下发。
var pageActions = []string{
	"page_content", "wait_for", "click", "double_click", "mouse_click", "hover", "mouse_move",
	"fill", "check", "uncheck", "select_option", "scroll", "key_type", "send_keys", "press_key",
}

var batchActions = []string{
	"navigate", "back", "forward", "reload", "wait_for", "wait_for_url", "click", "double_click",
	"mouse_click", "hover", "mouse_move", "fill", "check", "uncheck", "select_option", "scroll",
	"key_type", "send_keys", "press_key",
}

// actionTable 在 init 中构建：batch 经 Execute 回到动作表，包级初始化会形成环。
var actionTable map[string]actionHandler

func init() { actionTable = buildActionTable() }

func buildActionTable() map[string]actionHandler {
	table := map[string]actionHandler{
		"navigate":     navigate,
		"back":         historyAction("back"),
		"forward":      historyAction("forward"),
		"reload":       historyAction("reload"),
		"list_tabs":    listTabs,
		"snapshot":     snapshot,
		"wait_for_url": waitForURL,
		"evaluate":     evaluate,
		"console":      consoleAction,
		"screenshot":   screenshot,
		"close_tab":    closePane,
		"close":        closePane,
		"batch":        batch,
	}
	for _, action := range pageActions {
		table[action] = pageAction(action)
	}
	return table
}

// SupportedActions 返回工作台后端可执行的 action（status 由调用方合并两个后端的状态）。
func SupportedActions() []string {
	actions := slices.Collect(maps.Keys(actionTable))
	slices.Sort(actions)
	return actions
}

// BatchActions 返回工作台 batch 可串行执行的动作。
func BatchActions() []string {
	return slices.Clone(batchActions)
}

// Execute 执行一个模型 action。
func (s *Service) Execute(ctx context.Context, scope Scope, action string, input map[string]any) (map[string]any, error) {
	if s == nil {
		return nil, ErrHostUnavailable
	}
	if !scope.valid() {
		return nil, errors.New("工作台浏览器缺少 owner/Agent 身份")
	}
	action = strings.ToLower(strings.TrimSpace(action))
	handler, ok := actionTable[action]
	if !ok {
		return nil, fmt.Errorf("工作台内置浏览器不支持 %s；需要该能力时请改用 target=extension（用户自己的 Chrome）", action)
	}
	return handler(ctx, s, scope, input)
}

// Status 返回该 owner 的工作台浏览器可用性。
func (s *Service) Status(owner string) map[string]any {
	return map[string]any{
		"available":        s.Available(owner),
		"protocol_version": ProtocolVersion,
	}
}

func navigate(ctx context.Context, s *Service, scope Scope, input map[string]any) (map[string]any, error) {
	url := stringArg(input, "url")
	if url == "" {
		return nil, errors.New("navigate 需要 url")
	}
	s.forgetSnapshot(scope)
	return s.call(ctx, scope, "navigate", map[string]any{"url": url}, defaultCommandTimeout)
}

func historyAction(direction string) actionHandler {
	return func(ctx context.Context, s *Service, scope Scope, _ map[string]any) (map[string]any, error) {
		s.forgetSnapshot(scope)
		return s.call(ctx, scope, "history", map[string]any{"direction": direction}, defaultCommandTimeout)
	}
}

func listTabs(ctx context.Context, s *Service, scope Scope, _ map[string]any) (map[string]any, error) {
	state, err := s.call(ctx, scope, "state", nil, defaultCommandTimeout)
	if err != nil {
		return nil, err
	}
	tabs := []any{}
	if open, _ := state["open"].(bool); open {
		tabs = append(tabs, state)
	}
	return map[string]any{"tabs": tabs, "count": len(tabs)}, nil
}

func closePane(ctx context.Context, s *Service, scope Scope, _ map[string]any) (map[string]any, error) {
	s.forgetSnapshot(scope)
	return s.call(ctx, scope, "close", nil, defaultCommandTimeout)
}

func screenshot(ctx context.Context, s *Service, scope Scope, input map[string]any) (map[string]any, error) {
	params := map[string]any{"format": "png"}
	if format := strings.ToLower(stringArg(input, "format")); format == "jpeg" {
		params["format"] = format
	}
	if quality, ok := input["quality"]; ok {
		params["quality"] = quality
	}
	if full, _ := input["full_page"].(bool); full {
		return nil, errors.New("工作台内置浏览器只能截取可见视口；需要整页截图请改用 target=extension")
	}
	return s.call(ctx, scope, "screenshot", params, defaultCommandTimeout)
}

// snapshot 在页面内生成可访问性树，相对上一版的增量在服务端计算，与扩展后端的 snapshot_type 语义一致。
func snapshot(ctx context.Context, s *Service, scope Scope, input map[string]any) (map[string]any, error) {
	result, err := s.runPage(ctx, scope, "snapshot", input, defaultCommandTimeout)
	if err != nil {
		return nil, err
	}
	text, _ := result["snapshot"].(string)
	lines := strings.Split(text, "\n")
	if text == "" {
		lines = nil
	}
	previous := s.rememberSnapshot(scope, lines)
	full, _ := input["full"].(bool)
	maps.Copy(result, snapshotRevision(text, lines, previous, full))
	return result, nil
}

func snapshotRevision(text string, lines []string, previous []string, full bool) map[string]any {
	if previous == nil || full {
		return map[string]any{"snapshot": text, "snapshot_type": "full"}
	}
	var diff []string
	for _, line := range lineDifference(previous, lines) {
		diff = append(diff, "- "+line)
	}
	for _, line := range lineDifference(lines, previous) {
		diff = append(diff, "+ "+line)
	}
	if len(diff) == 0 {
		return map[string]any{"snapshot": "No accessibility changes.", "snapshot_type": "unchanged"}
	}
	joined := strings.Join(diff, "\n")
	if len(joined) >= len(text) {
		return map[string]any{"snapshot": text, "snapshot_type": "full"}
	}
	return map[string]any{"snapshot": joined, "snapshot_type": "diff"}
}

// lineDifference 返回 left 中按多重集语义不在 right 里的行，保持原顺序。
func lineDifference(left []string, right []string) []string {
	counts := make(map[string]int, len(right))
	for _, line := range right {
		counts[line]++
	}
	var out []string
	for _, line := range left {
		if counts[line] > 0 {
			counts[line]--
			continue
		}
		out = append(out, line)
	}
	return out
}

func pageAction(action string) actionHandler {
	return func(ctx context.Context, s *Service, scope Scope, input map[string]any) (map[string]any, error) {
		return s.runPage(ctx, scope, action, input, waitBudget(input, defaultCommandTimeout))
	}
}

// runPage 是所有页面侧动作的唯一路径：在隔离 world 中加载运行时并调用 run(action, params)。
func (s *Service) runPage(
	ctx context.Context,
	scope Scope,
	action string,
	input map[string]any,
	timeout time.Duration,
) (map[string]any, error) {
	params := make(map[string]any, len(input))
	for key, value := range input {
		if key != "action" && key != "target" {
			params[key] = value
		}
	}
	params["timeout_ms"] = max(0, (timeout - runtimeSlack).Milliseconds())
	actionJSON, _ := json.Marshal(action)
	paramsJSON, err := json.Marshal(params)
	if err != nil {
		return nil, fmt.Errorf("%s 参数无法序列化: %w", action, err)
	}
	script := agentRuntimeSource +
		"\nreturn JSON.stringify(await __nexusAgentRuntime.run(" + string(actionJSON) + ", " + string(paramsJSON) + "));"
	return s.evaluateScript(ctx, scope, script, "isolated", timeout)
}

// evaluate 在页面 world 执行模型给出的表达式，语义对齐扩展后端的 Runtime.evaluate（返回 Promise 时等待）。
func evaluate(ctx context.Context, s *Service, scope Scope, input map[string]any) (map[string]any, error) {
	code := stringArg(input, "code")
	if code == "" {
		return nil, errors.New("evaluate 需要 code")
	}
	codeJSON, _ := json.Marshal(code)
	script := "const __value = await (0, eval)(" + string(codeJSON) + ");\n" +
		"try { return JSON.stringify({ value: __value === undefined ? null : __value, type: typeof __value }); }\n" +
		"catch (error) { return JSON.stringify({ value: String(__value), type: typeof __value, description: 'non-serializable' }); }"
	return s.evaluateScript(ctx, scope, script, "page", waitBudget(input, defaultCommandTimeout))
}

// consoleAction 读取宿主在 document-start 注入的页面控制台缓冲；捕获常开，start/stop 只为与扩展协议同形。
func consoleAction(ctx context.Context, s *Service, scope Scope, input map[string]any) (map[string]any, error) {
	switch command := stringArg(input, "cmd"); command {
	case "start", "stop":
		return map[string]any{"capturing": true, "note": "工作台浏览器始终捕获控制台，无需 start/stop"}, nil
	case "list":
	default:
		return nil, errors.New("console 需要 cmd=start|stop|list")
	}
	filterJSON, _ := json.Marshal(stringArg(input, "filter"))
	limit := 100
	if value, ok := numberArg(input, "max_results"); ok && value > 0 {
		limit = min(int(value), 1000)
	}
	script := fmt.Sprintf(`const buffer = globalThis[Symbol.for("nexus.agent.console")];
if (!buffer) { return JSON.stringify({ capturing: false, entries: [], note: "当前页面没有控制台捕获（页面在宿主注入前已加载）；reload 后重试" }); }
const filter = %s.toLowerCase();
const entries = buffer.filter((entry) => !filter || entry.text.toLowerCase().includes(filter)).slice(-%d);
return JSON.stringify({ capturing: true, count: entries.length, entries });`, filterJSON, limit)
	return s.evaluateScript(ctx, scope, script, "page", defaultCommandTimeout)
}

// evaluateScript 下发函数体脚本；脚本必须返回 JSON 字符串，宿主原样回传在 value 字段。
func (s *Service) evaluateScript(
	ctx context.Context,
	scope Scope,
	script string,
	world string,
	timeout time.Duration,
) (map[string]any, error) {
	raw, err := s.call(ctx, scope, "evaluate", map[string]any{"script": script, "world": world}, timeout)
	if err != nil {
		return nil, err
	}
	encoded, _ := raw["value"].(string)
	if encoded == "" {
		return map[string]any{}, nil
	}
	var decoded any
	if err := json.Unmarshal([]byte(encoded), &decoded); err != nil {
		return nil, fmt.Errorf("工作台浏览器返回了无法解析的结果: %w", err)
	}
	result, ok := decoded.(map[string]any)
	if !ok {
		return map[string]any{"value": decoded}, nil
	}
	if message, _ := result["error"].(string); message != "" && len(result) == 1 {
		return nil, errors.New(message)
	}
	return result, nil
}

// waitForURL 在服务端轮询宿主状态：导航会销毁页面脚本上下文，不能在页面内等待。
func waitForURL(ctx context.Context, s *Service, scope Scope, input map[string]any) (map[string]any, error) {
	pattern := stringArg(input, "url")
	if pattern == "" {
		return nil, errors.New("wait_for_url 需要 url")
	}
	matcher, err := urlMatcher(pattern)
	if err != nil {
		return nil, err
	}
	waitCtx, cancel := context.WithTimeout(ctx, waitBudget(input, defaultWaitTimeout))
	defer cancel()
	for {
		state, err := s.call(waitCtx, scope, "state", nil, defaultCommandTimeout)
		if err != nil {
			return nil, err
		}
		current, _ := state["url"].(string)
		if loading, _ := state["loading"].(bool); !loading && matcher(current) {
			s.forgetSnapshot(scope)
			return state, nil
		}
		select {
		case <-waitCtx.Done():
			return nil, fmt.Errorf("wait_for_url 超时：当前 URL 为 %q", current)
		case <-time.After(waitPollInterval):
		}
	}
}

// urlMatcher 支持 * 通配；无通配时按子串匹配（可传完整 URL、主机名或路径片段）。
func urlMatcher(pattern string) (func(string) bool, error) {
	if !strings.Contains(pattern, "*") {
		return func(url string) bool { return strings.Contains(url, pattern) }, nil
	}
	parts := strings.Split(pattern, "*")
	for index, part := range parts {
		parts[index] = regexp.QuoteMeta(part)
	}
	expression, err := regexp.Compile("^" + strings.Join(parts, ".*") + "$")
	if err != nil {
		return nil, fmt.Errorf("wait_for_url 的通配模式无效: %w", err)
	}
	return expression.MatchString, nil
}

func batch(ctx context.Context, s *Service, scope Scope, input map[string]any) (map[string]any, error) {
	steps, names, err := parseBatch(input["actions"])
	if err != nil {
		return nil, err
	}
	for index, step := range steps {
		if _, err := s.Execute(ctx, scope, names[index], step); err != nil {
			return nil, fmt.Errorf("batch 第 %d/%d 个动作 %s 失败；前 %d 个动作已完成: %w",
				index+1, len(steps), names[index], index, err)
		}
	}
	result := map[string]any{"completed": len(steps), "actions": names}
	if after, ok := input["snapshot_after"].(bool); ok && !after {
		return result, nil
	}
	final, err := snapshot(ctx, s, scope, map[string]any{"full": input["full"]})
	if err != nil {
		result["snapshot_error"] = err.Error()
		return result, nil
	}
	result["final_snapshot"] = final
	return result, nil
}

func parseBatch(value any) ([]map[string]any, []string, error) {
	items, ok := value.([]any)
	if !ok || len(items) == 0 || len(items) > MaxBatchActions {
		return nil, nil, fmt.Errorf("batch 需要 1 到 %d 个动作对象", MaxBatchActions)
	}
	steps := make([]map[string]any, len(items))
	names := make([]string, len(items))
	for index, item := range items {
		step, ok := item.(map[string]any)
		if !ok {
			return nil, nil, errors.New("batch 的 actions 必须是对象数组")
		}
		name := strings.ToLower(stringArg(step, "action"))
		if !slices.Contains(batchActions, name) {
			return nil, nil, fmt.Errorf("batch 第 %d 个 action 不支持: %s", index+1, name)
		}
		steps[index], names[index] = step, name
	}
	return steps, names, nil
}

func waitBudget(input map[string]any, fallback time.Duration) time.Duration {
	if value, ok := numberArg(input, "timeout_ms"); ok && value > 0 {
		return min(time.Duration(value)*time.Millisecond, maxCommandTimeout)
	}
	return fallback
}

func stringArg(input map[string]any, key string) string {
	value, _ := input[key].(string)
	return strings.TrimSpace(value)
}

func numberArg(input map[string]any, key string) (float64, bool) {
	switch value := input[key].(type) {
	case float64:
		return value, true
	case int:
		return float64(value), true
	case int64:
		return float64(value), true
	case json.Number:
		parsed, err := value.Float64()
		return parsed, err == nil
	}
	return 0, false
}
