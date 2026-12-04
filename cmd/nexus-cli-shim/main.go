// INPUT: 以 nexusctl.exe / nexuscfg.exe 命名的桌面端调用参数、父进程环境与本进程真实可执行路径。
// OUTPUT: 将调用原样转发给上级目录的 nexus-server（__nexusctl / __nexuscfg），透传 stdio 与退出码，并让子进程随本进程一同结束。
// POS: Windows 桌面安装包专用的极薄 CLI 转发器，避免打包两份重复的完整 Go 后端二进制，同时避免 .cmd 破坏 JSON/UTF-8 参数。
package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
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
	// 身份只取 GetModuleFileName（os.Executable），argv[0] 由调用方任意指定，不可作为权限依据。
	role, ok := parseRoleName(exePath)
	if !ok {
		_, _ = fmt.Fprintf(os.Stderr, "nexus-cli-shim: unsupported executable name %q (expected nexusctl or nexuscfg)\n", filepath.Base(exePath))
		return 1
	}
	serverPath := resolveServerExecutable(exePath, runtime.GOOS)
	forwarded := make([]string, 0, len(args)+1)
	forwarded = append(forwarded, "__"+role)
	if len(args) > 1 {
		forwarded = append(forwarded, args[1:]...)
	}

	// 控制台 Ctrl+C 会同时送达本进程与子进程；本进程忽略它，等待子进程给出真实退出码。
	signal.Ignore(os.Interrupt)
	// 子进程在本进程被强杀（TerminateProcess / 超时回收）时一并结束，避免孤儿 nexus-server 占用文件锁。
	bindChildLifetime()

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

func parseRoleName(raw string) (string, bool) {
	base := raw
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
