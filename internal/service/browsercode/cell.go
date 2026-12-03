// INPUT: 模型写的一段 JavaScript（一次 browser 工具调用 = 一个 REPL 单元）。
// OUTPUT: 可在持久 goja 运行时直接执行的脚本：顶层声明跨单元保留，顶层 await 可用，最后一个表达式即结果。
// POS: 代码模式的语法改写层；只做源码级改写，不执行任何代码。
package browsercode

import (
	"errors"
	"regexp"
	"sort"
	"strings"

	"github.com/dop251/goja/ast"
	"github.com/dop251/goja/parser"
)

var awaitWord = regexp.MustCompile(`\bawait\b`)

type edit struct {
	start, end int
	text       string
}

func applyEdits(src string, edits []edit) string {
	sort.Slice(edits, func(i, j int) bool { return edits[i].start > edits[j].start })
	for _, e := range edits {
		src = src[:e.start] + e.text + src[e.end:]
	}
	return src
}

// prepareCell 让一段代码像 REPL 单元一样运行：顶层 let/const/class 改成可重复声明的全局；含 await 时按
// DevTools 的做法改写成 async IIFE，并把顶层声明提升为全局变量、最后一个表达式作为返回值。
func prepareCell(src string) (string, error) {
	// 脚本里 await 是普通标识符（await (x) 会被当成函数调用），所以凡含 await 一律走 async 改写。
	if !awaitWord.MatchString(src) {
		program, err := parser.ParseFile(nil, "cell", src, 0)
		if err != nil {
			return "", err
		}
		var edits []edit
		for _, stmt := range program.Body {
			switch s := stmt.(type) {
			case *ast.LexicalDeclaration:
				start := int(s.Idx) - 1
				edits = append(edits, edit{start, start + len(s.Token.String()), "var"})
			case *ast.ClassDeclaration:
				name := s.Class.Name.Name.String()
				start := int(s.Idx0()) - 1
				edits = append(edits, edit{start, start, "var " + name + " = "})
			}
		}
		return applyEdits(src, edits), nil
	}
	const prefix = "(async () => {\n"
	wrapped := prefix + src + "\n})()"
	program, err := parser.ParseFile(nil, "cell", wrapped, 0)
	if err != nil {
		return "", err
	}
	if len(program.Body) != 1 {
		return "", errors.New("无法解析为单个代码块（括号或花括号未闭合）")
	}
	exprStmt, ok := program.Body[0].(*ast.ExpressionStatement)
	if !ok {
		return "", errors.New("无法解析为单个代码块（括号或花括号未闭合）")
	}
	call, ok := exprStmt.Expression.(*ast.CallExpression)
	if !ok {
		return "", errors.New("无法解析为单个代码块（括号或花括号未闭合）")
	}
	arrow, ok := call.Callee.(*ast.ArrowFunctionLiteral)
	if !ok {
		return "", errors.New("无法解析为单个代码块（括号或花括号未闭合）")
	}
	block, ok := arrow.Body.(*ast.BlockStatement)
	if !ok {
		return "", errors.New("无法解析为单个代码块（括号或花括号未闭合）")
	}
	body := block.List
	// goja 的 AST 不保留括号，节点起止可能偏窄：语句边界取「下一条语句的真实起点」，向前越过空白与左括号。
	trueStart := func(n ast.Node) int {
		i := int(n.Idx0()) - 1
		for i > len(prefix) && strings.ContainsRune(" \t\r\n(", rune(wrapped[i-1])) {
			i--
		}
		for i < int(n.Idx0())-1 && strings.ContainsRune(" \t\r\n", rune(wrapped[i])) {
			i++
		}
		return i
	}
	ends := make([]int, len(body))
	for i := range body {
		if i+1 < len(body) {
			ends[i] = trueStart(body[i+1])
		} else {
			ends[i] = int(block.RightBrace) - 1
		}
	}
	trim := func(text, cut string) string { return strings.TrimRight(strings.TrimSpace(text), cut+" \t\r\n") }
	var names []string
	var edits []edit
	declare := func(i int, list []*ast.Binding) string {
		parts := make([]string, 0, len(list))
		for j, b := range list {
			names = append(names, boundNames(b.Target)...)
			targetEnd := int(b.Target.Idx1()) - 1
			target := wrapped[int(b.Target.Idx0())-1 : targetEnd]
			if b.Initializer == nil {
				parts = append(parts, "("+target+" = undefined)")
				continue
			}
			initEnd := ends[i]
			if j+1 < len(list) {
				initEnd = int(list[j+1].Target.Idx0()) - 1
			}
			init := strings.TrimLeft(strings.TrimSpace(wrapped[targetEnd:initEnd]), "=")
			parts = append(parts, "("+target+" = "+trim(init, ";,")+"\n)")
		}
		return strings.Join(parts, ", ") + ";\n"
	}
	for i, stmt := range body {
		start := trueStart(stmt)
		text := trim(wrapped[start:ends[i]], ";")
		var replacement string
		switch s := stmt.(type) {
		case *ast.VariableStatement:
			replacement = declare(i, s.List)
		case *ast.LexicalDeclaration:
			replacement = declare(i, s.List)
		case *ast.FunctionDeclaration:
			names = append(names, s.Function.Name.Name.String())
			replacement = s.Function.Name.Name.String() + " = " + text + ";\n"
		case *ast.ClassDeclaration:
			names = append(names, s.Class.Name.Name.String())
			replacement = s.Class.Name.Name.String() + " = " + text + ";\n"
		case *ast.ExpressionStatement:
			if i == len(body)-1 {
				replacement = "return (\n" + text + "\n);\n"
			}
		}
		if replacement != "" {
			edits = append(edits, edit{start, ends[i], replacement})
		}
	}
	out := applyEdits(wrapped, edits)
	if len(names) > 0 {
		out = "var " + strings.Join(names, ", ") + ";\n" + out
	}
	return out, nil
}

func boundNames(target ast.Expression) []string {
	switch t := target.(type) {
	case *ast.Identifier:
		return []string{t.Name.String()}
	case *ast.AssignExpression:
		return boundNames(t.Left)
	case *ast.SpreadElement:
		return boundNames(t.Expression)
	case *ast.ArrayPattern:
		var out []string
		for _, el := range t.Elements {
			if el != nil {
				out = append(out, boundNames(el)...)
			}
		}
		if t.Rest != nil {
			out = append(out, boundNames(t.Rest)...)
		}
		return out
	case *ast.ObjectPattern:
		var out []string
		for _, p := range t.Properties {
			switch p := p.(type) {
			case *ast.PropertyShort:
				out = append(out, p.Name.Name.String())
			case *ast.PropertyKeyed:
				out = append(out, boundNames(p.Value)...)
			}
		}
		if t.Rest != nil {
			out = append(out, boundNames(t.Rest)...)
		}
		return out
	}
	return nil
}
