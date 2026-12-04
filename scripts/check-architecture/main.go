// 架构门禁只检查生产导入，集成测试仍可通过 app 装配真实服务。
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
)

const internalPrefix = "github.com/nexus-research-lab/nexus/internal/"

type packageInfo struct {
	ImportPath string
	Imports    []string
}

func forbidden(from, to string) bool {
	within := func(path, root string) bool { return path == root || strings.HasPrefix(path, root+"/") }
	if from == "protocol" || from == "relay" || from == "infra/textutil" {
		return true
	}
	if from == "runtime" {
		// Runtime root only consumes protocol and std-only textutil.
		return to != "protocol" && to != "infra/textutil"
	}
	if within(from, "runtime") && (within(to, "app") || within(to, "handler") || within(to, "service") || within(to, "storage") || within(to, "message")) {
		return true
	}
	if from == "app" && within(to, "app/server") {
		return true
	}
	if within(from, "handler") && within(to, "app") {
		return true
	}
	if from == "service/orchestration" && within(to, "mcp") {
		return true
	}
	if within(from, "service/room") && !within(from, "service/room/realtime") && within(to, "service/room/realtime") {
		return true
	}
	if from == "service/runtimehost" && (within(to, "service/dm") || within(to, "service/room/realtime")) {
		return true
	}
	if within(from, "service") && (within(to, "app") || within(to, "handler")) {
		return true
	}
	if within(from, "chat") || within(from, "echo") || within(from, "automation") {
		return within(to, "app") || within(to, "handler") || within(to, "service")
	}
	if within(from, "storage") || within(from, "infra") || within(from, "message") {
		return within(to, "app") || within(to, "handler") || within(to, "service") ||
			(within(from, "message") && within(to, "storage")) ||
			(within(from, "storage") && (within(to, "runtime") || within(to, "mcp") || within(to, "cli")))
	}
	return false
}

func check(input io.Reader) error {
	decoder := json.NewDecoder(input)
	var violations []string
	for {
		var item packageInfo
		if err := decoder.Decode(&item); err != nil {
			if err == io.EOF {
				break
			}
			return err
		}
		from := strings.TrimPrefix(item.ImportPath, internalPrefix)
		for _, dependency := range item.Imports {
			if strings.Contains(dependency, "nexus-agent-sdk-go") {
				violations = append(violations, from+" -> "+dependency+" (禁止引入闭源 SDK)")
				continue
			}
			if !strings.HasPrefix(dependency, internalPrefix) {
				continue
			}
			to := strings.TrimPrefix(dependency, internalPrefix)
			if forbidden(from, to) {
				violations = append(violations, from+" -> "+to)
			}
		}
	}
	if len(violations) > 0 {
		return fmt.Errorf("禁止的生产依赖：\n%s", strings.Join(violations, "\n"))
	}
	return nil
}

func main() {
	cmd := exec.Command("go", "list", "-json", "./internal/...")
	cmd.Stderr = os.Stderr
	output, err := cmd.Output()
	if err == nil {
		err = check(strings.NewReader(string(output)))
	}
	if err == nil {
		err = checkSharedHelperCopies(".")
	}
	if err == nil {
		err = checkArchitecturalInvariants(".")
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println("架构依赖、共享原语与结构不变量检查通过")
}
