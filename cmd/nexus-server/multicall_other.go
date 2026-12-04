//go:build !darwin && !windows

// INPUT: 无。
// OUTPUT: 恒不分发。
// POS: Linux 等服务端构建不链接 internal/cli；容器内 nexus-server 无法被当作 nexusctl 使用。
package main

func dispatchDesktopMultiCall([]string) (int, bool) {
	return 0, false
}
