// INPUT: 模型的步骤与执行结果。
// OUTPUT: 步骤原样到达、停下原因与新画面一并返回、错误参数不执行。
// POS: act 工具边界测试。
package desktop

import (
	"context"
	"strings"
	"testing"

	"github.com/nexus-research-lab/nexus-cua/sdk/go/assist/operate"
)

type fake struct {
	steps  []operate.Step
	looked bool
	report operate.Report
}

func (f *fake) Do(_ context.Context, steps []operate.Step) (operate.Report, error) {
	f.steps = steps
	return f.report, nil
}

func (f *fake) Look(context.Context) (*operate.Frame, error) {
	f.looked = true
	return &operate.Frame{App: "Notes"}, nil
}

func TestActReturnsWhyItStoppedWithTheNewScreen(t *testing.T) {
	target := &fake{report: operate.Report{Outcome: operate.Changed, Completed: 1, Detail: "the screen changed",
		Frame: &operate.Frame{App: "Notes", Image: []byte{1}, MIME: "image/jpeg", Width: 10, Height: 10}}}
	starts := 0
	tool := BuildTools(func(context.Context) (Operator, error) { starts++; return target, nil })[0]
	if starts != 0 || !tool.AlwaysLoad {
		t.Fatal("the tool must be ready without starting Computer Use")
	}
	call := func(input map[string]any) (string, int, bool) {
		value, err := tool.Handler(context.Background(), input)
		if err != nil {
			t.Fatal(err)
		}
		return value.Content[0]["text"].(string), len(value.Content), value.IsError
	}
	text, parts, failed := call(map[string]any{"say": "x", "steps": []any{
		map[string]any{"do": "click", "x": 3.0, "y": 4.0}, map[string]any{"do": "type", "text": "a"}}})
	if failed || parts != 2 || len(target.steps) != 2 || *target.steps[0].X != 3 ||
		!strings.Contains(text, "1 of 2") || !strings.Contains(text, "screen_changed") || !strings.Contains(text, "Notes") {
		t.Fatalf("%q parts=%d %+v", text, parts, target.steps)
	}
	target.steps = nil
	if _, _, failed = call(map[string]any{"steps": `[{"do":"key","text":"cmd+s"}]`}); failed || len(target.steps) != 1 {
		t.Fatal("a list sent as text was not read")
	}
	target.steps = nil
	if _, _, failed = call(map[string]any{"steps": []any{map[string]any{"do": "click", "element": "a"}}}); !failed || target.steps != nil {
		t.Fatal("an unknown field must not run")
	}
	if _, _, failed = call(map[string]any{"steps": []any{}}); failed || !target.looked {
		t.Fatal("an empty list should look")
	}
}
