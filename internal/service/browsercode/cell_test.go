package browsercode

import (
	"testing"

	"github.com/dop251/goja"
)

func runCell(t *testing.T, vm *goja.Runtime, code string) any {
	t.Helper()
	prepared, err := prepareCell(code)
	if err != nil {
		t.Fatalf("prepare %q: %v", code, err)
	}
	value, err := vm.RunString(prepared)
	if err != nil {
		t.Fatalf("run %q -> %q: %v", code, prepared, err)
	}
	if promise, ok := value.Export().(*goja.Promise); ok {
		if promise.State() != goja.PromiseStateFulfilled {
			t.Fatalf("promise %v %v", promise.State(), promise.Result())
		}
		return promise.Result().Export()
	}
	return value.Export()
}

// 单元格语义：顶层声明跨单元保留且可重复声明；含 await 时最后一个表达式仍是结果。
func TestPrepareCellREPLSemantics(t *testing.T) {
	vm := goja.New()
	_ = vm.Set("act", func(n int) map[string]any { return map[string]any{"op": "act", "n": n} })
	cases := []struct {
		code string
		want any
	}{
		{"let n = 1; const m = 2; n + m", int64(3)},
		{"let n = 10; n", int64(10)},
		{"class K { v(){ return 7 } }; new K().v()", int64(7)},
		{"class K { v(){ return 8 } }; new K().v()", int64(8)},
		{"const r = await act(3); const {op, n: l} = r; const [a, , ...rest] = [1,2,3,4]; let u; function f(){ return op } f() + '|' + a + rest.length + (u === undefined)", "act|12true"},
		{"op + ' ' + l + ' ' + f() + ' ' + n", "act 3 act 10"},
		{"const s = await (async () => { const x = await act(4); return x.n })(); s", int64(4)},
		{"for (const i of [1,2]) { await act(i) } 'done'", "done"},
		{"const a = (1 + 2) * 3 // 注释\nconst b = await act(a); (b.n)", int64(9)},
		{"const t = (await act(5)).n; ((t))", int64(5)},
		{"let x = 1, y = (x + 1); await act(y); [x, y].join(',') // tail", "1,2"},
	}
	for _, c := range cases {
		if got := runCell(t, vm, c.code); got != c.want {
			t.Errorf("%q = %#v, want %#v", c.code, got, c.want)
		}
	}
}

func TestPrepareCellSyntaxError(t *testing.T) {
	for _, bad := range []string{
		"let = ;",
		"}); // await\n(() => {",
		"}); (() => { // await",
	} {
		if _, err := prepareCell(bad); err == nil {
			t.Errorf("syntax error %q accepted", bad)
		}
	}
}
