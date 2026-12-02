// INPUT: 浏览器后端（Chrome 扩展 / 工作台原生窗格）实现的最小原语。
// OUTPUT: Host 契约、页面信息/截图值对象与按键规格（DOM key、Windows VK、macOS keyCode）。
// POS: 代码模式与后端之间的唯一边界：动作语义都在本包，后端只做导航、脚本、真实输入与截图。
package browsercode

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

// World 是脚本执行的 JS world：隔离 world 运行 Nexus 页面运行时，页面 world 给模型读取页面自身状态。
type World string

const (
	WorldIsolated World = "isolated"
	WorldPage     World = "page"
)

// ErrUnsupported 表示当前后端没有这项能力（例如 macOS 工作台没有 CDP）。
var ErrUnsupported = errors.New("当前浏览器后端不支持该能力")

// PageInfo 是导航类原语完成后的页面摘要。
type PageInfo struct {
	URL     string
	Title   string
	Loading bool
}

// Attachment 是随结果返回的二进制内容（截图、PDF）：image/* 以图片呈现，其余作为资源，不进文本输出。
type Attachment struct {
	Data     string // base64
	MimeType string
	Name     string // 资源文件名；图片可为空
	Width    int
	Height   int
}

// Host 是一个浏览器后端对当前 Agent 页面的控制面。坐标均为视口 CSS 像素。
type Host interface {
	Navigate(ctx context.Context, url string) (PageInfo, error)
	// History 执行 back / forward / reload 并等待加载结束。
	History(ctx context.Context, direction string) (PageInfo, error)
	// Evaluate 执行 async 函数体 body（必须 return 一个字符串），返回该字符串。
	Evaluate(ctx context.Context, body string, world World) (string, error)
	// Click 在视口坐标发送一次真实（isTrusted）的左键单击。
	Click(ctx context.Context, x, y float64) error
	// Key 向当前焦点发送一次真实按键（含组合键）。
	Key(ctx context.Context, key KeySpec) error
	// InsertText 像输入法提交一样向当前焦点插入文本。
	InsertText(ctx context.Context, text string) error
	Screenshot(ctx context.Context) (Attachment, error)
	// CDP 直接调用 Chrome DevTools Protocol；不支持或未授权时返回错误。
	CDP(ctx context.Context, method string, params map[string]any) (map[string]any, error)
}

// KeySpec 是一次按键在各平台需要的全部字段；由 Go 统一解析，宿主只做投递。
type KeySpec struct {
	Key        string   `json:"key"`
	Code       string   `json:"code"`
	KeyCode    int      `json:"key_code"`
	MacKeyCode int      `json:"mac_key_code"`
	MacChars   string   `json:"mac_chars"`
	Text       string   `json:"text,omitempty"`
	Modifiers  []string `json:"modifiers,omitempty"` // mod|ctrl|meta|alt|shift；mod 由宿主映射为 Cmd 或 Ctrl
	Token      string   `json:"token"`               // 原始写法，只用于结果行与诊断
}

type namedKey struct {
	key      string
	code     string
	keyCode  int
	macCode  int
	macChars string
	text     string
}

// macOS 功能键在 NSEvent.characters 中使用私有区码位（NSUpArrowFunctionKey 等）。
var namedKeys = map[string]namedKey{
	"enter":      {"Enter", "Enter", 13, 36, "\r", "\r"},
	"tab":        {"Tab", "Tab", 9, 48, "\t", ""},
	"escape":     {"Escape", "Escape", 27, 53, "\x1b", ""},
	"backspace":  {"Backspace", "Backspace", 8, 51, "\x7f", ""},
	"delete":     {"Delete", "Delete", 46, 117, "\uf728", ""},
	"space":      {" ", "Space", 32, 49, " ", " "},
	"arrowup":    {"ArrowUp", "ArrowUp", 38, 126, "\uf700", ""},
	"arrowdown":  {"ArrowDown", "ArrowDown", 40, 125, "\uf701", ""},
	"arrowleft":  {"ArrowLeft", "ArrowLeft", 37, 123, "\uf702", ""},
	"arrowright": {"ArrowRight", "ArrowRight", 39, 124, "\uf703", ""},
	"home":       {"Home", "Home", 36, 115, "\uf729", ""},
	"end":        {"End", "End", 35, 119, "\uf72b", ""},
	"pageup":     {"PageUp", "PageUp", 33, 116, "\uf72c", ""},
	"pagedown":   {"PageDown", "PageDown", 34, 121, "\uf72d", ""},
}

var keyAliases = map[string]string{
	"return": "enter", "esc": "escape", "up": "arrowup", "down": "arrowdown", "left": "arrowleft",
	"right": "arrowright", "del": "delete", " ": "space",
}

var modifierAliases = map[string]string{
	"mod": "mod", "ctrl": "ctrl", "control": "ctrl", "cmd": "meta", "command": "meta", "meta": "meta",
	"alt": "alt", "option": "alt", "shift": "shift",
}

// macOS ANSI 布局的字母与数字 keyCode。
var macLetterCodes = []int{0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6}
var macDigitCodes = []int{29, 18, 19, 20, 21, 23, 22, 26, 28, 25}

// ParseKey 解析 "Enter"、"Mod+A"、"Shift+Tab"、"a" 这类按键写法。
func ParseKey(token string) (KeySpec, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return KeySpec{}, errors.New("按键不能为空")
	}
	parts := strings.Split(token, "+")
	raw := parts[len(parts)-1]
	if raw == "" && strings.HasSuffix(token, "+") { // "Shift++"
		raw = "+"
	}
	spec := KeySpec{Token: token}
	for _, part := range parts[:len(parts)-1] {
		name, ok := modifierAliases[strings.ToLower(strings.TrimSpace(part))]
		if !ok {
			if part == "" {
				continue
			}
			return KeySpec{}, fmt.Errorf("未知修饰键 %q（可用 Mod、Ctrl、Cmd、Alt、Shift）", part)
		}
		spec.Modifiers = append(spec.Modifiers, name)
	}
	lower := strings.ToLower(raw)
	if alias, ok := keyAliases[lower]; ok {
		lower = alias
	}
	if named, ok := namedKeys[lower]; ok {
		spec.Key, spec.Code, spec.KeyCode = named.key, named.code, named.keyCode
		spec.MacKeyCode, spec.MacChars, spec.Text = named.macCode, named.macChars, named.text
		return withCommandText(spec), nil
	}
	if utf8.RuneCountInString(raw) != 1 {
		return KeySpec{}, fmt.Errorf("未知按键 %q；文本请用 type()，按键用 Enter、Tab、Escape、ArrowDown、Mod+A 等", raw)
	}
	r, _ := utf8.DecodeRuneInString(raw)
	spec.Key, spec.Text, spec.MacChars, spec.MacKeyCode = raw, raw, raw, 0
	switch {
	case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z':
		upper := strings.ToUpper(raw)
		spec.Code, spec.KeyCode = "Key"+upper, int(upper[0])
		spec.MacKeyCode = macLetterCodes[upper[0]-'A']
		// 组合键（如 Mod+A、Ctrl+C）不带 Shift 时，字母键名与 macOS characters 应为小写，避免被识别为 Shift 组合。
		if hasCommandModifier(spec.Modifiers) && !hasModifier(spec.Modifiers, "shift") {
			lowerKey := strings.ToLower(raw)
			spec.Key, spec.MacChars = lowerKey, lowerKey
		}
	case r >= '0' && r <= '9':
		spec.Code, spec.KeyCode = "Digit"+raw, int(raw[0])
		spec.MacKeyCode = macDigitCodes[raw[0]-'0']
	}
	return withCommandText(spec), nil
}

func hasModifier(modifiers []string, target string) bool {
	for _, modifier := range modifiers {
		if modifier == target {
			return true
		}
	}
	return false
}

func hasCommandModifier(modifiers []string) bool {
	for _, modifier := range modifiers {
		if modifier != "shift" {
			return true
		}
	}
	return false
}

// withCommandText 去掉组合键的文本：Ctrl/Cmd/Alt+键 是命令，不应插入字符。
func withCommandText(spec KeySpec) KeySpec {
	if hasCommandModifier(spec.Modifiers) {
		spec.Text = ""
	}
	return spec
}
