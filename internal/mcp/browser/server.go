// INPUT: 当前 runtime Session/round identity、Agent 工作台身份、两个浏览器后端与 browser action。
// OUTPUT: 浏览器状态、标签页、页面/网络数据、交互结果、截图或 PDF MCP content。
// POS: nexus MCP 中的完整浏览器工具组；target 显式选择后端，任何后端失败都不静默改用另一个。
package browser

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"unicode/utf8"

	sdktool "github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	browsersvc "github.com/nexus-research-lab/nexus/internal/service/browser"
	workbenchsvc "github.com/nexus-research-lab/nexus/internal/service/workbenchbrowser"
)

const (
	// TargetWorkbench 是桌面 App 工作台内置浏览器：与用户共享可见窗格、隔离存储、无用户登录态。
	TargetWorkbench = "workbench"
	// TargetExtension 是用户自己的 Chrome（Nexus Browser 扩展）：真实标签页与用户登录态。
	TargetExtension = "extension"
)

// Context 是当前 round 固化的后端与身份；任一后端为 nil 表示当前部署不提供它。
type Context struct {
	Extension        *browsersvc.Service
	Workbench        *workbenchsvc.Service
	SessionKey       string
	RoundID          string
	SessionLabel     string
	WorkbenchScope   workbenchsvc.Scope
	ResolveCDPAccess func(context.Context) (bool, error)
}

func (c Context) targets() []string {
	var targets []string
	if c.Workbench != nil && c.WorkbenchScope.OwnerUserID != "" && c.WorkbenchScope.AgentID != "" {
		targets = append(targets, TargetWorkbench)
	}
	if c.Extension != nil && strings.TrimSpace(c.SessionKey) != "" && strings.TrimSpace(c.RoundID) != "" {
		targets = append(targets, TargetExtension)
	}
	return targets
}

// BuildTools 为当前 runtime Session 创建浏览器控制工具定义；没有任何可用后端时不挂载。
func BuildTools(scope Context) []sdktool.Tool {
	targets := scope.targets()
	if len(targets) == 0 {
		return nil
	}
	// 默认后端按部署固定（桌面优先工作台），不随连接状态漂移，避免模型在不知情时换到语义不同的浏览器。
	defaultTarget := targets[0]
	return []sdktool.Tool{{
		Name:        "browser",
		Description: describeTool(scope, targets, defaultTarget),
		SearchHint:  "browser chrome web navigate history cdp network snapshot click fill screenshot download tab workbench 浏览器 网页 操作 内置浏览器",
		InputSchema: browserSchema(scope, targets, defaultTarget),
		Annotations: &sdktool.ToolAnnotations{
			Destructive: true,
			OpenWorld:   true,
		},
		Handler: func(ctx context.Context, input map[string]any) (sdktool.ToolResult, error) {
			action := strings.ToLower(strings.TrimSpace(stringInput(input, "action")))
			target := strings.ToLower(strings.TrimSpace(stringInput(input, "target")))
			if target == "" {
				target = defaultTarget
			}
			if !slices.Contains(targets, target) {
				return sdktool.ErrorResult(fmt.Errorf("当前部署不提供 target=%s；可用后端: %s", target, strings.Join(targets, ", "))), nil
			}
			if action == "status" {
				return sdktool.StructuredJSONResult(status(scope, targets, defaultTarget)), nil
			}
			params := make(map[string]any, len(input))
			for key, value := range input {
				if key != "target" {
					params[key] = value
				}
			}
			var (
				result map[string]any
				err    error
			)
			if target == TargetWorkbench {
				result, err = scope.Workbench.Execute(ctx, scope.WorkbenchScope, action, params)
			} else {
				result, err = executeExtension(ctx, scope, action, params)
			}
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			return renderResult(action, result), nil
		},
	}}
}

func executeExtension(ctx context.Context, scope Context, action string, input map[string]any) (map[string]any, error) {
	allowCDP := false
	if action == "cdp" && scope.ResolveCDPAccess != nil {
		var err error
		if allowCDP, err = scope.ResolveCDPAccess(ctx); err != nil {
			return nil, err
		}
	}
	return scope.Extension.Execute(ctx, scope.SessionKey, scope.RoundID, scope.SessionLabel, action, input, allowCDP)
}

// status 同时报告两个后端，便于模型在所选后端不可用时如实告诉用户。
func status(scope Context, targets []string, defaultTarget string) map[string]any {
	result := map[string]any{"default_target": defaultTarget, "targets": targets}
	if slices.Contains(targets, TargetWorkbench) {
		result[TargetWorkbench] = scope.Workbench.Status(scope.WorkbenchScope.OwnerUserID)
	}
	if slices.Contains(targets, TargetExtension) {
		result[TargetExtension] = scope.Extension.Status()
	}
	return result
}

func describeTool(scope Context, targets []string, defaultTarget string) string {
	var builder strings.Builder
	builder.WriteString("控制浏览器：标签页、导航、页面内容、可访问性快照、CSS/ref 与坐标交互、JavaScript、控制台、截图等。" +
		"页面点击统一使用 click，不要用 evaluate 调用 element.click() 绕过输入。" +
		"连续且无需读取中间结果的操作使用 batch，末尾会返回一次快照。" +
		"snapshot 默认返回相对上一版的增量；操作后再取新快照，不要在无变化时重复调用。\n\n")
	builder.WriteString("target 选择后端（省略时用 " + defaultTarget + "）：\n")
	for _, target := range targets {
		switch target {
		case TargetWorkbench:
			builder.WriteString("- workbench：Nexus 桌面 App 右侧工作台的内置浏览器，用户能实时看到同一窗格。隔离存储，没有用户的登录态。" +
				"适合打开本地 dev server 或刚生成的网页做验收、读 DOM/控制台、截图。只能打开 http/https。")
			if scope.Workbench.Available(scope.WorkbenchScope.OwnerUserID) {
				builder.WriteString("当前：已连接。\n")
			} else {
				builder.WriteString("当前：未连接（用户没有打开桌面 App 主窗口）。\n")
			}
			if unsupported := workbenchGaps(); len(unsupported) > 0 && slices.Contains(targets, TargetExtension) {
				builder.WriteString("  workbench 不支持：" + strings.Join(unsupported, ", ") + "。\n")
			}
		case TargetExtension:
			builder.WriteString("- extension：用户自己的 Chrome（Nexus Browser 扩展），带用户登录态和真实标签页，支持 CDP/网络/下载等完整能力。" +
				"只在用户要求用他们的 Chrome、或任务需要用户已登录的网站时使用。")
			if connected, _ := scope.Extension.Status()["connected"].(bool); connected {
				builder.WriteString("当前：已连接。\n")
			} else {
				builder.WriteString("当前：扩展未连接。\n")
			}
		}
	}
	if len(targets) > 1 {
		builder.WriteString("所选后端不可用时会直接报错：不要自行改用另一个后端，先告诉用户并询问是否切换，因为两者的登录态与可见性不同。")
	}
	return builder.String()
}

// workbenchGaps 返回扩展支持而工作台不支持的 action，写进描述让模型提前选对后端。
func workbenchGaps() []string {
	supported := workbenchsvc.SupportedActions()
	var gaps []string
	for _, action := range browsersvc.SupportedActions() {
		if action != "status" && !slices.Contains(supported, action) {
			gaps = append(gaps, action)
		}
	}
	return gaps
}

func schemaActions(targets []string) []string {
	if slices.Contains(targets, TargetExtension) {
		return browsersvc.SupportedActions()
	}
	return append([]string{"status"}, workbenchsvc.SupportedActions()...)
}

func schemaBatchActions(targets []string) []string {
	if slices.Contains(targets, TargetExtension) {
		return browsersvc.BatchActions()
	}
	return workbenchsvc.BatchActions()
}

func stringInput(input map[string]any, key string) string {
	value, _ := input[key].(string)
	return value
}

func browserSchema(_ Context, targets []string, defaultTarget string) map[string]any {
	actions := schemaActions(targets)
	commandValues, actionAlternatives := browserCommandConstraints(actions)
	return map[string]any{
		"type": "object",
		"properties": map[string]any{
			"action": map[string]any{
				"type":        "string",
				"enum":        actions,
				"description": "执行一个 action；连续且不需要中间结果的交互用 batch。页面交互优先先用 snapshot 获取最新 @e ref，再调用固定动作；固定动作无法完成时才使用 evaluate 或 cdp。",
			},
			"target": map[string]any{
				"type": "string", "enum": targets,
				"description": "浏览器后端，省略时为 " + defaultTarget + "；见工具描述，后端不可用时先询问用户，不要自行切换。",
			},
			"actions": map[string]any{
				"type": "array", "minItems": 1, "maxItems": browsersvc.MaxBatchActions,
				"description": "batch 的有序动作；每项直接平铺同一 browser 工具的参数。读取、调试、截图、下载和 batch 本身不能嵌套。",
				"items": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"action": map[string]any{"type": "string", "enum": schemaBatchActions(targets)},
					},
					"required":             []string{"action"},
					"additionalProperties": true,
				},
			},
			"snapshot_after": map[string]any{
				"type": "boolean", "description": "batch 完成后是否返回最终 AX 快照，默认 true。",
			},
			"url": map[string]any{
				"type": "string", "description": "navigate/download 的目标 URL，或 find_tab/wait_for_url 的 URL、主机名或通配模式。",
			},
			"new_tab": map[string]any{
				"type": "boolean", "description": "navigate 是否新建并保留当前标签页。",
			},
			"active": map[string]any{
				"type": "boolean", "description": "find_tab 是否允许借用当前前台标签页。",
			},
			"tab_ref": map[string]any{
				"type": "string", "description": "attach_tab 使用的不透明标签页引用；只能取自最近一次 list_tabs 结果。",
			},
			"mark": map[string]any{
				"type": "string", "enum": []string{"none", "deliverable", "handoff"},
				"description": "mark_tab 设置本轮结束策略：deliverable 保留页面并交还用户，handoff 留给下一轮继续控制，none 恢复默认。",
			},
			"scope": map[string]any{
				"type": "string", "enum": []string{"session", "all"},
				"description": "list_tabs 列出当前 Session 或全部浏览器标签页。",
			},
			"query": map[string]any{
				"type": "string", "description": "history/downloads 的可选搜索文本。",
			},
			"start_time": map[string]any{
				"type": "number", "minimum": 0, "description": "history 起始 Unix 毫秒时间戳。",
			},
			"end_time": map[string]any{
				"type": "number", "minimum": 0, "description": "history 结束 Unix 毫秒时间戳。",
			},
			"max_results": map[string]any{
				"type": "integer", "minimum": 1, "maximum": 1000,
				"description": "history、console 或 downloads 最大返回数量。",
			},
			"code": map[string]any{
				"type": "string", "description": "evaluate 执行的一段有效 JavaScript；返回 Promise 时会等待其完成。页面点击必须使用 click，不要在此调用 element.click()。",
			},
			"cmd": map[string]any{
				"type":        "string",
				"enum":        commandValues,
				"description": "子命令；必须与 action 对应：network=start|stop|list|detail，console=start|stop|list，dialog=get|accept|dismiss，downloads=list|wait|show，clipboard=read|write。",
			},
			"filter": map[string]any{
				"type": "string", "description": "network/console list 的可选文本过滤条件。",
			},
			"request_id": map[string]any{
				"type": "string", "description": "network detail 的请求 ID。",
			},
			"selector": map[string]any{
				"type": "string", "description": "CSS selector 或 snapshot 返回的 @e 引用。多数 DOM/鼠标动作使用。",
			},
			"ref": map[string]any{
				"type": "string", "description": "selector 的兼容别名。",
			},
			"target_selector": map[string]any{
				"type": "string", "description": "drag 的目标 CSS selector 或 @e 引用。",
			},
			"value": map[string]any{
				"type": "string", "description": "fill/select_option 写入的值；空字符串可用于清空。",
			},
			"values": map[string]any{
				"type": "array", "items": map[string]any{"type": "string"},
				"description": "select_option 选择的一个或多个值。",
			},
			"state": map[string]any{
				"type": "string", "enum": []string{"attached", "detached", "visible", "hidden"},
				"description": "wait_for 等待的元素状态。",
			},
			"timeout_ms": map[string]any{
				"type": "integer", "minimum": 100, "maximum": 80000,
				"description": "evaluate、wait_for、wait_for_url 或 downloads wait 的整条调用预算（包含排队）；超时后先核对页面，不自动重试。",
			},
			"page_format": map[string]any{
				"type": "string", "enum": []string{"text", "html"},
				"description": "page_content 返回纯文本或 HTML。",
			},
			"max_chars": map[string]any{
				"type": "integer", "minimum": 1, "maximum": browsersvc.MaxPageContentChars,
				"description": "page_content 最大字符数，默认 12000；优先用 selector 缩小范围。",
			},
			"method": map[string]any{
				"type": "string", "description": "cdp 调用的方法名。",
			},
			"params": map[string]any{
				"type": "object", "description": "cdp 调用参数。", "additionalProperties": true,
			},
			"text": map[string]any{
				"type": "string", "description": "key_type、wait_for 或 clipboard write 使用的文本。",
			},
			"keys": map[string]any{
				"type": "string", "description": "send_keys 的按键序列，例如 Mod+A Enter 或 Shift+Tab。",
			},
			"key": map[string]any{
				"type": "string", "description": "press_key 的兼容单键参数。",
			},
			"repeat": map[string]any{
				"type": "integer", "minimum": 1, "maximum": 100, "description": "send_keys 重复次数。",
			},
			"x":       map[string]any{"type": "number", "description": "鼠标动作的视口 X 坐标。"},
			"y":       map[string]any{"type": "number", "description": "鼠标动作的视口 Y 坐标。"},
			"from_x":  map[string]any{"type": "number", "description": "drag 起点 X 坐标。"},
			"from_y":  map[string]any{"type": "number", "description": "drag 起点 Y 坐标。"},
			"to_x":    map[string]any{"type": "number", "description": "drag 终点 X 坐标。"},
			"to_y":    map[string]any{"type": "number", "description": "drag 终点 Y 坐标。"},
			"delta_x": map[string]any{"type": "number", "description": "scroll 横向滚动量。"},
			"delta_y": map[string]any{"type": "number", "description": "scroll 纵向滚动量。"},
			"steps": map[string]any{
				"type": "integer", "minimum": 1, "maximum": 100, "description": "drag 插值步数。",
			},
			"button": map[string]any{
				"type": "string", "enum": []string{"left", "middle", "right", "back", "forward"},
				"description": "mouse_click/double_click 使用的鼠标按钮。",
			},
			"click_count": map[string]any{
				"type": "integer", "minimum": 1, "maximum": 3, "description": "mouse_click 点击次数。",
			},
			"format": map[string]any{
				"type": "string", "enum": []string{"png", "jpeg"}, "description": "screenshot 图像格式。",
			},
			"quality": map[string]any{
				"type": "integer", "minimum": 0, "maximum": 100, "description": "JPEG 截图质量。",
			},
			"full_page": map[string]any{
				"type": "boolean", "description": "screenshot 是否捕获完整页面。",
			},
			"full": map[string]any{
				"type": "boolean", "description": "snapshot 或 batch 最终快照是否强制返回完整 AX 树；默认在合适时返回相对上一版的增量。",
			},
			"paper_format": map[string]any{
				"type": "string", "enum": []string{"letter", "legal", "a4", "a3", "tabloid"},
				"description": "save_as_pdf 纸张规格。",
			},
			"scale": map[string]any{
				"type": "number", "minimum": 0.1, "maximum": 2, "description": "PDF 缩放比例。",
			},
			"landscape": map[string]any{
				"type": "boolean", "description": "PDF 是否横向。",
			},
			"print_background": map[string]any{
				"type": "boolean", "description": "PDF 是否打印页面背景。",
			},
			"file_name": map[string]any{
				"type": "string", "description": "PDF 或 download 文件名。",
			},
			"save_as": map[string]any{
				"type": "boolean", "description": "download 是否弹出另存为窗口。",
			},
			"download_id": map[string]any{
				"type": "integer", "minimum": 1, "description": "downloads wait/show 使用的下载 ID。",
			},
			"download_state": map[string]any{
				"type": "string", "enum": []string{"in_progress", "complete", "interrupted"},
				"description": "downloads list 的状态过滤。",
			},
			"prompt_text": map[string]any{
				"type": "string", "description": "dialog accept 提交给 prompt 的文本。",
			},
			"files": map[string]any{
				"type": "array", "minItems": 1, "items": map[string]any{"type": "string"},
				"description": "upload 写入 file input 的本机绝对路径。",
			},
		},
		"anyOf":                actionAlternatives,
		"required":             []string{"action"},
		"additionalProperties": false,
	}
}

func browserCommandConstraints(actions []string) ([]string, []any) {
	definitions := []struct {
		action   string
		commands []string
	}{
		{action: "network", commands: []string{"start", "stop", "list", "detail"}},
		{action: "console", commands: []string{"start", "stop", "list"}},
		{action: "dialog", commands: []string{"get", "accept", "dismiss"}},
		{action: "downloads", commands: []string{"list", "wait", "show"}},
		{action: "clipboard", commands: []string{"read", "write"}},
	}
	commandActions := make(map[string]struct{}, len(definitions))
	commandSet := make(map[string]struct{})
	commandValues := make([]string, 0)
	alternatives := make([]any, 0, len(definitions)+1)
	for _, definition := range definitions {
		commandActions[definition.action] = struct{}{}
		if !slices.Contains(actions, definition.action) {
			continue
		}
		for _, command := range definition.commands {
			if _, exists := commandSet[command]; exists {
				continue
			}
			commandSet[command] = struct{}{}
			commandValues = append(commandValues, command)
		}
		alternatives = append(alternatives, map[string]any{
			"properties": map[string]any{
				"action": map[string]any{"type": "string", "enum": []string{definition.action}},
				"cmd":    map[string]any{"type": "string", "enum": definition.commands},
			},
			"required": []string{"action", "cmd"},
		})
	}

	plainActions := make([]string, 0)
	for _, action := range actions {
		if _, usesCommand := commandActions[action]; !usesCommand && action != "batch" {
			plainActions = append(plainActions, action)
		}
	}
	plainAlternative := map[string]any{
		"properties": map[string]any{
			"action": map[string]any{"type": "string", "enum": plainActions},
		},
		"required": []string{"action"},
	}
	batchAlternative := map[string]any{
		"properties": map[string]any{
			"action": map[string]any{"type": "string", "enum": []string{"batch"}},
		},
		"required": []string{"action", "actions"},
	}
	return commandValues, append([]any{plainAlternative, batchAlternative}, alternatives...)
}

func renderResult(action string, result map[string]any) sdktool.ToolResult {
	switch action {
	case "batch":
		return batchResult(result)
	case "snapshot":
		return compactTextResult(result, "snapshot", browsersvc.MaxSnapshotTextBytes)
	case "page_content":
		return compactTextResult(result, "content", 0)
	case "screenshot":
		return binaryResult(result, "image")
	case "save_as_pdf":
		return binaryResult(result, "resource")
	default:
		return sdktool.StructuredJSONResult(result)
	}
}

func batchResult(result map[string]any) sdktool.ToolResult {
	metadata := withoutKey(result, "final_snapshot")
	payload, err := json.Marshal(metadata)
	if err != nil {
		return sdktool.ErrorResult(err)
	}
	text := string(payload)
	if snapshot, ok := result["final_snapshot"].(map[string]any); ok {
		snapshotText, err := compactModelText(snapshot, "snapshot", browsersvc.MaxSnapshotTextBytes)
		if err != nil {
			return sdktool.ErrorResult(err)
		}
		text += "\n" + snapshotText
	}
	return sdktool.ToolResult{
		Content:           []map[string]any{{"type": "text", "text": text}},
		StructuredContent: result,
	}
}

func compactTextResult(result map[string]any, bodyKey string, maxBytes int) sdktool.ToolResult {
	text, err := compactModelText(result, bodyKey, maxBytes)
	if err != nil {
		return sdktool.ErrorResult(err)
	}
	return sdktool.ToolResult{
		Content:           []map[string]any{{"type": "text", "text": text}},
		StructuredContent: result,
	}
}

func compactModelText(result map[string]any, bodyKey string, maxBytes int) (string, error) {
	metadata := withoutKey(result, bodyKey)
	body, _ := result[bodyKey].(string)
	if maxBytes > 0 {
		var truncated bool
		body, truncated = boundedText(body, maxBytes)
		if truncated {
			metadata["model_text_truncated"] = true
		}
	}
	payload, err := json.Marshal(metadata)
	if err != nil || body == "" {
		return string(payload), err
	}
	return string(payload) + "\n" + body, nil
}

func withoutKey(result map[string]any, excluded string) map[string]any {
	metadata := make(map[string]any, len(result))
	for key, value := range result {
		if key != excluded {
			metadata[key] = value
		}
	}
	return metadata
}

func boundedText(text string, maxBytes int) (string, bool) {
	if len(text) <= maxBytes {
		return text, false
	}
	end := maxBytes
	for end > 0 && !utf8.ValidString(text[:end]) {
		end--
	}
	if lineEnd := strings.LastIndexByte(text[:end], '\n'); lineEnd > 0 {
		end = lineEnd
	}
	return strings.TrimSpace(text[:end]), true
}

func binaryResult(result map[string]any, contentType string) sdktool.ToolResult {
	data, _ := result["data"].(string)
	mimeType, _ := result["mime_type"].(string)
	if strings.TrimSpace(data) == "" || strings.TrimSpace(mimeType) == "" {
		return sdktool.ErrorResult(errors.New("Browser 二进制结果缺少数据"))
	}
	metadata := make(map[string]any, len(result)-1)
	for key, value := range result {
		if key != "data" {
			metadata[key] = value
		}
	}
	payload, err := json.Marshal(metadata)
	if err != nil {
		return sdktool.ErrorResult(err)
	}
	content := map[string]any{"type": "image", "data": data, "mimeType": mimeType}
	if contentType == "resource" {
		fileName, _ := result["file_name"].(string)
		content = map[string]any{
			"type": "resource",
			"resource": map[string]any{
				"uri":      "nexus://browser/pdf/" + url.PathEscape(fileName),
				"mimeType": mimeType,
				"blob":     data,
			},
		}
	}
	return sdktool.ToolResult{
		Content:           []map[string]any{content, {"type": "text", "text": string(payload)}},
		StructuredContent: metadata,
	}
}
