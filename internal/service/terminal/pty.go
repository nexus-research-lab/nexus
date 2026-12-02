// INPUT: 规范化后的 cwd、终端行列与宿主进程环境。
// OUTPUT: 跨平台 PTY 进程抽象接口与按白名单投影的终端环境变量。
// POS: 隔离 Unix creack/pty 与 Windows ConPTY 实现细节；宿主私有凭据一律不进入用户 shell。
package terminal

import (
	"io"
	"os"
	"runtime"
	"strings"
	"unicode/utf16"
)

type ptyProcess interface {
	io.ReadWriteCloser
	Resize(cols uint16, rows uint16) error
	Wait() (int, error)
	Shell() string
}

// terminalEnvNames 是允许从宿主进程透传到交互式 shell 的环境变量白名单。
// 宿主环境里混有 Provider、Connector、桌面会话与控制面凭据，采用黑名单必然遗漏，
// 因此只透传定位用户目录、语言、代理和常见工具链所需的非凭据变量；其余由登录 shell 自行加载。
var terminalEnvNames = map[string]struct{}{
	// POSIX 基础
	"HOME": {}, "USER": {}, "LOGNAME": {}, "SHELL": {}, "PATH": {}, "TMPDIR": {}, "TZ": {},
	"LANG": {}, "LANGUAGE": {}, "TERM": {}, "COLORTERM": {}, "EDITOR": {}, "VISUAL": {}, "PAGER": {},
	"MANPATH": {}, "INFOPATH": {}, "SSH_AUTH_SOCK": {}, "DISPLAY": {}, "WAYLAND_DISPLAY": {},
	// 代理
	"HTTP_PROXY": {}, "HTTPS_PROXY": {}, "NO_PROXY": {}, "ALL_PROXY": {},
	// 常见工具链根目录
	"GOPATH": {}, "GOROOT": {}, "JAVA_HOME": {}, "ANDROID_HOME": {}, "NVM_DIR": {}, "PYENV_ROOT": {},
	"CARGO_HOME": {}, "RUSTUP_HOME": {}, "VOLTA_HOME": {}, "PNPM_HOME": {}, "BUN_INSTALL": {},
	"HOMEBREW_PREFIX": {}, "HOMEBREW_CELLAR": {}, "HOMEBREW_REPOSITORY": {},
	// Windows 基础
	"SYSTEMROOT": {}, "SYSTEMDRIVE": {}, "WINDIR": {}, "COMSPEC": {}, "PATHEXT": {}, "TEMP": {}, "TMP": {},
	"USERNAME": {}, "USERDOMAIN": {}, "USERPROFILE": {}, "HOMEDRIVE": {}, "HOMEPATH": {}, "APPDATA": {},
	"LOCALAPPDATA": {}, "PROGRAMDATA": {}, "PROGRAMFILES": {}, "PROGRAMFILES(X86)": {}, "PROGRAMW6432": {},
	"COMMONPROGRAMFILES": {}, "COMMONPROGRAMFILES(X86)": {}, "COMMONPROGRAMW6432": {}, "PUBLIC": {},
	"COMPUTERNAME": {}, "OS": {}, "NUMBER_OF_PROCESSORS": {}, "PROCESSOR_ARCHITECTURE": {},
	"PROCESSOR_IDENTIFIER": {}, "PROCESSOR_LEVEL": {}, "PROCESSOR_REVISION": {}, "PSMODULEPATH": {},
}

// terminalEnvPrefixes 是按前缀透传的非凭据变量族。
var terminalEnvPrefixes = []string{"LC_", "XDG_"}

// buildTerminalEnv 以白名单投影宿主环境，并补齐终端能力与 UTF-8 语言声明。
func buildTerminalEnv() []string {
	return projectTerminalEnv(os.Environ(), runtime.GOOS)
}

func projectTerminalEnv(base []string, goos string) []string {
	env := make([]string, 0, len(base)+4)
	present := make(map[string]bool)
	for _, pair := range base {
		name, _, ok := strings.Cut(pair, "=")
		if !ok || name == "" {
			continue
		}
		upper := strings.ToUpper(name)
		if !allowTerminalEnvName(upper) {
			continue
		}
		present[upper] = true
		env = append(env, pair)
	}
	if !present["TERM"] {
		env = append(env, "TERM=xterm-256color")
	}
	if !present["COLORTERM"] {
		env = append(env, "COLORTERM=truecolor")
	}
	// 由 Finder/Dock 启动的桌面 App 没有 LANG，shell 会退回 C locale 并把中文显示为转义序列。
	if goos != "windows" && !present["LANG"] && !present["LC_ALL"] && !present["LC_CTYPE"] {
		env = append(env, "LANG=en_US.UTF-8")
	}
	env = append(env, "TERM_PROGRAM=Nexus")
	return env
}

func allowTerminalEnvName(upper string) bool {
	if _, ok := terminalEnvNames[upper]; ok {
		return true
	}
	for _, prefix := range terminalEnvPrefixes {
		if strings.HasPrefix(upper, prefix) {
			return true
		}
	}
	return false
}

// encodeWindowsEnvBlock 将环境变量列表编码为 Windows CreateProcess 要求的双 NUL 结尾 UTF-16 环境块。
// 不能把已拼接 NUL 的字符串交给 syscall.StringToUTF16（遇到 NUL 会直接 panic）。
func encodeWindowsEnvBlock(env []string) []uint16 {
	var block []uint16
	for _, entry := range env {
		if entry == "" {
			continue
		}
		cleaned := strings.ReplaceAll(entry, "\x00", "")
		if cleaned == "" {
			continue
		}
		block = append(block, utf16.Encode([]rune(cleaned))...)
		block = append(block, 0)
	}
	if len(block) == 0 {
		return []uint16{0, 0}
	}
	return append(block, 0)
}
