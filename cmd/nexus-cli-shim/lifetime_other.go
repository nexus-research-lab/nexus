//go:build !windows

// INPUT: 无。
// OUTPUT: 无操作。
// POS: shim 只随 Windows 安装包分发；其他平台构建仅用于单元测试。
package main

func bindChildLifetime() {}
