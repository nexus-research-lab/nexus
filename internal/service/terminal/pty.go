// INPUT: 规范化后的 cwd、终端行列与安全环境过滤。
// OUTPUT: 跨平台 PTY 进程抽象接口与受限环境变量构造器。
// POS: 隔离 Unix creack/pty 与 Windows ConPTY 实现细节；过滤宿主私有密钥变量。
package terminal

import (
	"io"
	"os"
	"strings"
)

type ptyProcess interface {
	io.ReadWriteCloser
	Resize(cols uint16, rows uint16) error
	Wait() (int, error)
	Shell() string
}

// buildTerminalEnv 继承基础用户环境，剔除 Nexus 内部鉴权/凭据环境变量并补齐终端能力声明。
func buildTerminalEnv() []string {
	blockedPrefixes := []string{
		"NEXUS_AUTH_",
		"NEXUS_DESKTOP_SESSION_TOKEN",
		"NEXUS_CONTROL_",
		"NEXUS_RELAY_",
		"NEXUS_MASTER_KEY",
		"ANTHROPIC_API_KEY",
		"OPENAI_API_KEY",
	}
	base := os.Environ()
	env := make([]string, 0, len(base)+3)
	hasTerm := false
	hasColorTerm := false

	for _, pair := range base {
		upper := strings.ToUpper(pair)
		blocked := false
		for _, prefix := range blockedPrefixes {
			if strings.HasPrefix(upper, prefix) {
				blocked = true
				break
			}
		}
		if blocked {
			continue
		}
		if strings.HasPrefix(pair, "TERM=") {
			hasTerm = true
		}
		if strings.HasPrefix(pair, "COLORTERM=") {
			hasColorTerm = true
		}
		env = append(env, pair)
	}
	if !hasTerm {
		env = append(env, "TERM=xterm-256color")
	}
	if !hasColorTerm {
		env = append(env, "COLORTERM=truecolor")
	}
	return env
}
