// INPUT: 目标平台、当前进程的真实可执行文件路径（os.Executable）与命令行参数。
// OUTPUT: 是否进入 nexusctl / nexuscfg CLI 模式，以及剥离分发前缀后的参数。
// POS: 桌面 multi-call 分发的纯判定；身份只取内核给出的可执行路径，不信任可被调用方伪造的 argv[0]。
package main

import "strings"

const (
	multiCallModeNexusctl = "nexusctl"
	multiCallModeNexuscfg = "nexuscfg"

	windowsMultiCallPrefixNexusctl = "__nexusctl"
	windowsMultiCallPrefixNexuscfg = "__nexuscfg"
)

// resolveMultiCall 只在桌面平台（darwin / windows）启用 CLI 分发：
//   - 按 executable 的文件名分发：macOS 上 os.Executable 返回 execve 使用的路径（软链本身，
//     不解析到 nexus-server），因此 Resources/bin/nexusctl 软链可分发；`exec -a nexusctl` 这类
//     伪造 argv[0] 的调用拿到的仍是真实路径，不会改变身份。
//   - Windows 另接受 Resources\bin 薄转发器传入的 __nexusctl / __nexuscfg 首参数。
//
// Linux（含官方容器）不分发，nexus-server 不承载 CLI 能力，容器内 DAC 边界保持原状。
func resolveMultiCall(goos string, executable string, args []string) (string, []string, bool) {
	if goos != "darwin" && goos != "windows" {
		return "", nil, false
	}
	var rest []string
	if len(args) > 1 {
		rest = args[1:]
	}
	if mode, ok := multiCallModeFromExecutable(executable); ok {
		return mode, nonNilArgs(rest), true
	}
	if goos != "windows" || len(rest) == 0 {
		return "", nil, false
	}
	switch rest[0] {
	case windowsMultiCallPrefixNexusctl:
		return multiCallModeNexusctl, nonNilArgs(rest[1:]), true
	case windowsMultiCallPrefixNexuscfg:
		return multiCallModeNexuscfg, nonNilArgs(rest[1:]), true
	}
	return "", nil, false
}

func multiCallModeFromExecutable(executable string) (string, bool) {
	base := executable
	if idx := strings.LastIndexAny(base, `/\`); idx >= 0 {
		base = base[idx+1:]
	}
	base = strings.TrimSuffix(strings.ToLower(base), ".exe")
	switch base {
	case multiCallModeNexusctl, multiCallModeNexuscfg:
		return base, true
	default:
		return "", false
	}
}

// nonNilArgs 保证传给 cobra.SetArgs 的切片非 nil，否则 cobra 会回退读取 os.Args。
func nonNilArgs(args []string) []string {
	if args == nil {
		return []string{}
	}
	return args
}
