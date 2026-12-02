// INPUT: 当前 runtime Session/round identity、Agent 工作台身份、两个浏览器后端、持久代码运行时与模型代码。
// OUTPUT: 单个 browser 工具：代码执行的文本输出（动作结果行、print、自动附带的页面状态）与截图。
// POS: nexus MCP 中的浏览器代码模式入口；target 显式选择后端，任何后端失败都不静默改用另一个。
package browser

import (
	"context"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"time"

	sdktool "github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
	browsersvc "github.com/nexus-research-lab/nexus/internal/service/browser"
	"github.com/nexus-research-lab/nexus/internal/service/browsercode"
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
	Runtime          *browsercode.Manager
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

// BuildTools 为当前 runtime Session 创建浏览器工具定义；没有可用后端或运行时时不挂载。
func BuildTools(scope Context) []sdktool.Tool {
	targets := scope.targets()
	if len(targets) == 0 || scope.Runtime == nil {
		return nil
	}
	// 默认后端按部署固定（桌面优先工作台），不随连接状态漂移，避免模型在不知情时换到语义不同的浏览器。
	defaultTarget := targets[0]
	return []sdktool.Tool{{
		Name:        "browser",
		Description: describeTool(scope, targets, defaultTarget),
		SearchHint:  "browser chrome web navigate click type screenshot javascript tab workbench 浏览器 网页 操作 内置浏览器",
		InputSchema: browserSchema(targets, defaultTarget),
		Annotations: &sdktool.ToolAnnotations{
			Destructive: true,
			OpenWorld:   true,
		},
		Handler: func(ctx context.Context, input map[string]any) (sdktool.ToolResult, error) {
			target := strings.ToLower(strings.TrimSpace(stringInput(input, "target")))
			if target == "" {
				target = defaultTarget
			}
			if !slices.Contains(targets, target) {
				return sdktool.ErrorResult(fmt.Errorf("当前部署不提供 target=%s；可用后端: %s", target, strings.Join(targets, ", "))), nil
			}
			key, env, err := scope.environment(ctx, target)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			timeout := browsercode.DefaultTimeout
			switch milliseconds := input["timeout_ms"].(type) {
			case float64:
				timeout = time.Duration(milliseconds) * time.Millisecond
			case int:
				timeout = time.Duration(milliseconds) * time.Millisecond
			}
			return render(scope.Runtime.Run(ctx, key, env, stringInput(input, "code"), timeout)), nil
		},
	}}
}

// environment 按 target 组装运行时键与本次调用的宿主；两个后端各有独立的持久变量。
func (c Context) environment(ctx context.Context, target string) (string, browsercode.Env, error) {
	if target == TargetWorkbench {
		host, err := c.Workbench.Host(c.WorkbenchScope)
		if err != nil {
			return "", browsercode.Env{}, err
		}
		return "workbench\x00" + c.WorkbenchScope.Key(), browsercode.Env{Host: host, Extras: c.Workbench.Extras(c.WorkbenchScope)}, nil
	}
	allowCDP := false
	if c.ResolveCDPAccess != nil {
		var err error
		if allowCDP, err = c.ResolveCDPAccess(ctx); err != nil {
			return "", browsercode.Env{}, err
		}
	}
	identity := browsersvc.Identity{SessionKey: c.SessionKey, RoundID: c.RoundID, SessionLabel: c.SessionLabel, AllowCDP: allowCDP}
	return "extension\x00" + c.SessionKey, browsercode.Env{Host: c.Extension.Host(identity), Extras: c.Extension.Extras(identity)}, nil
}

func render(result browsercode.Result) sdktool.ToolResult {
	content := []map[string]any{{"type": "text", "text": result.Text}}
	for _, attachment := range result.Attachments {
		content = append(content, attachmentContent(attachment))
	}
	return sdktool.ToolResult{Content: content, IsError: result.Failed}
}

// attachmentContent 把截图渲染为 image 块，其余二进制（如 PDF）渲染为 resource 块。
func attachmentContent(attachment browsercode.Attachment) map[string]any {
	if strings.HasPrefix(attachment.MimeType, "image/") {
		return map[string]any{"type": "image", "data": attachment.Data, "mimeType": attachment.MimeType}
	}
	name := attachment.Name
	if name == "" {
		name = "attachment"
	}
	return map[string]any{
		"type": "resource",
		"resource": map[string]any{
			"uri":      "nexus://browser/file/" + url.PathEscape(name),
			"mimeType": attachment.MimeType,
			"blob":     attachment.Data,
		},
	}
}

func browserSchema(targets []string, defaultTarget string) map[string]any {
	return map[string]any{
		"type":     "object",
		"required": []string{"code"},
		"properties": map[string]any{
			"code": map[string]any{
				"type":        "string",
				"description": "要执行的 JavaScript。变量跨调用保留；最后一个表达式的值会被输出。",
			},
			"target": map[string]any{
				"type":        "string",
				"enum":        targets,
				"description": "浏览器后端，省略时为 " + defaultTarget + "。",
			},
			"timeout_ms": map[string]any{
				"type":        "number",
				"description": fmt.Sprintf("本次执行的总预算，默认 %d，最大 %d。", browsercode.DefaultTimeout.Milliseconds(), browsercode.MaxTimeout.Milliseconds()),
			},
		},
		"additionalProperties": false,
	}
}

const codeGuide = `用 JavaScript 驱动浏览器。代码在一个持久的 REPL 里同步执行：变量跨调用保留，浏览器函数都是同步的（不需要 await，用了也可以），最后一个表达式的值会输出。

工作方式：先 state() 看页面，用其中的 [id] 操作元素。每个动作输出一行结果（如 "[ok] click [5] button \"Search\" -> page changed"），调用结束时若动作之后没有再看页面，会自动附上最新 state。一次调用里可以连续做多个动作并用 if/循环处理结果；只在需要看结果再决定时才分开调用。

页面
  goto(url)  back()  forward()  reload()
  state({max}?)             页面状态：标题、可见文本与 [id] role "name" = value 状态；*[id] 表示上次 state 之后新出现
  text(id?, {max}?)         整页或某元素的完整正文（state 会截断长页面）
  screenshot()              截取视口并附在结果里；只在布局/图片本身重要时用
交互（id 来自最近一次 state()）
  click(id)                 真实鼠标点击；目标被弹层挡住时报错而不是点到别处
  type(id, text, {enter}?)  替换输入框内容（也用于 select 选项与日期控件）
  press('Enter' | 'Escape' | 'Tab' | 'ArrowDown' | 'Mod+A' …)   Mod = macOS 的 Cmd / 其他平台的 Ctrl
  scroll() / scroll('up') / scroll(id) / scroll(id, dy) / scroll({dy})
  point(id)                 元素中心的视口坐标 {x, y}，给需要坐标的能力用
等待与脚本
  waitFor('css' | {text}, {gone, timeout}?)   等元素出现/消失；导航后的等待也用它，不要 sleep
  js(expr | () => …)        在页面里执行并返回可 JSON 化的值；函数只传源码，不能引用 REPL 变量
  sleep(ms)  print(...)  console.log(...)
  cdp(method, params)       直接调用 Chrome DevTools Protocol`

func describeTool(scope Context, targets []string, defaultTarget string) string {
	var builder strings.Builder
	builder.WriteString(codeGuide)
	builder.WriteString("\n\n不要用 js() 调用 element.click() 或改 value 代替 click/type：那不是真实输入，很多页面不响应。js() 用来读取数据。\n\n")
	builder.WriteString("target 选择后端（省略时用 " + defaultTarget + "），两个后端的变量互不共享：\n")
	for _, target := range targets {
		switch target {
		case TargetWorkbench:
			builder.WriteString("- workbench：Nexus 桌面 App 右侧工作台的内置浏览器，用户能实时看到同一窗格。隔离存储，没有用户的登录态。" +
				"适合打开本地 dev server 或刚生成的网页做验收。只能打开 http/https。额外函数：logs(filter?) 读取页面控制台，close() 关闭标签。" +
				"cdp() 只在 Windows 可用。")
			if scope.Workbench.Available(scope.WorkbenchScope.OwnerUserID) {
				builder.WriteString("当前：已连接。\n")
			} else {
				builder.WriteString("当前：未连接（用户没有打开桌面 App 主窗口）。\n")
			}
		case TargetExtension:
			builder.WriteString("- extension：用户自己的 Chrome（Nexus Browser 扩展），带用户登录态和真实标签页。" +
				"只在用户要求用他们的 Chrome、或任务需要用户已登录的网站时使用。" +
				"额外函数 chrome(action, params) 透传扩展能力：" + strings.Join(browsersvc.ChromeActions(), "、") +
				"（例如 chrome('attach_active') 接管用户当前标签，chrome('list_tabs')，chrome('hover', point(4))，" +
				"chrome('drag', {from: point(3), to: point(8)})，chrome('upload', {selector: 'input[type=file]', files: [路径]})）。" +
				"cdp() 需要用户在设置里开启完整 CDP。")
			builder.WriteString(describeProfiles(scope.Extension.Status()))
		}
	}
	if len(targets) > 1 {
		builder.WriteString("所选后端不可用时会直接报错：不要自行改用另一个后端，先告诉用户并询问是否切换，因为两者的登录态与可见性不同。")
	}
	return builder.String()
}

// describeProfiles 说明扩展连接状态；多个 Chrome 配置同时连接时列出名称与默认规则。
func describeProfiles(status map[string]any) string {
	profiles, _ := status["profiles"].([]map[string]any)
	switch len(profiles) {
	case 0:
		return "当前：扩展未连接。\n"
	case 1:
		return "当前：已连接。\n"
	}
	names := make([]string, len(profiles))
	for index, profile := range profiles {
		names[index], _ = profile["label"].(string)
		if index == 0 {
			names[index] += "（用户最近在用）"
		}
	}
	return "当前：已连接 " + fmt.Sprint(len(profiles)) + " 个 Chrome 配置：" + strings.Join(names, "、") +
		"。会话第一次打开或接管标签时使用用户最近在用的配置，之后一直固定在这个配置（标签关光或扩展重启也不变）；" +
		"用户指明要用某个配置（如工作账号）时先 chrome('use_profile', 名称)，chrome('profiles') 查看全部。\n"
}

func stringInput(input map[string]any, key string) string {
	value, _ := input[key].(string)
	return value
}
