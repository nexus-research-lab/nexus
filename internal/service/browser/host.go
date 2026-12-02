// INPUT: runtime Session/round 身份、完整 CDP 授权与代码模式的原语调用。
// OUTPUT: browsercode.Host 实现（每个原语对应一个扩展动作），以及扩展专属的 chrome(action, params) 透传。
// POS: 扩展后端对代码模式的适配层；标签归属、CDP 授权与输入校验仍走 Execute 的同一路径。
package browser

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/nexus-research-lab/nexus/internal/service/browsercode"
)

// chromeActions 是代码模式之外、只有真实 Chrome 才有的能力，经 chrome() 透传。
var chromeActions = []string{
	"profiles", "use_profile", "list_tabs", "attach_active", "attach_tab", "find_tab", "mark_tab", "navigate",
	"close_tab", "close_session", "history", "download", "downloads", "upload", "save_as_pdf", "network",
	"console", "dialog", "clipboard", "drag", "hover", "screenshot",
}

// chromeMutatesPage 标记哪些 chrome() 动作会改变当前受控页，结束后应自动附带 state。
var chromeMutatesPage = map[string]bool{
	"attach_active": true,
	"attach_tab":    true,
	"find_tab":      true,
	"navigate":      true,
	"upload":        true,
	"dialog":        true,
	"drag":          true,
	"hover":         true,
}

// Identity 是一次扩展调用的 runtime 身份。
type Identity struct {
	SessionKey   string
	RoundID      string
	SessionLabel string
	AllowCDP     bool
}

// Host 返回绑定到该 Session 当前标签的浏览器原语。
func (s *Service) Host(identity Identity) browsercode.Host {
	return tabHost{service: s, identity: identity}
}

// Extras 返回扩展专属函数。
func (s *Service) Extras(identity Identity) map[string]browsercode.Extra {
	host := tabHost{service: s, identity: identity}
	return map[string]browsercode.Extra{"chrome": host.chrome}
}

// ChromeActions 返回 chrome() 可透传的动作。
func ChromeActions() []string {
	return slices.Clone(chromeActions)
}

type tabHost struct {
	service  *Service
	identity Identity
}

func (h tabHost) do(ctx context.Context, action string, input map[string]any) (map[string]any, error) {
	return h.service.Execute(ctx, h.identity.SessionKey, h.identity.RoundID, h.identity.SessionLabel, action, input, h.identity.AllowCDP)
}

func (h tabHost) Navigate(ctx context.Context, url string) (browsercode.PageInfo, error) {
	result, err := h.do(ctx, "navigate", map[string]any{"url": url})
	return tabInfo(result), err
}

func (h tabHost) History(ctx context.Context, direction string) (browsercode.PageInfo, error) {
	result, err := h.do(ctx, direction, nil)
	return tabInfo(result), err
}

// Evaluate 把函数体包成 async IIFE；隔离 world 由扩展用 Page.createIsolatedWorld 提供。
func (h tabHost) Evaluate(ctx context.Context, body string, world browsercode.World) (string, error) {
	result, err := h.do(ctx, "evaluate", map[string]any{
		"code":  "(async () => {\n" + body + "\n})()",
		"world": string(world),
	})
	if err != nil {
		return "", err
	}
	value, ok := result["value"].(string)
	if !ok {
		return "", fmt.Errorf("页面脚本没有返回字符串（%v）", result["description"])
	}
	return value, nil
}

func (h tabHost) Click(ctx context.Context, x, y float64) error {
	_, err := h.do(ctx, "click", map[string]any{"x": x, "y": y})
	return err
}

// Key 把服务端解析好的按键交给扩展；扩展只负责把 mod 映射为当前平台的 Cmd/Ctrl。
func (h tabHost) Key(ctx context.Context, key browsercode.KeySpec) error {
	spec := map[string]any{"key": key.Key, "code": key.Code, "key_code": key.KeyCode, "text": key.Text, "modifiers": key.Modifiers}
	_, err := h.do(ctx, "key", map[string]any{"key": spec})
	return err
}

func (h tabHost) InsertText(ctx context.Context, text string) error {
	_, err := h.do(ctx, "insert_text", map[string]any{"text": text})
	return err
}

func (h tabHost) Screenshot(ctx context.Context) (browsercode.Attachment, error) {
	result, err := h.do(ctx, "screenshot", nil)
	if err != nil {
		return browsercode.Attachment{}, err
	}
	image := browsercode.Attachment{MimeType: "image/png"}
	image.Data, _ = result["data"].(string)
	if mime, _ := result["mime_type"].(string); mime != "" {
		image.MimeType = mime
	}
	if image.Data == "" {
		return browsercode.Attachment{}, errors.New("扩展没有返回截图数据")
	}
	return image, nil
}

func (h tabHost) CDP(ctx context.Context, method string, params map[string]any) (map[string]any, error) {
	input := map[string]any{"method": method}
	if params != nil {
		input["params"] = params
	}
	result, err := h.do(ctx, "cdp", input)
	if err != nil {
		return nil, err
	}
	inner, _ := result["result"].(map[string]any)
	return inner, nil
}

// chrome('list_tabs') / chrome('find_tab', {url}) / chrome('use_profile', '工作')：透传扩展动作。
func (h tabHost) chrome(ctx context.Context, args []any) (browsercode.ExtraResult, error) {
	action, _ := firstArg(args).(string)
	action = strings.ToLower(strings.TrimSpace(action))
	if !slices.Contains(chromeActions, action) {
		return browsercode.ExtraResult{}, fmt.Errorf("chrome() 支持：%s", strings.Join(chromeActions, "、"))
	}
	params, err := chromeParams(action, args)
	if err != nil {
		return browsercode.ExtraResult{}, err
	}
	result, err := h.do(ctx, action, params)
	if err != nil {
		return browsercode.ExtraResult{}, err
	}
	value, attachments := splitBinary(result)
	return browsercode.ExtraResult{Value: value, MutatesPage: chromeMutatesPage[action], Attachments: attachments}, nil
}

// chromeParams 取第二个实参：对象原样透传；use_profile 额外接受配置名字符串。
func chromeParams(action string, args []any) (map[string]any, error) {
	if len(args) < 2 || args[1] == nil {
		return map[string]any{}, nil
	}
	switch second := args[1].(type) {
	case map[string]any:
		return second, nil
	case string:
		if action == "use_profile" {
			return map[string]any{"profile": second}, nil
		}
	}
	return nil, errors.New("chrome() 的第二个参数必须是对象")
}

// splitBinary 把扩展返回的 base64 内容（截图、PDF）拆成附件，JS 只拿到元数据，避免巨量文本进入输出。
func splitBinary(result map[string]any) (any, []browsercode.Attachment) {
	data, _ := result["data"].(string)
	mimeType, _ := result["mime_type"].(string)
	if data == "" || mimeType == "" {
		return result, nil
	}
	summary := make(map[string]any, len(result))
	for key, value := range result {
		if key != "data" {
			summary[key] = value
		}
	}
	summary["attached"] = true
	name, _ := result["file_name"].(string)
	return summary, []browsercode.Attachment{{Data: data, MimeType: mimeType, Name: name}}
}

func firstArg(args []any) any {
	if len(args) == 0 {
		return nil
	}
	return args[0]
}

func tabInfo(result map[string]any) browsercode.PageInfo {
	info := browsercode.PageInfo{}
	info.URL, _ = result["url"].(string)
	info.Title, _ = result["title"].(string)
	if status, _ := result["status"].(string); status == "loading" {
		info.Loading = true
	}
	return info
}
