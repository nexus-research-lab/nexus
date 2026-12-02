// INPUT: 当前 Agent Scope 与代码模式的原语调用。
// OUTPUT: browsercode.Host 实现（导航/历史/脚本/真实点击与按键/文本插入/截图/CDP），以及工作台专属的 logs()/close()。
// POS: 工作台浏览器对代码模式的适配层：每个原语对应一条宿主指令，页面动作语义全部在 browsercode。
package workbenchbrowser

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/service/browsercode"
)

// Host 返回绑定到该 Agent 工作台标签的浏览器原语。
func (s *Service) Host(scope Scope) (browsercode.Host, error) {
	if s == nil {
		return nil, ErrHostUnavailable
	}
	if !scope.valid() {
		return nil, errors.New("工作台浏览器缺少 owner/Agent 身份")
	}
	return paneHost{service: s, scope: scope}, nil
}

// Extras 返回只有工作台后端才有的函数。
func (s *Service) Extras(scope Scope) map[string]browsercode.Extra {
	pane := paneHost{service: s, scope: scope}
	return map[string]browsercode.Extra{
		"logs":  pane.logs,
		"close": pane.close,
	}
}

// Status 返回该 owner 的工作台浏览器可用性。
func (s *Service) Status(owner string) map[string]any {
	return map[string]any{
		"available":        s.Available(owner),
		"protocol_version": ProtocolVersion,
	}
}

type paneHost struct {
	service *Service
	scope   Scope
}

func (h paneHost) do(ctx context.Context, op string, params map[string]any) (map[string]any, error) {
	return h.service.call(ctx, h.scope, op, params, defaultCommandTimeout)
}

func (h paneHost) Navigate(ctx context.Context, url string) (browsercode.PageInfo, error) {
	result, err := h.do(ctx, "navigate", map[string]any{"url": url})
	return pageInfo(result), err
}

func (h paneHost) History(ctx context.Context, direction string) (browsercode.PageInfo, error) {
	result, err := h.do(ctx, "history", map[string]any{"direction": direction})
	return pageInfo(result), err
}

func (h paneHost) Evaluate(ctx context.Context, body string, world browsercode.World) (string, error) {
	result, err := h.do(ctx, "evaluate", map[string]any{"script": body, "world": string(world)})
	if err != nil {
		return "", err
	}
	value, _ := result["value"].(string)
	return value, nil
}

func (h paneHost) Click(ctx context.Context, x, y float64) error {
	_, err := h.do(ctx, "click", map[string]any{"x": x, "y": y})
	return err
}

func (h paneHost) Key(ctx context.Context, key browsercode.KeySpec) error {
	_, err := h.do(ctx, "key", map[string]any{"key": key})
	return err
}

func (h paneHost) InsertText(ctx context.Context, text string) error {
	_, err := h.do(ctx, "text", map[string]any{"text": text})
	return err
}

func (h paneHost) Screenshot(ctx context.Context) (browsercode.Attachment, error) {
	result, err := h.do(ctx, "screenshot", map[string]any{"format": "png"})
	if err != nil {
		return browsercode.Attachment{}, err
	}
	image := browsercode.Attachment{MimeType: "image/png"}
	image.Data, _ = result["data"].(string)
	if mime, _ := result["mime_type"].(string); mime != "" {
		image.MimeType = mime
	}
	image.Width, image.Height = intValue(result["width"]), intValue(result["height"])
	if image.Data == "" {
		return browsercode.Attachment{}, errors.New("工作台浏览器没有返回截图数据")
	}
	return image, nil
}

// CDP 只有 Windows（WebView2）宿主支持；macOS 宿主回执错误。
func (h paneHost) CDP(ctx context.Context, method string, params map[string]any) (map[string]any, error) {
	result, err := h.do(ctx, "cdp", map[string]any{"method": method, "params": params})
	if err != nil {
		return nil, err
	}
	inner, _ := result["result"].(map[string]any)
	return inner, nil
}

// logs 读取宿主在 document-start 注入的页面控制台缓冲：logs() / logs('error') / logs({filter, max})。
func (h paneHost) logs(ctx context.Context, args []any) (browsercode.ExtraResult, error) {
	filter, limit := "", 100
	if len(args) > 0 {
		switch value := args[0].(type) {
		case string:
			filter = value
		case map[string]any:
			filter, _ = value["filter"].(string)
			if max := intValue(value["max"]); max > 0 {
				limit = min(max, 500)
			}
		}
	}
	filterJSON, _ := json.Marshal(strings.ToLower(filter))
	script := fmt.Sprintf(`const buffer = globalThis[Symbol.for("nexus.agent.console")];
if (!buffer) return JSON.stringify({ error: "当前页面没有控制台捕获（页面在宿主注入前已加载）；reload() 后重试" });
const filter = %s;
return JSON.stringify({ entries: buffer.filter((entry) => !filter || entry.level === filter ||
  entry.text.toLowerCase().includes(filter)).slice(-%d) });`, filterJSON, limit)
	raw, err := h.Evaluate(ctx, script, browsercode.WorldPage)
	if err != nil {
		return browsercode.ExtraResult{}, err
	}
	var result struct {
		Entries []map[string]any `json:"entries"`
		Error   string           `json:"error"`
	}
	if err := json.Unmarshal([]byte(raw), &result); err != nil {
		return browsercode.ExtraResult{}, fmt.Errorf("控制台缓冲无法解析: %w", err)
	}
	if result.Error != "" {
		return browsercode.ExtraResult{}, errors.New(result.Error)
	}
	return browsercode.ExtraResult{Value: result.Entries}, nil
}

func (h paneHost) close(ctx context.Context, _ []any) (browsercode.ExtraResult, error) {
	result, err := h.do(ctx, "close", nil)
	if err != nil {
		return browsercode.ExtraResult{}, err
	}
	return browsercode.ExtraResult{Value: result}, nil
}

func pageInfo(result map[string]any) browsercode.PageInfo {
	info := browsercode.PageInfo{}
	info.URL, _ = result["url"].(string)
	info.Title, _ = result["title"].(string)
	info.Loading, _ = result["loading"].(bool)
	return info
}

func intValue(value any) int {
	switch number := value.(type) {
	case float64:
		return int(number)
	case int:
		return number
	case int64:
		return int(number)
	}
	return 0
}
