// INPUT: 模型一次给出的若干步骤，坐标是最近一张画面的像素。
// OUTPUT: 完成了几步、为何停下，以及带控件清单的新画面。
// POS: nexus.act 的传输边界；不解释任务，不自行重试。
package desktop

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/nexus-research-lab/nexus-cua/sdk/go/assist/operate"
	"github.com/nexus-research-lab/nexus/internal/mcp/sdktool"
)

// ToolName 是挂载在单一 nexus MCP server 下的连续操作工具名。
const ToolName = "act"

// Operator 是本工具需要的执行面。
type Operator interface {
	Do(context.Context, []operate.Step) (operate.Report, error)
	Look(context.Context) (*operate.Frame, error)
}

const description = `Operate the Mac the user is looking at. Steps run back to back on this computer, without another look between them, and the new screen comes back by itself.

Send every step you are already sure of in one call: usually 2 to 6, ending where the next move depends on what appears. The run stops by itself when the screen is not what you planned for, when the user takes the mouse, or when they give a new instruction. x and y are pixels in the latest picture.

Steps: open (text = app name; starts it or brings it to the front, always the way to switch apps; you have no picture of it yet, so only key, type and wait can follow in the same call), click, double_click, right_click, hover, drag (to_x, to_y), scroll (text = up/down/left/right, amount = notches), type (text goes to the focused field; send code or long text whole, it is pasted), key (text = "cmd+s", or several in a row: "down down enter", or a double tap: "shift shift"), wait (amount = seconds; the new screen is taken once it is still, so use this only between steps when something must open first, or for something that is loading), point (text = note; marks a place, or the area up to to_x, to_y, for the user without touching it). An empty steps list only looks.`

// BuildTools 构建绑定当前轮次的 act 工具；operator 在首次调用时取得，不提前启动 Computer Use。
func BuildTools(operator func(context.Context) (Operator, error)) []sdktool.Tool {
	number := func(text string) map[string]any { return map[string]any{"type": "number", "description": text} }
	return []sdktool.Tool{{
		Name: ToolName, Description: description, AlwaysLoad: true,
		SearchHint: "act click type key open app screen desktop 点击 输入 打开 应用 屏幕 操作",
		InputSchema: map[string]any{
			"type": "object", "additionalProperties": false, "required": []string{"say", "steps"},
			"properties": map[string]any{
				"say": map[string]any{"type": "string", "description": "What you are doing now, for the user: a few words in their language."},
				"steps": map[string]any{"type": "array", "maxItems": 20, "items": map[string]any{
					"type": "object", "additionalProperties": false, "required": []string{"do"},
					"properties": map[string]any{
						"do": map[string]any{"type": "string", "enum": []string{
							"open", "click", "double_click", "right_click", "hover", "drag", "scroll", "type", "key", "wait", "point"}},
						"x": number("pixel column"), "y": number("pixel row"),
						"to_x": number("end column for drag or point"), "to_y": number("end row for drag or point"),
						"text":   map[string]any{"type": "string"},
						"amount": number("scroll notches or seconds"),
						"risk": map[string]any{"type": "string", "enum": []string{"send", "pay", "delete"},
							"description": "Set it when this step sends or publishes something, spends money or deletes something. The user is asked first."},
					},
				}},
			},
		},
		Annotations: &sdktool.ToolAnnotations{DestructiveHint: true},
		Handler: func(ctx context.Context, input map[string]any) (sdktool.ToolResult, error) {
			steps, err := decodeSteps(input)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			target, err := operator(ctx)
			if err != nil {
				return sdktool.ErrorResult(err), nil
			}
			if len(steps) == 0 {
				frame, err := target.Look(ctx)
				if err != nil {
					return sdktool.ErrorResult(err), nil
				}
				return result("", frame), nil
			}
			report, err := target.Do(ctx, steps)
			// Outcomes only: never the steps, which can hold typed text.
			slog.Info("桌面助手执行一批操作", "outcome", report.Outcome, "completed", report.Completed,
				"total", len(steps), "borrowed_pointer", report.Borrowed)
			if err != nil {
				if report.Completed > 0 {
					err = fmt.Errorf("%d of %d steps were done, then: %w", report.Completed, len(steps), err)
				}
				return sdktool.ErrorResult(err), nil
			}
			return result(summary(report, len(steps)), report.Frame), nil
		},
	}}
}

func decodeSteps(input map[string]any) ([]operate.Step, error) {
	raw := input["steps"]
	// Some models send the list as a JSON string.
	if text, ok := raw.(string); ok {
		raw = json.RawMessage(text)
	}
	payload, err := json.Marshal(raw)
	if err != nil {
		return nil, errors.New("steps is not a readable list")
	}
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()
	var steps []operate.Step
	if err := decoder.Decode(&steps); err != nil {
		return nil, fmt.Errorf("steps: %w", err)
	}
	return steps, nil
}

func summary(report operate.Report, total int) string {
	if report.Outcome == operate.Done {
		return fmt.Sprintf("All %d steps were sent. Check the new screen for the effect.\n", total)
	}
	return fmt.Sprintf("Stopped after %d of %d steps (%s): %s. Decide again from the new screen.\n",
		report.Completed, total, report.Outcome, strings.TrimSuffix(report.Detail, "."))
}

func result(text string, frame *operate.Frame) sdktool.ToolResult {
	if frame == nil {
		return sdktool.ToolResult{Content: []map[string]any{{"type": "text", "text": text}}}
	}
	content := []map[string]any{{"type": "text", "text": text + frame.Outline()}}
	if len(frame.Image) > 0 {
		content = append(content, map[string]any{
			"type": "image", "mimeType": frame.MIME, "data": base64.StdEncoding.EncodeToString(frame.Image),
		})
	}
	return sdktool.ToolResult{Content: content}
}
