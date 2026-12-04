//go:build darwin || windows

// INPUT: 当前进程 os.Args 与 os.Executable。
// OUTPUT: 桌面 multi-call 命中时执行 nexusctl / nexuscfg 并返回退出码。
// POS: 仅桌面构建链接 internal/cli，使 nexus-server 可替代重复打包的 CLI 二进制。
package main

import (
	"os"
	"runtime"

	cli "github.com/nexus-research-lab/nexus/internal/cli"
)

func dispatchDesktopMultiCall(args []string) (int, bool) {
	executable, err := os.Executable()
	if err != nil {
		return 0, false
	}
	mode, forwardedArgs, ok := resolveMultiCall(runtime.GOOS, executable, args)
	if !ok {
		return 0, false
	}
	return runMultiCall(mode, forwardedArgs), true
}

func runMultiCall(mode string, forwardedArgs []string) int {
	var (
		command *cli.App
		err     error
	)
	switch mode {
	case multiCallModeNexusctl:
		command, err = cli.New(cli.LoadConfig())
	case multiCallModeNexuscfg:
		command, err = cli.NewConfiguration(cli.LoadConfigurationConfig())
	default:
		return 1
	}
	if err != nil {
		cli.WriteCommandError(os.Stderr, err, cli.RequestedJSON(forwardedArgs))
		return cli.ExitCode(err)
	}
	command.SetArgs(nonNilArgs(forwardedArgs))
	if err = command.Execute(); err != nil {
		cli.WriteCommandError(os.Stderr, err, cli.RequestedJSON(forwardedArgs))
		return cli.ExitCode(err)
	}
	return 0
}
