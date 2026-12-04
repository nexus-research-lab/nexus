// 生产代码结构不变量门禁：闭源 SDK 隔离、事务提交归属、生产包禁止引入 testing、SQL 方言集中。
package main

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// 已有方言判断的历史白名单（只允许缩减，禁止在 SQLDialect 外新增驱动分支）。
var frozenStorageDialectFiles = map[string]bool{
	"internal/storage/automation/repository.go":         true,
	"internal/storage/connectors/authorization_flow.go": true,
	"internal/storage/connectors/oauth_client.go":       true,
	"internal/storage/goal/repository.go":               true,
	"internal/storage/queueadmission/repository.go":     true,
	"internal/storage/skills/repository.go":             true,
	"internal/storage/usage/repository.go":              true,
}

func checkArchitecturalInvariants(root string) error {
	var violations []string

	// 1. go.mod 禁止引入闭源 nexus-agent-sdk-go。
	goMod, err := os.ReadFile(filepath.Join(root, "go.mod"))
	if err != nil {
		return err
	}
	if strings.Contains(string(goMod), "nexus-agent-sdk-go") {
		violations = append(violations, "go.mod: 禁止直接依赖闭源 nexus-agent-sdk-go")
	}

	seenDialect := map[string]bool{}
	fset := token.NewFileSet()
	err = filepath.WalkDir(filepath.Join(root, "internal"), func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			if entry.Name() == "testdata" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(entry.Name(), ".go") || strings.HasSuffix(entry.Name(), "_test.go") {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		file, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return err
		}

		// 2. 生产文件禁止 import "testing"（仅显式 *test 支撑包豁免）。
		pkgDir := filepath.ToSlash(filepath.Dir(rel))
		if pkgDir != "internal/handler/handlertest" {
			for _, imp := range file.Imports {
				if unquoted, uerr := strconv.Unquote(imp.Path.Value); uerr == nil && unquoted == "testing" {
					violations = append(violations, fmt.Sprintf("%s: 生产文件禁止 import \"testing\"，测试辅助放回 *_test.go", rel))
				}
			}
		}

		// 3. internal/storage/** 接受 *sql.Tx 参数的导出函数/方法不得自行 Commit/Rollback。
		if strings.HasPrefix(rel, "internal/storage/") {
			for _, v := range checkTxOwnershipFile(rel, file) {
				violations = append(violations, v)
			}
		}

		// 4. internal/storage/**（除 dialect.go / database.go 外）禁止新增数据库驱动分支。
		if strings.HasPrefix(rel, "internal/storage/") &&
			rel != "internal/storage/dialect.go" &&
			rel != "internal/storage/database.go" {
			if hasStorageDriverBranch(file) {
				if frozenStorageDialectFiles[rel] {
					seenDialect[rel] = true
				} else {
					violations = append(violations, fmt.Sprintf("%s: 禁止新增数据库驱动字符串分支或 NormalizeSQLDriver 调用，请统一归入 SQLDialect", rel))
				}
			}
		}

		// 5. doc.go 仅保留简短标准 GoDoc，禁止重新引入 L2 / [PROTOCOL] / 成员清单模板。
		if entry.Name() == "doc.go" {
			raw, rerr := os.ReadFile(path)
			if rerr == nil {
				text := string(raw)
				if strings.Contains(text, "L2 |") || strings.Contains(text, "[PROTOCOL]:") || strings.Contains(text, "成员清单") {
					violations = append(violations, fmt.Sprintf("%s: 禁止在 doc.go 中写入 L2/[PROTOCOL]/成员清单模板，保持简短标准 GoDoc 即可", rel))
				}
			}
		}

		return nil
	})
	if err != nil {
		return err
	}

	for rel := range frozenStorageDialectFiles {
		if !seenDialect[rel] {
			violations = append(violations, fmt.Sprintf("%s: 已不再包含方言分支，请从 frozenStorageDialectFiles 移除", rel))
		}
	}

	if len(violations) > 0 {
		return fmt.Errorf("违反架构结构不变量：\n%s", strings.Join(violations, "\n"))
	}
	return nil
}

func checkTxOwnershipFile(rel string, file *ast.File) []string {
	var violations []string
	for _, decl := range file.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok || fn.Body == nil || !fn.Name.IsExported() || fn.Type.Params == nil {
			continue
		}
		txParams := map[string]bool{}
		for _, field := range fn.Type.Params.List {
			if isSQLTxStar(field.Type) {
				for _, name := range field.Names {
					txParams[name.Name] = true
				}
			}
		}
		if len(txParams) == 0 {
			continue
		}
		ast.Inspect(fn.Body, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			if sel.Sel.Name != "Commit" && sel.Sel.Name != "Rollback" {
				return true
			}
			if id, ok := sel.X.(*ast.Ident); ok && txParams[id.Name] {
				violations = append(violations, fmt.Sprintf("%s (%s): 禁止在仓储中对调用方传入的 *sql.Tx 调用 %s()", rel, fn.Name.Name, sel.Sel.Name))
			}
			return true
		})
	}
	return violations
}

func isSQLTxStar(expr ast.Expr) bool {
	star, ok := expr.(*ast.StarExpr)
	if !ok {
		return false
	}
	sel, ok := star.X.(*ast.SelectorExpr)
	if !ok {
		return false
	}
	pkg, ok := sel.X.(*ast.Ident)
	return ok && pkg.Name == "sql" && sel.Sel.Name == "Tx"
}

func hasStorageDriverBranch(file *ast.File) bool {
	found := false
	ast.Inspect(file, func(n ast.Node) bool {
		if found {
			return false
		}
		switch node := n.(type) {
		case *ast.Ident:
			if node.Name == "NormalizeSQLDriver" {
				found = true
				return false
			}
		case *ast.BinaryExpr:
			if node.Op != token.EQL && node.Op != token.NEQ {
				return true
			}
			for _, side := range []ast.Expr{node.X, node.Y} {
				lit, ok := side.(*ast.BasicLit)
				if !ok || lit.Kind != token.STRING {
					continue
				}
				if lit.Value == `"pgx"` || lit.Value == `"postgres"` || lit.Value == `"sqlite"` {
					found = true
					return false
				}
			}
		}
		return true
	})
	return found
}
