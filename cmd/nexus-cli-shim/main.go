// INPUT: 以 nexusctl.exe / nexuscfg.exe 命名的桌面端调用参数与父进程环境。
// OUTPUT: 将调用原样转发给同级上级目录的 nexus-server（__nexusctl / __nexuscfg）并透传 stdio 与退出码。
// POS: Windows 桌面安装包专用的极薄 CLI 转发器，避免打包两份重复的完整 Go 后端二进制，同时避免 .cmd 破坏 JSON/UTF-8 参数。
package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

func main() {
	os.Exit(run(os.Args, os.Executable))
}

func run(args []string, executable func() (string, error)) int {
	exePath, err := executable()
	if err != nil {
		_, _ = fmt.Fprintf(os.Stderr, "nexus-cli-shim: resolve executable path: %v\n", err)
		return 1
	}
	role, ok := resolveRole(args, exePath)
	if !ok {
		_, _ = fmt.Fprintf(os.Stderr, "nexus-cli-shim: unsupported invocation name %q (expected nexusctl or nexuscfg)\n", invocationName(args, exePath))
		return 1
	}
	serverPath := resolveServerExecutable(exePath, runtime.GOOS)
	forwarded := make([]string, 0, len(args))
	forwarded = append(forwarded, "__"+role)
	if len(args) > 1 {
		forwarded = append(forwarded, args[1:]...)
	}

	cmd := exec.Command(serverPath, forwarded...)
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if err := cmd.Run(); err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			return exitErr.ExitCode()
		}
		_, _ = fmt.Fprintf(os.Stderr, "%s: failed to execute %s: %v\n", role, serverPath, err)
		return 1
	}
	return 0
}

func resolveRole(args []string, exePath string) (string, bool) {
	if len(args) > 0 {
		if role, ok := parseRoleName(args[0]); ok {
			return role, true
		}
	}
	return parseRoleName(exePath)
}

func invocationName(args []string, exePath string) string {
	if len(args) > 0 && strings.TrimSpace(args[0]) != "" {
		return args[0]
	}
	return exePath
}

func parseRoleName(raw string) (string, bool) {
	base := strings.TrimSpace(raw)
	if idx := strings.LastIndexAny(base, `/\`); idx >= 0 {
		base = base[idx+1:]
	}
	base = strings.TrimSuffix(strings.ToLower(base), ".exe")
	switch base {
	case "nexusctl", "nexuscfg":
		return base, true
	default:
		return "", false
	}
}

func resolveServerExecutable(exePath string, goos string) string {
	name := "nexus-server"
	if goos == "windows" {
		name = "nexus-server.exe"
	}
	return filepath.Join(filepath.Dir(exePath), "..", name)
}
