package computeruse

import "syscall"

func darwinRelease() string {
	release, _ := syscall.Sysctl("kern.osrelease")
	return release
}
